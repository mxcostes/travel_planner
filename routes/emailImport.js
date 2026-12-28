const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../config/db');
const s3 = require('../config/r2');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const uploadAny = require('../config/multerAny');
const { extractBookingFromPdf, extractBookingFromText } = require('../controllers/bookingExtraction');
const { insertBookingFromFields } = require('../controllers/bookingSave');
const { fitExtractionToTrips } = require('../controllers/bookingDates');
const { findBookingDuplicates } = require('../controllers/importDuplicates');
const { extractionWithDetails } = require('../controllers/bookingDetails');
const { withoutCosts } = require('../controllers/costNotes');
const { removeUnusedFiles } = require('../controllers/storedFiles');
const { forwardingToken } = require('../controllers/forwardingAddress');
const itineraryView = require('../controllers/itineraryView');

// Bookings on every trip the user can add to, with the trip's name, for
// spotting a forwarded email that updates something already saved. Without what
// they cost on trips whose expenses are hidden from the user.
async function loadEditableBookings(userId) {
    const [rows] = await db.query(
        `SELECT b.*, t.trip_name, (s.role <> 'owner' AND s.hide_expenses) AS hide_expenses FROM bookings b
         JOIN trips t ON t.trip_id = b.trip_id
         JOIN trip_users s ON s.trip_id = b.trip_id AND s.user_id = ?
         WHERE s.role <> 'viewer'`,
        [userId]
    );
    return rows.map((row) => (row.hide_expenses ? withoutCosts(row) : row));
}

const bookingOf = (pendingImport) => (extractionWithDetails(pendingImport.extracted_data) || {}).booking || {};

function verifyMailgunSignature(body) {
    const signingKey = process.env.MAILGUN_SIGNING_KEY;
    const { timestamp, token, signature } = body;
    if (!signingKey || !timestamp || !token || !signature) return false;

    const expected = crypto.createHmac('sha256', signingKey).update(timestamp + token).digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const givenBuf = Buffer.from(signature, 'utf8');
    if (expectedBuf.length !== givenBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, givenBuf);
}

// Mailgun posts parsed inbound emails here.
router.post('/webhooks/inbound-email', uploadAny.any(), async (req, res) => {
    try {
        if (!verifyMailgunSignature(req.body)) {
            console.error("❌ Inbound email webhook: signature verification failed");
            return res.status(403).send('Invalid signature');
        }

        const recipient = req.body.recipient || '';
        const token = recipient.split('@')[0];
        const [users] = await db.query('SELECT user_id FROM users WHERE forwarding_token = ?', [token]);
        if (users.length === 0) {
            console.warn("⚠️ Inbound email: no user for forwarding token", token);
            return res.status(200).send('No matching user');
        }
        const userId = users[0].user_id;

        const pdfFile = (req.files || []).find((f) => f.mimetype === 'application/pdf');

        let extracted;
        let key = null;
        let originalName = null;

        if (pdfFile) {
            extracted = await extractBookingFromPdf(pdfFile.buffer);

            key = Date.now() + '-' + pdfFile.originalname;
            await s3.send(new PutObjectCommand({
                Bucket: process.env.R2_BUCKET,
                Key: key,
                Body: pdfFile.buffer,
                ContentType: 'application/pdf'
            }));
            originalName = pdfFile.originalname;
        } else {
            // No attachment - the confirmation may just be in the email body itself.
            const bodyText = (req.body['stripped-text'] || req.body['body-plain'] || '').trim();
            if (!bodyText) {
                console.warn("⚠️ Inbound email: no PDF attachment or body text from", recipient);
                return res.status(200).send('No PDF attachment or body text');
            }

            extracted = await extractBookingFromText(bodyText);
            originalName = req.body.subject || 'Forwarded email';
        }

        await db.query(
            "INSERT INTO pending_imports (user_id, sender_email, original_name, file_name, extracted_data, subject) VALUES (?, ?, ?, ?, ?, ?)",
            [userId, req.body.sender || req.body.from || null, originalName, key, JSON.stringify(extracted), String(req.body.subject || '').trim().slice(0, 255) || null]
        );

        res.status(200).send('OK');
    } catch (err) {
        console.error("❌ Failed to process inbound email:", err);
        // Ack anyway - Mailgun retries on non-2xx, and a bad document isn't worth retrying.
        res.status(200).send('Error handled');
    }
});

// Shows the user's forwarding address and any pending imports waiting for review.
router.get('/email-import', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;

    try {
        const [pending] = await db.query(
            "SELECT * FROM pending_imports WHERE user_id = ? AND status = 'pending' ORDER BY received_at DESC",
            [userId]
        );

        // Point out an import that updates a saved booking, or that a newer
        // pending import supersedes (e.g. two emails about the same change).
        const saved = await loadEditableBookings(userId);
        pending.forEach((item, i) => {
            const [match] = findBookingDuplicates(bookingOf(item), saved);
            item.matchesBooking = match ? { vendor: match.booking.vendor_name, tripName: match.booking.trip_name, identical: match.identical } : null;
            const newer = pending.slice(0, i).map(p => ({ ...bookingOf(p), received_at: p.received_at }));
            const [later] = findBookingDuplicates(bookingOf(item), newer);
            item.supersededBy = later ? later.booking.received_at : null;
        });

        res.render('pages/email_import', {
            user: req.session.user,
            forwardingToken: await forwardingToken(db, userId),
            importDomain: process.env.EMAIL_IMPORT_DOMAIN || 'import.yourdomain.com',
            pending
        });
    } catch (err) {
        console.error("❌ Failed to load email import page:", err);
        res.status(500).send("❌ Failed to load page.");
    }
});

// Review one pending import: same fields as the normal booking review, plus
// a trip picker since a forwarded email doesn't say which trip it's for.
router.get('/email-import/:import_id/review', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const { import_id } = req.params;

    try {
        const [imports] = await db.query(
            "SELECT * FROM pending_imports WHERE import_id = ? AND user_id = ? AND status = 'pending'",
            [import_id, userId]
        );
        if (imports.length === 0) {
            return res.status(404).send("Import not found.");
        }
        const pendingImport = imports[0];

        const [trips] = await db.query(
            `SELECT t.trip_id, t.trip_name, t.start_date, t.end_date FROM trips t
             JOIN trip_users s ON t.trip_id = s.trip_id
             WHERE s.user_id = ? AND s.role <> 'viewer' AND s.archived_at IS NULL ORDER BY t.start_date ASC`,
            [userId]
        );

        // A forwarded email often gives dates without a year; if they land a
        // year off one of the user's trips, move them into it and pick it.
        const fitted = fitExtractionToTrips(extractionWithDetails(pendingImport.extracted_data) || {}, trips);
        const extracted = fitted.extracted;
        const yearAdjustedTrip = fitted.trip;

        const booking = extracted.booking || {};
        const toISODate = (d) => (d instanceof Date ? d.toISOString().split('T')[0] : d);
        const bookingStart = booking.start_date;
        const bookingEnd = booking.end_date || bookingStart;
        const coveringTrips = !bookingStart ? [] : trips.filter((trip) => {
            const tripStart = toISODate(trip.start_date);
            const tripEnd = toISODate(trip.end_date);
            if (!tripStart || !tripEnd) return false;
            return tripStart <= bookingEnd && tripEnd >= bookingStart;
        });
        // Someone with no trips yet can only start one, dates or not.
        const noMatchingTrip = trips.length === 0 || (!!bookingStart && coveringTrips.length === 0);
        // The only trip on those dates is picked to begin with.
        const datesTrip = !yearAdjustedTrip && coveringTrips.length === 1 ? coveringTrips[0] : null;

        const duplicates = findBookingDuplicates(booking, await loadEditableBookings(userId));

        res.render('pages/email_import_review', {
            pendingImport,
            duplicates,
            booking,
            extractedData: JSON.stringify(extracted),
            trips,
            noMatchingTrip,
            yearAdjusted: extracted.yearAdjusted || 0,
            yearAdjustedTrip,
            datesTrip,
            view: itineraryView,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Failed to load import review:", err);
        res.status(500).send("❌ Failed to load import.");
    }
});

// Confirm: attach to an existing trip or create a new one, then save the
// booking exactly like the normal flow (including the extras-review step).
router.post('/email-import/:import_id/confirm', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const { import_id } = req.params;
    const { trip_choice, new_trip_name, new_trip_start_date, new_trip_end_date, new_trip_start_location, new_trip_end_location } = req.body;

    try {
        const [imports] = await db.query(
            "SELECT * FROM pending_imports WHERE import_id = ? AND user_id = ? AND status = 'pending'",
            [import_id, userId]
        );
        if (imports.length === 0) {
            return res.status(404).send("Import not found.");
        }

        let tripId = trip_choice;
        let hideExpenses = false;
        const replaceId = parseInt(req.body.replace_booking_id, 10);
        if (replaceId) {
            // Keeping this version of a saved booking: it stays on its trip.
            const [rows] = await db.query(
                `SELECT b.trip_id, (s.role <> 'owner' AND s.hide_expenses) AS hide_expenses FROM bookings b
                 JOIN trip_users s ON s.trip_id = b.trip_id AND s.user_id = ?
                 WHERE b.booking_id = ? AND s.role <> 'viewer'`,
                [userId, replaceId]
            );
            if (rows.length === 0) {
                return res.status(403).send("Access denied: you can't change that booking.");
            }
            tripId = rows[0].trip_id;
            hideExpenses = Boolean(rows[0].hide_expenses);
        } else if (trip_choice === 'new') {
            const [result] = await db.query(
                "INSERT INTO trips (user_id, trip_name, start_date, end_date, start_location, end_location) VALUES (?, ?, ?, ?, ?, ?)",
                [userId, new_trip_name, new_trip_start_date || null, new_trip_end_date || null, new_trip_start_location, new_trip_end_location]
            );
            tripId = result.insertId;
            await db.query("INSERT INTO trip_users (trip_id, user_id, role) VALUES (?, ?, 'owner')", [tripId, userId]);
        } else {
            const [access] = await db.query(
                "SELECT role FROM trip_users WHERE trip_id = ? AND user_id = ?",
                [tripId, userId]
            );
            if (access.length === 0 || access[0].role === 'viewer') {
                return res.status(403).send("Access denied: you can't add bookings to this trip.");
            }
        }

        const { bookingId, hasExtras, replaced, replacedFile } = await insertBookingFromFields(tripId, req.body, {
            via: 'email', name: imports[0].subject || imports[0].original_name, sender: imports[0].sender_email, userId, hideExpenses,
            file: { key: imports[0].file_name, name: imports[0].original_name }
        });
        await db.query("UPDATE pending_imports SET status = 'reviewed' WHERE import_id = ?", [import_id]);

        if (hasExtras) {
            res.redirect(`/trips/${tripId}/bookings/${bookingId}/review-extras${replaced ? '?replaced=1' : ''}`);
        } else {
            res.redirect(`/trips/${tripId}/bookings`);
        }
        await removeUnusedFiles({ db, s3 }, [replacedFile]);
    } catch (err) {
        console.error("❌ Failed to confirm import:", err);
        res.status(500).send("❌ Failed to save this import.");
    }
});

// Discard a pending import without creating anything from it.
router.post('/email-import/:import_id/discard', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const { import_id } = req.params;

    try {
        const [[pendingImport]] = await db.query("SELECT file_name FROM pending_imports WHERE import_id = ? AND user_id = ?", [import_id, userId]);
        await db.query(
            "UPDATE pending_imports SET status = 'discarded' WHERE import_id = ? AND user_id = ?",
            [import_id, userId]
        );
        res.redirect('/email-import');
        if (pendingImport) await removeUnusedFiles({ db, s3 }, [pendingImport.file_name]);
    } catch (err) {
        console.error("❌ Failed to discard import:", err);
        res.status(500).send("❌ Failed to discard.");
    }
});

module.exports = router;
