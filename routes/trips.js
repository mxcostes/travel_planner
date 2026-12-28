const express = require('express');
const router = express.Router();
const db = require('../config/db');
const upload = require('../config/multer');
const uploadMemory = require('../config/multerMemory');
const uploadReceipt = require('../config/multerReceipt');
const s3 = require('../config/r2');
const { GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const uploadReceiptMemory = require('../config/multerReceiptMemory');
const { extractBookingFromPdf, extractItineraryFromPlanText, extractPackingListFromText, extractExpenseFromReceipt } = require('../controllers/bookingExtraction');
const { cleanConfirmation, insertBookingFromFields, insertSelectedExtras, insertSelectedPackingItems, insertSelectedStops } = require('../controllers/bookingSave');
const { detailValues } = require('../controllers/bookingDetails');
const { itemOrigin } = require('../controllers/origins');
const { findBookingDuplicates, findItineraryDuplicate, findExpenseDuplicate, findPackingDuplicate, findStopDuplicate, matchStops, combineStops, matchItinerary, matchExpenses, markPackedAlready } = require('../controllers/importDuplicates');
const { duplicateDecision, renderDuplicatePrompt, holdUpload, heldUpload, takeUpload } = require('../controllers/duplicateCheck');
const { tripFiles, removeUnusedFiles } = require('../controllers/storedFiles');
const { withoutCosts, keepCosts } = require('../controllers/costNotes');
const { receiptExpense } = require('../controllers/receiptReview');
const { inTransaction, loadSettleUp, recordPayment, removePayment, keepSettledShares } = require('../controllers/tripPayments');
const { loadTripGaps, gapTouchesDate, toDay, dayToYmd } = require('../controllers/tripGaps');
const { stayEventsForDay, addLodgingTrips, loadLodgingDays, showsLodgingTrips, sameOnAllDays, isLodging, ymdOf } = require('../controllers/lodgingSegments');
const { fitExtractionToTrip } = require('../controllers/bookingDates');
const destinations = require('../controllers/destinations');
const { checkTripAccess, checkExpensesAccess } = require('../middleware/tripAccess'); // Import middleware
const { visibleItemsWhere, canChangeItem, ownerForNewItem, splitItems } = require('../controllers/packingAccess');
const { aiLimiter, mapsLimiter, activityCardsLimiter, shareLimiter } = require('../middleware/rateLimits');
const invites = require('../controllers/tripInvites');
const { handOver, handoverEmail } = require('../controllers/tripHandover');
const { typed, isEmail } = require('../controllers/accountFields');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');
const viator = require('../controllers/viator');
const schedule = require('../controllers/tripSchedule');
const dayMap = require('../controllers/dayMap');
const itineraryMove = require('../controllers/itineraryMove');
const itineraryView = require('../controllers/itineraryView');
const { bookingRows, bookingTimes } = require('../controllers/bookingsView');
const { money, expenseRows, expenseTotals } = require('../controllers/expensesView');
const tripSummary = require('../controllers/tripSummary');
const { loadTripPrint } = require('../controllers/tripPrint');
const dayPlan = require('../controllers/dayPlan');
const travelTimes = require('../controllers/travelTimes');
require('dotenv').config();

// Expense currency is free-typed (with a datalist of common codes), so
// normalize it to a 3-letter ISO code and fall back to USD for anything else.
function normalizeCurrency(code) {
    const normalized = (code || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(normalized) ? normalized : 'USD';
}

// POST routes a viewer may still use: the drive-time estimate only reads, and
// the budget routes are gated by checkExpensesAccess (any member who can see
// expenses may add them, so costs can be split with everyone on the trip).
// Packing-list routes check each item themselves (viewers keep their own list).
// Archiving only changes the person's own lists, and anyone may leave.
const VIEWER_WRITABLE = [/^\/\d+\/estimate-drive-time$/, /^\/\d+\/budget(\/|$)/, /^\/\d+\/packing_list(\/|$)/, /^\/\d+\/((un)?archive|leave)$/];

// Access guard for every route with a :trip_id in its path. router.param runs
// before the route's own middleware (including the upload handlers), so no
// trip data is read or written, and no file reaches R2, for someone who isn't
// on the trip. Members can read; changing anything needs editor or owner.
// Routes that need more (owner-only sharing, hidden expenses) still add their
// own checkTripAccess / checkExpensesAccess on top.
// Also sets `hideExpenses` for every trip-scoped view (e.g. the navbar, to
// hide the Expenses link).
router.param('trip_id', async (req, res, next, tripId) => {
    if (!/^\d+$/.test(tripId)) {
        return res.status(404).send("Trip not found.");
    }

    const userId = req.session.user?.id;
    if (!userId) {
        return req.method === 'GET'
            ? res.redirect('/auth/login')
            : res.status(401).send("Unauthorized: Please log in.");
    }

    try {
        const [[access]] = await db.query(
            "SELECT role, hide_expenses, archived_at FROM trip_users WHERE trip_id = ? AND user_id = ?",
            [tripId, userId]
        );
        if (!access) {
            return res.status(403).send("Access denied: You are not a participant in this trip.");
        }

        const isRead = req.method === 'GET' || req.method === 'HEAD';
        if (!isRead && access.role === 'viewer' && !VIEWER_WRITABLE.some((re) => re.test(req.path))) {
            return res.status(403).send("Access denied: Viewers can't change this trip.");
        }

        res.locals.tripRole = access.role;
        res.locals.tripArchived = Boolean(access.archived_at);
        res.locals.hideExpenses = !!(access.role !== 'owner' && access.hide_expenses);
        next();
    } catch (err) {
        console.error("❌ Trip access check failed:", err);
        res.status(500).send("Database error.");
    }
});

// Example route to verify it's working
router.get('/', (req, res) => {
    res.send("Trips route is working!");
});

// Add a trip. Saving one needs an account, so ask for that before the form.
router.get('/trip_add', (req, res) => {
    if (!req.session.user || !req.session.user.id) return res.redirect('/auth/login');
    res.render('pages/trip_add', {
        user: req.session.user || { username: "Guest" },
        apiKey: process.env.GOOGLE_API_KEY,  // Pass API key to EJS
        planNext: req.query.next === 'plan' // from the first-visit page: paste a plan once the trip exists
    });
});

// Handle Trip Creation
router.post('/create', async (req, res) => {
    const { trip_name, start_location, end_location } = req.body;

    // Check if user is logged in
    if (!req.session.user || !req.session.user.id) {
        console.error("❌ User session not found");
        return res.status(401).send("Unauthorized: Please log in to create a trip.");
    }

    const userId = req.session.user.id;  // Safe to access now

    // Ensure required fields are present
    if (!trip_name || !start_location || !end_location) {
        console.error("❌ Missing required fields:", req.body);
        return res.status(400).send("All fields are required.");
    }

    // Dates, or "Unscheduled" with an optional length (controllers/tripSchedule.js).
    const dates = schedule.parseTripDates(req.body);
    if (dates.error) return res.status(400).send(dates.error);
    const { start_date, end_date, trip_length } = dates;

    const sql = "INSERT INTO trips (user_id, trip_name, start_date, end_date, trip_length, start_location, end_location) VALUES (?, ?, ?, ?, ?, ?, ?)";

    try {
        const [result] = await db.query(sql, [userId, trip_name, start_date, end_date, trip_length, start_location, end_location]);
        console.log("✅ Trip created successfully:", result);
        const newTripId = result.insertId;

        // Register the creator as owner so the trip shows up on their dashboard
        // and owner-gated routes (edit/share/delete/budget) work for them.
        await db.query(
            "INSERT INTO trip_users (trip_id, user_id, role) VALUES (?, ?, 'owner')",
            [newTripId, userId]
        );

        res.redirect(`/trips/${newTripId}${req.body.next === 'plan' ? '/itinerary/import' : ''}`);
    } catch (err) {
        console.error("❌ MySQL Error:", err);
        res.status(500).send("Database error. Please try again.");
    }
});

// Edit Trip Page and Function
router.get('/:trip_id/edit', checkTripAccess("editor"), async (req, res) => {
    const { trip_id } = req.params;
    const tripSql = "SELECT * FROM trips WHERE trip_id = ?";

    try {
        const [tripResult] = await db.query(tripSql, [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }

        const trip = tripResult[0];
        const stops = await loadStops(trip_id);
        const ymd = (value) => { const day = toDay(value); return day === null ? '' : dayToYmd(day); };
        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        res.render('pages/edit_trip', {
            view: itineraryView,
            user: req.session.user || { username: "Guest" },
            trip,
            stops,
            stopSuggestions: destinations.stopSuggestions(trip, stops),
            unscheduled: schedule.isUnscheduled(trip),
            startYmd: ymd(trip.start_date),
            endYmd: ymd(trip.end_date),
            // Prefilled so ticking "Unscheduled" keeps the trip's length.
            tripLength: schedule.tripLengthFor(trip) || '',
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Trip not found:", err);
        res.status(404).send("Trip not found.");
    }
});

// Handle Trip Update
router.post('/:trip_id/edit', checkTripAccess("editor"), async (req, res) => {
    const { trip_id } = req.params;
    const { trip_name, start_location, end_location } = req.body;

    const dates = schedule.parseTripDates(req.body);
    if (dates.error) return res.status(400).send(dates.error);
    const { start_date, end_date, trip_length } = dates;

    const sql = `
        UPDATE trips
        SET trip_name = ?, start_location = ?, end_location = ?, start_date = ?, end_date = ?, trip_length = ?
        WHERE trip_id = ?
    `;

    try {
        const before = await loadTripRow(trip_id);
        await db.query(sql, [trip_name, start_location, end_location, start_date, end_date, trip_length, trip_id]);
        await moveItineraryForSchedule(trip_id, before, { start_date, end_date });
        console.log("✅ Trip updated successfully");
        res.redirect(`/trips/${trip_id}/`);
    } catch (err) {
        console.error("❌ Failed to update trip:", err);
        res.status(500).send("❌ Failed to update trip.");
    }
});

async function loadTripRow(tripId) {
    const [rows] = await db.query("SELECT * FROM trips WHERE trip_id = ?", [tripId]);
    return rows[0] || { trip_id: tripId };
}

// A trip that gains dates moves its "Day N" entries onto start_date + N - 1;
// one that loses them files its dated entries by day, counting from the old
// start date (entries dated before it keep their date). Scheduled -> scheduled
// leaves the itinerary alone, as editing dates always has.
async function moveItineraryForSchedule(tripId, before, after) {
    const wasUnscheduled = schedule.isUnscheduled(before);
    const nowUnscheduled = schedule.isUnscheduled(after);
    if (wasUnscheduled && !nowUnscheduled) {
        await db.query(
            `UPDATE itinerary SET activity_date = DATE_ADD(?, INTERVAL day_number - 1 DAY), day_number = NULL
             WHERE trip_id = ? AND day_number IS NOT NULL`,
            [after.start_date, tripId]
        );
        await db.query(
            `UPDATE trip_stops
             SET arrive_date = IF(arrive_day IS NULL, arrive_date, DATE_ADD(?, INTERVAL arrive_day - 1 DAY)),
                 leave_date = IF(leave_day IS NULL, leave_date, DATE_ADD(?, INTERVAL leave_day - 1 DAY)),
                 arrive_day = NULL, leave_day = NULL
             WHERE trip_id = ? AND (arrive_day IS NOT NULL OR leave_day IS NOT NULL)`,
            [after.start_date, after.start_date, tripId]
        );
    } else if (!wasUnscheduled && nowUnscheduled) {
        await datesToDayNumbers(tripId, before.start_date);
    }
}

// File an unscheduled trip's dated itinerary entries and stops by day:
// `anchor` is Day 1. Anything dated before it keeps its date.
async function datesToDayNumbers(tripId, anchor) {
    const lastOffset = schedule.MAX_TRIP_DAYS - 1;
    await db.query(
        `UPDATE itinerary SET day_number = DATEDIFF(activity_date, ?) + 1, activity_date = NULL
         WHERE trip_id = ? AND activity_date IS NOT NULL AND DATEDIFF(activity_date, ?) BETWEEN 0 AND ?`,
        [anchor, tripId, anchor, lastOffset]
    );
    await db.query(
        `UPDATE trip_stops
         SET arrive_day = DATEDIFF(arrive_date, ?) + 1,
             leave_day = IF(leave_date IS NULL, NULL, DATEDIFF(leave_date, ?) + 1),
             arrive_date = NULL, leave_date = NULL
         WHERE trip_id = ? AND arrive_date IS NOT NULL AND DATEDIFF(arrive_date, ?) BETWEEN 0 AND ?`,
        [anchor, anchor, tripId, anchor, lastOffset]
    );
}

// Manual expense forms: if this looks like a saved expense and the user
// hasn't chosen yet, show the compare page. True when it did.
async function promptIfDuplicateExpense(req, res, tripId) {
    if (duplicateDecision(req.body)) return false;
    const [saved] = await db.query("SELECT * FROM expenses WHERE trip_id = ?", [tripId]);
    const match = findExpenseDuplicate({ ...req.body, currency: normalizeCurrency(req.body.currency) }, saved);
    if (!match) return false;
    renderDuplicatePrompt(req, res, {
        trip: await loadTripRow(tripId), noun: 'expense',
        match: { ...match, id: match.row.expense_id }, cancelHref: `/trips/${tripId}/budget`
    });
    return true;
}

// For a page that lists itinerary items or expenses: where one came from
// ({ text, bookingId }) or null (see controllers/origins.js).
async function originLookup(tripId) {
    const [bookings] = await db.query("SELECT booking_id, vendor_name FROM bookings WHERE trip_id = ?", [tripId]);
    return (item) => itemOrigin(item, bookings);
}

async function loadTripMembers(tripId) {
    const [members] = await db.query(
        `SELECT users.user_id, users.username, trip_users.role, trip_users.hide_expenses
         FROM trip_users
         JOIN users ON trip_users.user_id = users.user_id
         WHERE trip_users.trip_id = ?`,
        [tripId]
    );
    return members;
}

// A short-lived link to a stored receipt, to look at in the browser.
function receiptUrl({ key, name }) {
    return getSignedUrl(s3, new GetObjectCommand({
        Bucket: process.env.R2_BUCKET,
        Key: key,
        ResponseContentDisposition: `inline; filename="${name}"`
    }), { expiresIn: 300 });
}

// The stored receipt of a saved expense, if it has one.
async function receiptFile(tripId, expenseId) {
    const [[expense]] = await db.query("SELECT receipt_file FROM expenses WHERE expense_id = ? AND trip_id = ?", [expenseId, tripId]);
    return expense ? expense.receipt_file : null;
}

// Insert an expense, or overwrite the one the user chose to update (keeping
// its receipt when this submit has none).
async function saveExpense(tripId, body, paidBy, receipt, decision, via) {
    const { category, amount, currency, description, expense_date } = body;
    const values = [category, parseFloat(amount), normalizeCurrency(currency), paidBy, description, expense_date];
    if (decision && decision.type === 'update') {
        const replaced = receipt ? await receiptFile(tripId, decision.id) : null;
        await db.query(
            `UPDATE expenses SET category = ?, amount = ?, currency = ?, paid_by_user_id = ?, description = ?, expense_date = ?,
                receipt_file = COALESCE(?, receipt_file), receipt_original_name = COALESCE(?, receipt_original_name)
             WHERE expense_id = ? AND trip_id = ?`,
            [...values, receipt ? receipt.key : null, receipt ? receipt.name : null, decision.id, tripId]
        );
        await removeUnusedFiles({ db, s3 }, [replaced]);
        return;
    }
    await db.query(
        `INSERT INTO expenses (trip_id, category, amount, currency, paid_by_user_id, description, expense_date, receipt_file, receipt_original_name, created_via)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tripId, ...values, receipt ? receipt.key : null, receipt ? receipt.name : null, via]
    );
}

// For an import's review page: which extracted itinerary entries and
// expenses look like ones the trip already has (see importDuplicates.js).
async function matchExtrasToTrip(tripId, itinerarySegments = [], expenseItems = []) {
    const [itinerary] = itinerarySegments.length
        ? await db.query("SELECT * FROM itinerary WHERE trip_id = ?", [tripId]) : [[]];
    const [expenses] = expenseItems.length
        ? await db.query("SELECT * FROM expenses WHERE trip_id = ?", [tripId]) : [[]];
    return {
        itineraryMatches: matchItinerary(itinerarySegments, itinerary),
        expenseMatches: matchExpenses(expenseItems, expenses)
    };
}

// The places a trip visits (trip_stops), for the edit page. A database that
// predates the table shows none rather than failing the page.
async function loadStops(tripId) {
    try {
        const [stops] = await db.query(
            `SELECT stop_id, place, DATE_FORMAT(arrive_date, '%Y-%m-%d') AS arrive_date,
                    DATE_FORMAT(leave_date, '%Y-%m-%d') AS leave_date, arrive_day, leave_day
             FROM trip_stops WHERE trip_id = ?
             ORDER BY arrive_date IS NULL AND arrive_day IS NULL, arrive_date, arrive_day, stop_id`,
            [tripId]
        );
        return stops;
    } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') return [];
        throw err;
    }
}

const isYmd = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

// 'YYYY-MM-DD' -> the day after, in the same form.
function nextDay(ymd) {
    const d = new Date(`${ymd}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

// "Mar 3 → Mar 8" / "Mar 3 onward" for a stop's dates; "Day 2 → Day 4" for
// an unscheduled trip's stand-in dates (see controllers/tripSchedule.js).
function stopSpan(stop, unscheduled = false) {
    const fmt = unscheduled
        ? schedule.dayLabel
        : (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (!stop.arrive_date) return 'no dates';
    return stop.leave_date ? `${fmt(stop.arrive_date)} → ${fmt(stop.leave_date)}` : `${fmt(stop.arrive_date)} onward`;
}

// Stretch a saved stop to also cover `incoming` (see combineStops). For an
// unscheduled trip both are in stand-in dates and the result is saved as days.
async function combineIntoStop(tripId, stopId, incoming, unscheduled = false) {
    const [rows] = await db.query("SELECT * FROM trip_stops WHERE stop_id = ? AND trip_id = ?", [stopId, tripId]);
    if (rows.length === 0) throw new Error(`Stop ${stopId} is not in trip ${tripId}`);
    if (unscheduled) {
        const combined = combineStops(schedule.virtualStop(rows[0]), incoming);
        await db.query(
            "UPDATE trip_stops SET arrive_day = ?, leave_day = ?, arrive_date = NULL, leave_date = NULL WHERE stop_id = ? AND trip_id = ?",
            [schedule.dayOfVirtualDate(combined.arrive_date), schedule.dayOfVirtualDate(combined.leave_date), stopId, tripId]
        );
        return;
    }
    const combined = combineStops(rows[0], incoming);
    await db.query(
        "UPDATE trip_stops SET arrive_date = ?, leave_date = ? WHERE stop_id = ? AND trip_id = ?",
        [combined.arrive_date, combined.leave_date, stopId, tripId]
    );
}

// Where a stop form goes back to: the itinerary day it was changed from
// (forms there send return_date, or return_day for an unscheduled trip),
// else the stops list on the edit page.
function stopsReturnUrl(tripId, body) {
    const day = schedule.parseDayCount(body && body.return_day);
    if (day) return `/trips/${tripId}/itinerary?day=${day}`;
    return isYmd(body && body.return_date)
        ? `/trips/${tripId}/itinerary?date=${body.return_date}`
        : `/trips/${tripId}/edit#stops`;
}

// A stop duplicate found on stand-in dates, worded in days for the compare page.
function dayStopMatch(match) {
    const asDay = (value) => schedule.dayLabel(value) || value;
    return {
        ...match,
        id: match.row.stop_id,
        reason: match.reason.replace('around these dates', 'on these days'),
        diff: match.diff.map(d => (d.field === 'arrive_date' || d.field === 'leave_date'
            ? { ...d, saved: asDay(d.saved), incoming: asDay(d.incoming) } : d))
    };
}

// Add a stop. Dates are optional; a leave date before the arrival is dropped.
router.post('/:trip_id/stops/add', checkTripAccess("editor"), async (req, res) => {
    const { trip_id } = req.params;
    // "undefined"/"null" are what a broken autocomplete widget leaves behind.
    let place = String(req.body.place || '').trim().slice(0, 255);
    if (/^(undefined|null)$/i.test(place)) place = '';
    // An unscheduled trip's stops come as day numbers (arrive_day, leave_day)
    // and are worked on below as stand-in dates, so the same rules apply.
    const unscheduled = schedule.isUnscheduled(await loadTripRow(trip_id));
    const dateField = (name) => unscheduled
        ? schedule.virtualDate(schedule.parseDayCount(req.body[name.replace('_date', '_day')]))
        : (isYmd(req.body[name]) ? req.body[name] : null);
    const arrive = dateField('arrive_date');
    let leave = dateField('leave_date');
    // The itinerary's "where are you this day?" form says how long for:
    // just that day (leave the next morning), from that day on (open-ended,
    // until the next stop), or until a date it gives.
    const scope = req.body.scope;
    if (arrive && scope === 'day') leave = nextDay(arrive);
    else if (scope === 'onward') leave = null;
    if (arrive && leave && leave <= arrive) leave = scope === 'until' ? nextDay(arrive) : null;

    if (!place) {
        return res.status(400).send("A stop needs a place.");
    }

    try {
        // The same town on overlapping or back-to-back dates: offer to
        // combine them into one stop rather than save a second.
        const incoming = { place, arrive_date: arrive, leave_date: leave };
        const decision = duplicateDecision(req.body);
        if (!decision) {
            const saved = await loadStops(trip_id);
            const match = findStopDuplicate(incoming, unscheduled ? saved.map(schedule.virtualStop) : saved);
            if (match) {
                return renderDuplicatePrompt(req, res, {
                    trip: await loadTripRow(trip_id), noun: 'stop',
                    match: unscheduled ? dayStopMatch(match) : { ...match, id: match.row.stop_id },
                    updateLabel: `Combine into one stop (${stopSpan(match.combined, unscheduled)})`,
                    cancelHref: stopsReturnUrl(trip_id, req.body)
                });
            }
        }
        if (decision && decision.type === 'update') {
            await combineIntoStop(trip_id, decision.id, incoming, unscheduled);
        } else if (unscheduled) {
            await db.query(
                "INSERT INTO trip_stops (trip_id, place, arrive_day, leave_day) VALUES (?, ?, ?, ?)",
                [trip_id, place, schedule.dayOfVirtualDate(arrive), schedule.dayOfVirtualDate(leave)]
            );
        } else {
            await db.query(
                "INSERT INTO trip_stops (trip_id, place, arrive_date, leave_date) VALUES (?, ?, ?, ?)",
                [trip_id, place, arrive, leave]
            );
        }
        res.redirect(stopsReturnUrl(trip_id, req.body));
    } catch (err) {
        console.error("❌ Failed to add stop:", err);
        res.status(500).send("Failed to add stop.");
    }
});

// Change a stop's place or dates, from the stops list on the edit page.
// Same rules as adding one: dates are optional, a leave date on or before
// the arrival is dropped, and an unscheduled trip's stops are by day.
router.post('/:trip_id/stops/edit/:stop_id', checkTripAccess("editor"), async (req, res) => {
    const { trip_id, stop_id } = req.params;
    let place = String(req.body.place || '').trim().slice(0, 255);
    if (/^(undefined|null)$/i.test(place)) place = '';
    if (!place) {
        return res.status(400).send("A stop needs a place.");
    }

    try {
        const unscheduled = schedule.isUnscheduled(await loadTripRow(trip_id));
        let sql, params;
        if (unscheduled) {
            const arrive = schedule.parseDayCount(req.body.arrive_day) || null;
            let leave = schedule.parseDayCount(req.body.leave_day) || null;
            if (arrive && leave && leave <= arrive) leave = null;
            sql = "UPDATE trip_stops SET place = ?, arrive_day = ?, leave_day = ?, arrive_date = NULL, leave_date = NULL WHERE stop_id = ? AND trip_id = ?";
            params = [place, arrive, leave, stop_id, trip_id];
        } else {
            const arrive = isYmd(req.body.arrive_date) ? req.body.arrive_date : null;
            let leave = isYmd(req.body.leave_date) ? req.body.leave_date : null;
            if (arrive && leave && leave <= arrive) leave = null;
            sql = "UPDATE trip_stops SET place = ?, arrive_date = ?, leave_date = ? WHERE stop_id = ? AND trip_id = ?";
            params = [place, arrive, leave, stop_id, trip_id];
        }
        const [result] = await db.query(sql, params);
        if (result.affectedRows === 0) {
            return res.status(404).send("Stop not found.");
        }
        res.redirect(stopsReturnUrl(trip_id, req.body));
    } catch (err) {
        console.error("❌ Failed to update stop:", err);
        res.status(500).send("Failed to update stop.");
    }
});

// Remove a stop, scoped to the trip in the URL.
router.post('/:trip_id/stops/delete/:stop_id', checkTripAccess("editor"), async (req, res) => {
    const { trip_id, stop_id } = req.params;
    try {
        await db.query("DELETE FROM trip_stops WHERE stop_id = ? AND trip_id = ?", [stop_id, trip_id]);
        res.redirect(stopsReturnUrl(trip_id, req.body));
    } catch (err) {
        console.error("❌ Failed to remove stop:", err);
        res.status(500).send("Failed to remove stop.");
    }
});

// Emails an invite, and leaves the owner a note to show on the trip page with
// the link, so they can pass it on themselves too.
async function sendInvite(req, tripId, { token, email }) {
    const link = `${appUrl() || `${req.protocol}://${req.get('host')}`}/invite?token=${token}`;
    let emailed = false;
    if (canSendEmail()) {
        try {
            const [[trip]] = await db.query("SELECT trip_name FROM trips WHERE trip_id = ?", [tripId]);
            await sendEmail(invites.inviteEmail({ to: email, inviter: req.session.user.username, tripName: trip.trip_name, url: link }));
            emailed = true;
        } catch (err) {
            console.error("❌ Could not email an invite:", err.message);
        }
    }
    req.session.inviteNote = { tripId: Number(tripId), email, link, emailed };
}

// Share Trip: adds someone who has an account, invites someone who doesn't.
router.post('/:trip_id/share', checkTripAccess("owner"), shareLimiter, async (req, res) => {
    const { trip_id } = req.params;
    const { role, hide_expenses } = req.body;
    const email = typed(req.body.user_email);

    if (!isEmail(email)) return res.redirect(`/trips/${trip_id}?share=email#people`);
    if (!invites.isRole(role)) return res.status(400).send("Choose whether they can view or edit the trip.");

    try {
        const [[user]] = await db.query("SELECT user_id FROM users WHERE email = ?", [email]);
        if (!user) {
            const token = await invites.createInvite(db, { tripId: trip_id, email, role, hideExpenses: hide_expenses, invitedBy: req.session.user.id });
            await sendInvite(req, trip_id, { token, email });
            return res.redirect(`/trips/${trip_id}#people`);
        }

        const [[member]] = await db.query("SELECT user_id FROM trip_users WHERE trip_id = ? AND user_id = ?", [trip_id, user.user_id]);
        if (member) return res.redirect(`/trips/${trip_id}?share=already#people`);

        await db.query("INSERT INTO trip_users (trip_id, user_id, role, hide_expenses) VALUES (?, ?, ?, ?)", [trip_id, user.user_id, role, hide_expenses ? 1 : 0]);
        // Invited before they had an account.
        await db.query("DELETE FROM trip_invites WHERE trip_id = ? AND email = ?", [trip_id, email]);
        res.redirect(`/trips/${trip_id}#people`);
    } catch (err) {
        console.error("❌ Failed to share trip:", err);
        res.status(500).send("Failed to share trip.");
    }
});

// Send an invite again, with a new link
router.post('/:trip_id/share/invite/resend', checkTripAccess("owner"), shareLimiter, async (req, res) => {
    const { trip_id } = req.params;
    try {
        const invite = await invites.renewInvite(db, trip_id, typed(req.body.invite_id));
        if (invite) await sendInvite(req, trip_id, invite);
        res.redirect(`/trips/${trip_id}#people`);
    } catch (err) {
        console.error("❌ Failed to resend invite:", err);
        res.status(500).send("Failed to resend the invite.");
    }
});

router.post('/:trip_id/share/invite/cancel', checkTripAccess("owner"), async (req, res) => {
    const { trip_id } = req.params;
    try {
        await db.query("DELETE FROM trip_invites WHERE invite_id = ? AND trip_id = ?", [typed(req.body.invite_id), trip_id]);
        res.redirect(`/trips/${trip_id}#people`);
    } catch (err) {
        console.error("❌ Failed to cancel invite:", err);
        res.status(500).send("Failed to cancel the invite.");
    }
});

//update user permissions
router.post('/:trip_id/share/update', checkTripAccess("owner"), async (req, res) => {
    const { trip_id } = req.params;
    const { user_id, role, hide_expenses } = req.body;

    // The owner only changes by handing the trip over, below.
    if (!invites.isRole(role)) return res.status(400).send("Choose whether they can view or edit the trip.");
    const updateRoleSql = "UPDATE trip_users SET role = ?, hide_expenses = ? WHERE trip_id = ? AND user_id = ? AND role <> 'owner'";

    try {
        await inTransaction(db, async (conn) => {
            // Hiding expenses from someone takes them out of the split.
            if (hide_expenses) await keepSettledShares(conn, trip_id, user_id);
            await conn.query(updateRoleSql, [role, hide_expenses ? 1 : 0, trip_id, user_id]);
        });
        res.redirect(`/trips/${trip_id}`);
    } catch (err) {
        console.error("❌ Failed to update role:", err);
        res.status(500).send("Failed to update role.");
    }
});

// Make someone else on the trip its owner
router.post('/:trip_id/share/owner', checkTripAccess("owner"), async (req, res) => {
    const { trip_id } = req.params;
    const { id: from, username } = req.session.user;
    const to = typed(req.body.user_id);
    try {
        const done = await handOver(db, { tripId: trip_id, from, to });
        res.redirect(`/trips/${trip_id}${done ? '?owner=changed' : ''}#people`);
        if (!done || !canSendEmail()) return;
        const [[person]] = await db.query(
            "SELECT u.username, u.email, t.trip_name FROM trips t JOIN users u ON u.user_id = t.user_id WHERE t.trip_id = ?", [trip_id]);
        await sendEmail(handoverEmail({ to: person.email, username: person.username, from: username, tripName: person.trip_name, url: `${appUrl()}/trips/${trip_id}` }))
            .catch(err => console.error("❌ Could not tell a trip's new owner:", err.message));
    } catch (err) {
        console.error("❌ Failed to hand over trip:", err);
        if (!res.headersSent) res.status(500).send("The trip's owner was not changed. Please try again.");
    }
});

// Takes someone off a trip, unless they own it: a trip always keeps its owner.
async function removeMember(tripId, userId) {
    return inTransaction(db, async (conn) => {
        const [[member]] = await conn.query("SELECT user_id FROM trip_users WHERE trip_id = ? AND user_id = ? AND role <> 'owner' FOR UPDATE", [tripId, userId]);
        if (!member) return false;
        await keepSettledShares(conn, tripId, member.user_id);
        await conn.query("DELETE FROM trip_users WHERE trip_id = ? AND user_id = ?", [tripId, member.user_id]);
        // Their own packing items were only ever visible to them.
        await conn.query("DELETE FROM packing_list WHERE trip_id = ? AND user_id = ?", [tripId, member.user_id]);
        return true;
    });
}

// Leave a trip someone else owns
router.post('/:trip_id/leave', async (req, res) => {
    try {
        if (!(await removeMember(req.params.trip_id, req.session.user.id))) {
            return res.status(400).send("You own this trip. Make someone else its owner first, or delete it.");
        }
        res.redirect('/trips/shared');
    } catch (err) {
        console.error("❌ Failed to leave trip:", err);
        res.status(500).send("Failed to leave the trip.");
    }
});

//remove user permissions
router.post('/:trip_id/share/remove', checkTripAccess("owner"), async (req, res) => {
    const { trip_id } = req.params;
    const { user_id } = req.body;

    if (Number(user_id) === Number(req.session.user.id)) {
        return res.status(400).send("The owner can't be removed from their own trip.");
    }

    try {
        await removeMember(trip_id, user_id);
        res.redirect(`/trips/${trip_id}`);
    } catch (err) {
        console.error("❌ Failed to remove user:", err);
        res.status(500).send("Failed to remove user.");
    }
});

// Archive a trip, or bring it back. Anyone on the trip can: it only changes
// their own lists, and the trip still opens and works as before.
router.post('/:trip_id/archive', async (req, res) => {
    try {
        await db.query("UPDATE trip_users SET archived_at = NOW() WHERE trip_id = ? AND user_id = ? AND archived_at IS NULL", [req.params.trip_id, req.session.user.id]);
        res.redirect('/trips/archived');
    } catch (err) {
        console.error("❌ Failed to archive trip:", err);
        res.status(500).send("Failed to archive trip.");
    }
});

router.post('/:trip_id/unarchive', async (req, res) => {
    const { trip_id } = req.params;
    try {
        await db.query("UPDATE trip_users SET archived_at = NULL WHERE trip_id = ? AND user_id = ?", [trip_id, req.session.user.id]);
        res.redirect(`/trips/${trip_id}`);
    } catch (err) {
        console.error("❌ Failed to unarchive trip:", err);
        res.status(500).send("Failed to unarchive trip.");
    }
});

// Delete a trip for everyone on it. Its bookings, itinerary, expenses and so
// on go with it (ON DELETE CASCADE).
router.post('/:trip_id/delete', checkTripAccess("owner"), async (req, res) => {
    const { trip_id } = req.params;

    const deleteTripSql = "DELETE FROM trips WHERE trip_id = ?";

    try {
        const files = await tripFiles(db, trip_id);
        await db.query(deleteTripSql, [trip_id]);
        res.redirect('/');
        await removeUnusedFiles({ db, s3 }, files);
    } catch (err) {
        console.error("❌ Failed to delete trip:", err);
        res.status(500).send("Failed to delete trip.");
    }
});

//Render budget page
router.get('/:trip_id/budget', checkExpensesAccess(), async (req, res) => {
    const { trip_id } = req.params;

    const sqlTrip = "SELECT * FROM trips WHERE trip_id = ?";
    const sqlExpenses = `
        SELECT e.*, u.username AS paid_by_username
        FROM expenses e
        LEFT JOIN users u ON e.paid_by_user_id = u.user_id
        WHERE e.trip_id = ?
        ORDER BY e.expense_date DESC, e.expense_id DESC
    `;

    try {
        const [tripResult] = await db.query(sqlTrip, [trip_id]);
        if (tripResult.length === 0) {
            console.warn("⚠️ Trip not found for ID:", trip_id);
            return res.status(404).send("Trip not found.");
        }

        const trip = tripResult[0];

        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        const [expenses] = await db.query(sqlExpenses, [trip_id]);
        const tripMembers = await loadTripMembers(trip_id);

        const { settleUp, payments } = await loadSettleUp(db, trip_id);

        res.render('pages/budget', {
            user: req.session.user || { username: "Guest" },
            trip,
            rows: expenseRows(expenses),
            origin: await originLookup(trip_id),
            totals: expenseTotals(expenses),
            money,
            tripMembers,
            settleUp,
            payments,
            paymentRefused: req.query.payment === 'changed',
            edit: parseInt(req.query.edit) || null
        });
    } catch (err) {
        console.error("❌ Database Error:", err);
        res.status(500).send("❌ Failed to fetch trip details.");
    }
});


// ✍️ Route to Add a New Expense
router.post('/:trip_id/budget/add', checkExpensesAccess(), uploadReceipt.single('receiptFile'), async (req, res) => {
    const { trip_id } = req.params;
    const { category, amount, expense_date, paid_by_user_id } = req.body;

    if (!category || !amount || !expense_date) {
        return res.status(400).send("❌ Missing required fields.");
    }

    try {
        if (await promptIfDuplicateExpense(req, res, trip_id)) return;
        const receipt = takeUpload(req);
        const paidBy = paid_by_user_id ? parseInt(paid_by_user_id, 10) : (req.session.user?.id || null);
        await saveExpense(trip_id, req.body, paidBy, receipt, duplicateDecision(req.body), 'manual');
        res.redirect(`/trips/${trip_id}/budget`);
    } catch (err) {
        console.error("❌ Error inserting expense:", err);
        res.status(500).send("❌ Failed to add expense.");
    }
});

router.post('/:trip_id/budget/delete/:expense_id', checkExpensesAccess(), async (req, res) => {
    const { trip_id, expense_id } = req.params;

    const sql = "DELETE FROM expenses WHERE expense_id = ? AND trip_id = ?";

    try {
        const receipt = await receiptFile(trip_id, expense_id);
        await db.query(sql, [expense_id, trip_id]);
        res.redirect(`/trips/${trip_id}/budget`);
        await removeUnusedFiles({ db, s3 }, [receipt]);
    } catch (err) {
        console.error("❌ Failed to delete expense:", err);
        res.status(500).send("Error deleting expense.");
    }
});

router.post('/:trip_id/budget/update/:expense_id', checkExpensesAccess(), uploadReceipt.single('receiptFile'), async (req, res) => {
    const { trip_id, expense_id } = req.params;
    const { category, description, amount, currency, expense_date, paid_by_user_id } = req.body;
    const normalizedCurrency = normalizeCurrency(currency);
    const paidBy = paid_by_user_id ? parseInt(paid_by_user_id, 10) : null;

    let sql = `
        UPDATE expenses
        SET category = ?, description = ?, amount = ?, currency = ?, paid_by_user_id = ?, expense_date = ?
        WHERE expense_id = ? AND trip_id = ?
    `;
    let params = [category, description, parseFloat(amount), normalizedCurrency, paidBy, expense_date, expense_id, trip_id];

    // Only touch the receipt columns if a new file was actually uploaded,
    // so editing the other fields never clears an existing receipt.
    if (req.file) {
        sql = `
            UPDATE expenses
            SET category = ?, description = ?, amount = ?, currency = ?, paid_by_user_id = ?, expense_date = ?, receipt_file = ?, receipt_original_name = ?
            WHERE expense_id = ? AND trip_id = ?
        `;
        params = [category, description, parseFloat(amount), normalizedCurrency, paidBy, expense_date, req.file.key, req.file.originalname, expense_id, trip_id];
    }

    try {
        const replaced = req.file ? await receiptFile(trip_id, expense_id) : null;
        await db.query(sql, params);
        res.redirect(`/trips/${trip_id}/budget`);
        await removeUnusedFiles({ db, s3 }, [replaced]);
    } catch (err) {
        console.error("❌ Failed to update expense:", err);
        res.status(500).send("Error updating expense.");
    }
});

// Mark what someone owes as paid, all or part of it, or undo that.
router.post('/:trip_id/budget/payments', checkExpensesAccess(), async (req, res) => {
    const { trip_id } = req.params;
    const { from, to, amount, currency } = req.body;
    try {
        const saved = await recordPayment(db, { tripId: trip_id, from: typed(from), to: typed(to), amount: typed(amount), currency: typed(currency) });
        res.redirect(`/trips/${trip_id}/budget${saved ? '' : '?payment=changed'}#settle-up`);
    } catch (err) {
        console.error("❌ Failed to save payment:", err);
        res.status(500).send("The payment was not saved. Please try again.");
    }
});

router.post('/:trip_id/budget/payments/delete/:payment_id', checkExpensesAccess(), async (req, res) => {
    const { trip_id, payment_id } = req.params;
    try {
        await removePayment(db, trip_id, payment_id);
        res.redirect(`/trips/${trip_id}/budget#settle-up`);
    } catch (err) {
        console.error("❌ Failed to remove payment:", err);
        res.status(500).send("The payment was not removed. Please try again.");
    }
});

// View/download an expense's receipt
router.get('/:trip_id/budget/receipt/:expense_id', checkExpensesAccess(), async (req, res) => {
    const { trip_id, expense_id } = req.params;
    const sql = "SELECT receipt_file, receipt_original_name FROM expenses WHERE expense_id = ? AND trip_id = ?";

    try {
        const [results] = await db.query(sql, [expense_id, trip_id]);
        if (results.length === 0 || !results[0].receipt_file) {
            return res.status(404).send("Receipt not found.");
        }

        res.redirect(await receiptUrl({ key: results[0].receipt_file, name: results[0].receipt_original_name }));
    } catch (err) {
        console.error("❌ Failed to fetch receipt:", err);
        res.status(404).send("Receipt not found.");
    }
});

// Upload a receipt (photo or PDF) and let Claude extract the expense
// fields, for the user to review and edit before anything is saved. A scan
// that can't go ahead comes back to the upload page saying why.
async function renderReceiptScan(req, res, error = null, status = 200) {
    try {
        const trip = await loadTripRow(req.params.trip_id);
        res.status(status).render('pages/receipt_scan', { trip, error });
    } catch (err) {
        console.error("❌ Failed to load receipt scan page:", err);
        res.status(500).send("❌ Failed to load page.");
    }
}

function uploadReceiptToScan(req, res, next) {
    uploadReceiptMemory.single('receiptFile')(req, res, (err) => {
        if (err) {
            const tooLarge = err.code === 'LIMIT_FILE_SIZE';
            return renderReceiptScan(req, res, tooLarge ? 'That file is over 10 MB. Try a smaller photo or PDF.'
                : 'That file can\'t be scanned. Use a JPEG, PNG, WEBP or PDF.', tooLarge ? 413 : 400);
        }
        next();
    });
}

router.get('/:trip_id/budget/scan-receipt', checkExpensesAccess(), (req, res) => renderReceiptScan(req, res));

router.post('/:trip_id/budget/scan-receipt', checkExpensesAccess(), aiLimiter, uploadReceiptToScan, async (req, res) => {
    const { trip_id } = req.params;
    if (!req.file) return renderReceiptScan(req, res, 'Choose a receipt photo or PDF first.', 400);

    try {
        const trip = await loadTripRow(trip_id);

        const { expense, missing } = receiptExpense(await extractExpenseFromReceipt(req.file.buffer, req.file.mimetype));

        const key = Date.now() + '-' + req.file.originalname;
        await s3.send(new PutObjectCommand({
            Bucket: process.env.R2_BUCKET,
            Key: key,
            Body: req.file.buffer,
            ContentType: req.file.mimetype
        }));

        const [saved] = await db.query(
            `SELECT e.*, u.username AS paid_by_username FROM expenses e
             LEFT JOIN users u ON e.paid_by_user_id = u.user_id WHERE e.trip_id = ?`, [trip_id]);
        const match = findExpenseDuplicate(expense, saved);
        // Updating a saved expense shouldn't quietly change who paid for it.
        const payer = match ? match.row : { paid_by_user_id: req.session.user?.id };

        res.render('pages/receipt_review', {
            trip,
            expense: { ...expense, paid_by_user_id: payer.paid_by_user_id, paid_by_username: payer.paid_by_username },
            missing,
            match,
            tripMembers: await loadTripMembers(trip_id),
            uploadToken: holdUpload(req, { key, originalname: req.file.originalname }),
            isImage: req.file.mimetype.startsWith('image/'),
            originalName: req.file.originalname
        });
    } catch (err) {
        console.error("❌ Failed to scan receipt:", err);
        renderReceiptScan(req, res, 'That receipt couldn\'t be read. Try again, or enter the expense yourself.', 500);
    }
});

// The receipt being reviewed, which no expense has yet. Only for whoever
// scanned it: see holdUpload.
router.get('/:trip_id/budget/scan-receipt/file/:token', checkExpensesAccess(), async (req, res) => {
    const receipt = heldUpload(req, req.params.token);
    if (!receipt) return res.status(404).send("Receipt not found.");
    try {
        res.redirect(await receiptUrl(receipt));
    } catch (err) {
        console.error("❌ Failed to fetch receipt:", err);
        res.status(404).send("Receipt not found.");
    }
});

router.post('/:trip_id/budget/scan-receipt/confirm', checkExpensesAccess(), async (req, res) => {
    const { trip_id } = req.params;
    const { category, amount, expense_date, paid_by_user_id } = req.body;

    if (!category || !amount || !expense_date) {
        return res.status(400).send("❌ Missing required fields.");
    }

    try {
        if (await promptIfDuplicateExpense(req, res, trip_id)) return;
        // Left as "Not set" on an expense that has no payer: keep it so.
        const paidBy = paid_by_user_id ? parseInt(paid_by_user_id, 10) : null;
        await saveExpense(trip_id, req.body, paidBy, takeUpload(req), duplicateDecision(req.body), 'receipt');
        res.redirect(`/trips/${trip_id}/budget`);
    } catch (err) {
        console.error("❌ Failed to save scanned expense:", err);
        res.status(500).send("❌ Failed to save expense.");
    }
});


// ---------- Packing list ----------
// Items are shared ("group gear", user_id NULL) or one member's own. See
// controllers/packingAccess.js for who sees and changes what. Viewers may get
// past the router.param guard on these routes (VIEWER_WRITABLE) so they can
// keep their own list; each route below checks the item itself.

async function tripMemberCount(tripId) {
    const [[row]] = await db.query("SELECT COUNT(*) AS n FROM trip_users WHERE trip_id = ?", [tripId]);
    return row.n;
}

async function loadVisiblePackingItems(tripId, userId) {
    const { sql, params } = visibleItemsWhere(tripId, userId);
    const [items] = await db.query(`SELECT * FROM packing_list WHERE ${sql} ORDER BY item_id`, params);
    return items;
}

async function loadVisiblePackingItem(tripId, itemId, userId) {
    const { sql, params } = visibleItemsWhere(tripId, userId);
    const [[item]] = await db.query(`SELECT * FROM packing_list WHERE item_id = ? AND ${sql}`, [itemId, ...params]);
    return item || null;
}

// Loads the item and checks this member may change it; sends the error
// response and returns null when not.
async function packingItemToChange(req, res) {
    const { trip_id, item_id } = req.params;
    const userId = req.session.user.id;
    const item = await loadVisiblePackingItem(trip_id, item_id, userId);
    if (!item) {
        res.status(404).send("Item not found.");
        return null;
    }
    if (!canChangeItem(item, res.locals.tripRole, userId)) {
        res.status(403).send("Access denied: Only editors can change the group packing list.");
        return null;
    }
    return item;
}

// Route: Add Item to Packing List
router.post('/:trip_id/packing_list/add', async (req, res) => {
    const { trip_id } = req.params;
    const { item_name } = req.body;
    const userId = req.session.user.id;

    if (!item_name || !item_name.trim()) {
        return res.status(400).send("Item name cannot be empty.");
    }

    try {
        if (!duplicateDecision(req.body)) {
            const match = findPackingDuplicate(item_name, await loadVisiblePackingItems(trip_id, userId));
            if (match) {
                return renderDuplicatePrompt(req, res, {
                    trip: await loadTripRow(trip_id), noun: 'item', canUpdate: false,
                    match: { ...match, id: match.row.item_id }, cancelHref: `/trips/${trip_id}/packing_list`
                });
            }
        }
        const owner = ownerForNewItem({
            wantShared: !!req.body.shared, role: res.locals.tripRole, userId,
            memberCount: await tripMemberCount(trip_id)
        });
        await db.query("INSERT INTO packing_list (trip_id, item_name, user_id) VALUES (?, ?, ?)", [trip_id, item_name.trim(), owner]);
        res.redirect(`/trips/${trip_id}/packing_list`);
    } catch (err) {
        console.error("❌ DB Insert Error:", err);
        res.status(500).send("❌ DB Insert Error");
    }
});

// Route: Delete Item from Packing List
router.post('/:trip_id/packing_list/delete/:item_id', async (req, res) => {
    const { trip_id } = req.params;

    try {
        const item = await packingItemToChange(req, res);
        if (!item) return;
        await db.query("DELETE FROM packing_list WHERE item_id = ? AND trip_id = ?", [item.item_id, trip_id]);
        res.redirect(`/trips/${trip_id}/packing_list`);
    } catch (err) {
        console.error("❌ Error deleting packing list item:", err);
        res.status(500).send("❌ Failed to delete item.");
    }
});

// Route: Update Packing List Item Name
router.post('/:trip_id/packing_list/edit/:item_id', async (req, res) => {
    const { trip_id } = req.params;
    const { item_name } = req.body;

    if (!item_name || !item_name.trim()) {
        return res.status(400).send("Item name cannot be empty.");
    }

    try {
        const item = await packingItemToChange(req, res);
        if (!item) return;
        await db.query("UPDATE packing_list SET item_name = ? WHERE item_id = ? AND trip_id = ?", [item_name.trim(), item.item_id, trip_id]);
        res.redirect(`/trips/${trip_id}/packing_list`);
    } catch (err) {
        console.error("❌ Failed to update item:", err);
        res.status(500).send("Failed to update item.");
    }
});

// Move an item between the group list and the member's own list. Both
// directions change the shared list, so both need editor or owner.
router.post('/:trip_id/packing_list/move/:item_id', async (req, res) => {
    const { trip_id } = req.params;
    const userId = req.session.user.id;
    const role = res.locals.tripRole;

    if (role !== 'owner' && role !== 'editor') {
        return res.status(403).send("Access denied: Only editors can change the group packing list.");
    }

    try {
        const item = await packingItemToChange(req, res);
        if (!item) return;
        const newOwner = item.user_id == null ? userId : null;
        await db.query("UPDATE packing_list SET user_id = ? WHERE item_id = ? AND trip_id = ?", [newOwner, item.item_id, trip_id]);
        res.redirect(`/trips/${trip_id}/packing_list`);
    } catch (err) {
        console.error("❌ Failed to move item:", err);
        res.status(500).send("Failed to move item.");
    }
});

// Route: Update Packed Status
router.patch('/:trip_id/packing_list/update/:item_id', async (req, res) => {
    const { trip_id } = req.params;
    const packed = req.body.packed === true || req.body.packed === 'true' || req.body.packed === 1 || req.body.packed === '1';

    try {
        const userId = req.session.user.id;
        const item = await loadVisiblePackingItem(trip_id, req.params.item_id, userId);
        if (!item) return res.status(404).json({ error: "Item not found" });
        if (!canChangeItem(item, res.locals.tripRole, userId)) return res.status(403).json({ error: "Only editors can change the group packing list" });
        await db.query("UPDATE packing_list SET packed = ? WHERE item_id = ? AND trip_id = ?", [packed, item.item_id, trip_id]);
        res.json({ success: true });
    } catch (err) {
        console.error("❌ DB Update Error:", err);
        res.status(500).json({ error: "DB Update Error" });
    }
});

// Paste a free-form packing list (e.g. suggested by an AI assistant) and let
// Claude split it into individual items for review before anything is saved.
router.get('/:trip_id/packing_list/import', (req, res) => renderPackingImport(req, res));

// The paste page. After a problem it comes back with what was pasted.
async function renderPackingImport(req, res, error = null, status = 200) {
    try {
        const trip = await loadTripRow(req.params.trip_id);
        res.status(status).render('pages/packing_list_import', { trip, error, listText: (req.body && req.body.listText) || '' });
    } catch (err) {
        console.error("❌ Failed to load packing list import page:", err);
        res.status(500).send("❌ Failed to load page.");
    }
}

router.post('/:trip_id/packing_list/import', aiLimiter, async (req, res) => {
    const { trip_id } = req.params;
    const listText = String(req.body.listText || '').trim();
    if (!listText) return renderPackingImport(req, res, 'Paste a packing list first.', 400);

    try {
        const trip = await loadTripRow(trip_id);

        const items = (await extractPackingListFromText(listText)).filter(item => item.item_name && item.item_name.trim());
        if (items.length === 0) {
            return renderPackingImport(req, res, 'No items were found in that text. Check that the whole list was pasted.', 422);
        }

        const role = res.locals.tripRole;
        const sharedTrip = (await tripMemberCount(trip_id)) > 1;
        const marked = markPackedAlready(items, await loadVisiblePackingItems(trip_id, req.session.user.id));
        res.render('pages/packing_list_import_review', {
            trip,
            // With nobody else on the trip there is one list, whoever its items belong to.
            items: marked.map(item => (!sharedTrip && item.already && item.already !== 'repeat' ? { ...item, already: 'list' } : item)),
            sharedTrip,
            canShare: role === 'owner' || role === 'editor'
        });
    } catch (err) {
        console.error("❌ Failed to extract packing list:", err);
        renderPackingImport(req, res, 'That list couldn\'t be read. Your text is still here, so try again in a moment.', 500);
    }
});

router.post('/:trip_id/packing_list/import/confirm', async (req, res) => {
    const { trip_id } = req.params;

    try {
        const owner = ownerForNewItem({
            wantShared: req.body.shared === '1', role: res.locals.tripRole,
            userId: req.session.user.id, memberCount: await tripMemberCount(trip_id)
        });
        await insertSelectedPackingItems(trip_id, req.body, owner);
        res.redirect(`/trips/${trip_id}/packing_list`);
    } catch (err) {
        console.error("❌ Failed to import packing list:", err);
        res.status(500).send("❌ Failed to save the selected items.");
    }
});

// Route: Display Packing List Page
router.get('/:trip_id/packing_list', async (req, res) => {
    const { trip_id } = req.params;
    const userId = req.session.user.id;
    const role = res.locals.tripRole;

    try {
        const [tripResults] = await db.query("SELECT * FROM trips WHERE trip_id = ?", [trip_id]);
        if (tripResults.length === 0) return res.status(404).send("Trip not found.");
        const trip = tripResults[0];

        const items = await loadVisiblePackingItems(trip_id, userId);
        const { sharedItems, myItems } = splitItems(items);

        // 🎯 Format trip start & end dates
        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        res.render('pages/packing_list', {
            trip,
            packingList: items, // what this member sees: the group gear plus their own
            sharedItems, myItems,
            sharedTrip: (await tripMemberCount(trip_id)) > 1,
            canEditShared: role === 'owner' || role === 'editor'
        });
    } catch (err) {
        console.error("❌ DB Fetch Error:", err);
        res.status(500).send("❌ DB Fetch Error");
    }
});


// Itinerary of an unscheduled trip: one page per day number instead of per
// date. Days run to the trip length; with no length, one more day than the
// last one used, so the plan can grow. Bookings, gaps and stops are dated,
// so a day shows none of them.
async function renderDayItinerary(req, res, trip) {
    const tripId = trip.trip_id;
    const [[{ maxDay }]] = await db.query(
        "SELECT MAX(day_number) AS maxDay FROM itinerary WHERE trip_id = ?", [tripId]
    );
    const dayCount = schedule.unscheduledDayCount(trip.trip_length, maxDay);
    const openEnded = !trip.trip_length;
    const selectedDay = schedule.pickDay(req.query.day, dayCount, openEnded);

    const [activities] = await db.query(
        "SELECT * FROM itinerary WHERE trip_id = ? AND day_number = ? ORDER BY start_time IS NULL, start_time ASC",
        [tripId, selectedDay]
    );
    const [accommodations] = await db.query("SELECT * FROM accommodations WHERE trip_id = ?", [tripId]);

    // The plan is on stand-in dates (see loadTripPlan), so ask about Day N's.
    const plan = await destinations.loadTripPlan(db, trip);
    const dayDetail = destinations.destinationDetailForDay(plan, schedule.virtualDate(selectedDay));
    if (dayDetail.stop) {
        dayDetail.stop.arriveDay = schedule.dayOfVirtualDate(dayDetail.stop.arrive);
        dayDetail.stop.leaveDay = schedule.dayOfVirtualDate(dayDetail.stop.leave);
    }

    const totalDays = Math.max(dayCount, selectedDay);
    res.render('pages/itinerary', {
        view: itineraryView,
        bookingTimes,
        origin: await originLookup(tripId),
        days: itineraryView.tripDays(trip, await activityCounts(tripId), { unscheduled: true, totalDays }),
        timeline: itineraryView.dayTimeline(activities),
        stayRowId: dayMap.stayRowId,
        canShowLodgingTrips: false, // bookings are dated
        googleRoutes: dayMap.googleRoutes(itineraryView.dayTimeline(activities)),
        canUndo: canUndoDelete(req, tripId),
        activityCategories: viator.CATEGORIES, // filter chips on an empty day's activity cards
        user: req.session.user || { username: "Guest" },
        trip,
        totalDays,
        openEnded,
        selectedDay,
        edit: parseInt(req.query.edit) || null,
        activities,
        accommodations,
        bookings: [],
        tripGaps: [],
        dayDestination: dayDetail.place,
        dayDestinationDetail: dayDetail,
        selectedDate: null,
        selectedDateFormatted: `Day ${selectedDay}`,
        unscheduled: true,
        dayQuery: `day=${selectedDay}`,
        moveNotice: itineraryMove.moveNotice(req.query),
        deleteNotice: itineraryMove.deleteNotice(req.query),
        mapBookings: [],
        mapStops: dayMap.mapStops(activities), // numbers the list like the map's pins
        dayMapJson: dayMap.jsonForScript({ stops: dayMap.mapStops(activities), destination: dayDetail.place || null }),
        dayPlanJson: dayMap.jsonForScript(dayPlan.planData(activities)),
        apiKey: process.env.GOOGLE_API_KEY
    });
}

// Where an itinerary form goes back to: the day it came from, as ?day=N for
// an unscheduled trip or ?date=YYYY-MM-DD for a scheduled one.
function itineraryDayQuery(src = {}) {
    const day = schedule.parseDayCount(src.day);
    if (day) return `day=${day}`;
    return isYmd(src.date) ? `date=${src.date}` : '';
}

// How many activities each day has, for the day strip and the whole-trip page.
async function activityCounts(tripId) {
    const [rows] = await db.query(
        `SELECT DATE_FORMAT(activity_date, '%Y-%m-%d') AS ymd, day_number, COUNT(*) AS n
         FROM itinerary WHERE trip_id = ? GROUP BY ymd, day_number`, [tripId]
    );
    return rows;
}

// Deletes activities (only this trip's) and keeps them in the session, so the
// "Deleted" note can offer Undo. Only the latest delete can be undone.
async function deleteActivities(req, tripId, ids) {
    const [rows] = await db.query(
        "SELECT *, DATE_FORMAT(activity_date, '%Y-%m-%d') AS activity_date FROM itinerary WHERE trip_id = ? AND activity_id IN (?)",
        [tripId, ids]
    );
    const [result] = await db.query("DELETE FROM itinerary WHERE trip_id = ? AND activity_id IN (?)", [tripId, ids]);
    if (rows.length) req.session.deletedActivities = { tripId: Number(tripId), rows };
    return result.affectedRows;
}

function canUndoDelete(req, tripId) {
    const saved = req.session.deletedActivities;
    return Boolean(req.query.deleted && saved && saved.tripId === Number(tripId));
}

//  Route to render Itinerary Page (Updated with accommodations and formatted trip + activity dates)
router.get('/:trip_id/itinerary', async (req, res) => {
    const { trip_id } = req.params;

    const tripSql = "SELECT * FROM trips WHERE trip_id = ?";
    const activitiesSql = `
        SELECT * FROM itinerary
        WHERE trip_id = ? AND activity_date = ?
        ORDER BY start_time IS NULL, start_time ASC
    `;
    const accommodationsSql = `
        SELECT * FROM accommodations
        WHERE trip_id = ?
    `;
    const bookingsSql = `
        SELECT * FROM bookings
        WHERE trip_id = ?
        AND (
            -- Flights and other transport belong only to the days they
            -- depart and arrive, not every day in between.
            (accommodation_type = 'Transportation' AND (start_date = ? OR end_date = ?))
            -- Lodging and everything else covers its whole range; a booking
            -- with no end date is a single-day booking.
            OR (accommodation_type <> 'Transportation' AND start_date <= ? AND COALESCE(end_date, start_date) >= ?)
        )
    `;

    try {
        const [tripResult] = await db.query(tripSql, [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }
        const trip = tripResult[0];

        //  Format trip start and end dates
        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        // No dates yet: the itinerary is "Day 1", "Day 2"... instead.
        if (trip.unscheduled) return renderDayItinerary(req, res, trip);

        // ✅ If no date is selected, default to the first date of the trip
        const selectedDateRaw = isYmd(req.query.date) ? req.query.date : dayToYmd(toDay(trip.start_date));
        const [year, month, day] = selectedDateRaw.split('-').map(Number);
        const selectedDateObj = new Date(year, month - 1, day);
        const selectedDateFormatted = selectedDateObj.toLocaleDateString('en-US', options);
        const selectedDate = selectedDateRaw; // Keep original string for comparison in EJS

        const edit = parseInt(req.query.edit) || null;

        const [activitiesResult] = await db.query(activitiesSql, [trip_id, selectedDate]);

        const [accommodationsResult] = await db.query(accommodationsSql, [trip_id]);

        const [bookingsResult] = await db.query(bookingsSql, [trip_id, selectedDate, selectedDate, selectedDate, selectedDate]);
        bookingsResult.forEach(booking => {
            booking.formattedStartDate = new Date(booking.start_date).toLocaleDateString('en-US', options);
            // No end date is a single-day booking; new Date(null) would read as 1970.
            booking.formattedEndDate = booking.end_date
                ? new Date(booking.end_date).toLocaleDateString('en-US', options)
                : null;
        });

        const plan = await destinations.loadTripPlan(db, trip);
        const dayDetail = destinations.destinationDetailForDay(plan, selectedDate);
        const allGaps = await loadTripGaps(db, trip, plan);
        const dayGaps = [...allGaps.transport, ...allGaps.lodging].filter(gap => gapTouchesDate(gap, selectedDate));
        // Check-in / check-out of the stays booked this day, shown in the day's list.
        const stayEvents = stayEventsForDay(bookingsResult, selectedDate, activitiesResult);
        const planned = itineraryView.dayTimeline(activitiesResult, stayEvents);
        const lodgingDays = await loadLodgingDays(db, trip_id);
        const lodgingTrips = showsLodgingTrips(trip, lodgingDays, selectedDate);
        const timeline = lodgingTrips ? addLodgingTrips(planned, bookingsResult, selectedDate) : planned;

        const days = itineraryView.tripDays(trip, await activityCounts(trip_id));
        res.render('pages/itinerary', {
            view: itineraryView,
            bookingTimes,
            origin: await originLookup(trip_id),
            days,
            timeline,
            stayRowId: dayMap.stayRowId,
            // The switch for leaving from and returning to the lodging.
            lodgingTrips,
            googleRoutes: dayMap.googleRoutes(timeline, bookingsResult, { lodging: lodgingTrips }),
            lodgingTripsSame: sameOnAllDays(trip, lodgingDays),
            canShowLodgingTrips: activitiesResult.length > 0 && bookingsResult.some(isLodging),
            canUndo: canUndoDelete(req, trip_id),
            activityCategories: viator.CATEGORIES, // filter chips on an empty day's activity cards
            user: req.session.user || { username: "Guest" },
            trip,
            totalDays: days.length,
            edit,
            activities: activitiesResult,
            accommodations: accommodationsResult,
            bookings: bookingsResult,
            tripGaps: dayGaps,
            // Where the traveller is that day (and how we know), shown under
            // the day's heading and used for the activity and car links.
            dayDestination: dayDetail.place,
            dayDestinationDetail: dayDetail,
            selectedDate,
            selectedDateFormatted,
            unscheduled: false,
            openEnded: false,
            selectedDay: null,
            dayQuery: `date=${selectedDate}`,
            moveNotice: itineraryMove.moveNotice(req.query),
            deleteNotice: itineraryMove.deleteNotice(req.query),
            mapStops: dayMap.mapStops(activitiesResult), // numbers the list like the map's pins
            mapBookings: dayMap.mapBookings(bookingsResult),
            dayMapJson: dayMap.jsonForScript({ stops: dayMap.mapStops(activitiesResult), bookings: dayMap.mapBookings(bookingsResult), route: lodgingTrips ? dayMap.dayRoute(timeline) : null, destination: dayDetail.place || null }),
            dayPlanJson: dayMap.jsonForScript(dayPlan.planData(activitiesResult, dayPlan.startingPoints(bookingsResult, selectedDate))),
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Failed to load itinerary:", err);
        res.status(500).send("❌ Failed to load itinerary.");
    }
});

// Browse affiliate activity links for every place this trip visits - its
// stops, booked stays, arrivals and itinerary towns (see
// controllers/destinations.js), in visiting order and never home.
router.get('/:trip_id/activities', async (req, res) => {
    const { trip_id } = req.params;

    const tripSql = "SELECT * FROM trips WHERE trip_id = ?";

    try {
        const [tripResult] = await db.query(tripSql, [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }
        const trip = tripResult[0];

        const plan = await destinations.loadTripPlan(db, trip);

        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));
        // "Sat, Mar 13 to Wed, Mar 17", or "Day 1 to Day 3" without dates.
        const dayName = (ymd) => (trip.unscheduled ? `Day ${schedule.dayOfVirtualDate(ymd)}` : itineraryView.dateText(ymd));

        res.render('pages/activities', {
            user: req.session.user || { username: "Guest" },
            trip,
            places: destinations.tripDestinations(plan).map((name) => ({
                name,
                when: destinations.daysInPlace(plan, name)
                    .map(({ from, to }) => (from === to ? dayName(from) : `${dayName(from)} to ${dayName(to)}`)).join(', ')
            })),
            activityCategories: viator.CATEGORIES, // filter chips above the cards
            apiKey: process.env.GOOGLE_API_KEY // city autocomplete on the search box
        });
    } catch (err) {
        console.error("❌ Failed to load activities page:", err);
        res.status(500).send("❌ Failed to load activities page.");
    }
});

// Viator activity cards for one destination, fetched by public/js/activityCards.js.
// Any trip member may read them (router.param above has already checked
// membership). The destination is free text so the activities page's "somewhere
// else?" search works too; it only ever reaches Viator as a search term.
// { available: false } tells the page to keep its plain affiliate link.
router.get('/:trip_id/activities/cards', activityCardsLimiter, async (req, res) => {
    const destination = String(req.query.destination || '').trim().slice(0, 200);
    if (!destination || !viator.isConfigured()) {
        return res.json({ available: false });
    }

    // ?tag= is one of viator.CATEGORIES; anything else means "all".
    const tag = viator.categoryId(req.query.tag);
    const result = await viator.topActivities(destination, { count: req.query.count, tag });
    if (!result) {
        return res.json({ available: false });
    }
    if (result.products.length === 0) {
        // The place is known but nothing matches: with a category picked the
        // page says so instead of falling back to the plain link.
        return res.json({ available: false, noMatches: Boolean(tag) });
    }

    res.set('Cache-Control', 'private, max-age=600');
    res.json({
        available: true,
        destination: { name: result.destination.name, url: result.destination.url },
        products: result.products
    });
});

// ✍️ Add Activity to Itinerary with Correct Duration
router.post('/:trip_id/itinerary/add', async (req, res) => {
    const { trip_id } = req.params;
    const { activity_type, activity_name, start_time, location, details } = req.body;
    // Also what the duplicate check compares and, if it asks, sends back here.
    const duration = req.body.duration = itineraryView.durationFromForm(req.body);
    // Set when a Places suggestion was picked for the location (placesAutocomplete.js).
    const coords = location ? dayMap.parseCoords({ lat: req.body.location_lat, lng: req.body.location_lng, place_id: req.body.location_place_id }) : null;
    const coordValues = coords ? [coords.lat, coords.lng, coords.place_id] : [null, null, null];

    const sql = `
        INSERT INTO itinerary
        (trip_id, activity_type, activity_name, activity_date, day_number, start_time, duration, location, details, lat, lng, place_id, created_via)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')
    `;

    try {
        // An unscheduled trip files activities by day number, a scheduled one by date.
        const trip = await loadTripRow(trip_id);
        const unscheduled = schedule.isUnscheduled(trip);
        const activity_date = unscheduled ? null : (req.body.activity_date || null);
        const day_number = unscheduled ? (schedule.parseDayCount(req.body.day_number) || 1) : null;
        const back = unscheduled ? `day=${day_number}` : `date=${encodeURIComponent(activity_date || '')}`;

        const decision = duplicateDecision(req.body);
        if (!decision) {
            const [saved] = unscheduled
                ? await db.query("SELECT * FROM itinerary WHERE trip_id = ? AND day_number = ?", [trip_id, day_number])
                : await db.query("SELECT * FROM itinerary WHERE trip_id = ?", [trip_id]);
            const match = findItineraryDuplicate(req.body, saved);
            if (match) {
                return renderDuplicatePrompt(req, res, {
                    trip, noun: 'activity',
                    match: { ...match, id: match.row.activity_id }, cancelHref: `/trips/${trip_id}/itinerary?${back}`
                });
            }
        }
        if (decision && decision.type === 'update') {
            await db.query(
                `UPDATE itinerary SET time_locked = CASE WHEN start_time <=> ? THEN time_locked ELSE NULL END,
                    activity_type = ?, activity_name = ?, activity_date = ?, day_number = ?, start_time = ?, duration = ?, location = ?, details = ?, lat = ?, lng = ?, place_id = ?
                 WHERE activity_id = ? AND trip_id = ?`,
                [start_time || null, activity_type, activity_name, activity_date, day_number, start_time || null, duration || null, location || null, details || null, ...coordValues, decision.id, trip_id]
            );
            return res.redirect(`/trips/${trip_id}/itinerary?${back}`);
        }
        // No time picked saves as no time (TIME rejects '').
        await db.query(sql, [trip_id, activity_type, activity_name, activity_date, day_number, start_time || null, duration || null, location, details, ...coordValues]);
        console.log("✅ Activity added successfully");
        res.redirect(`/trips/${trip_id}/itinerary?${back}`);
    } catch (err) {
        console.error("❌ Failed to add activity:", err);
        res.status(500).send("❌ Failed to add activity.");
    }
});

// Update Itinerary Item (POST)
router.post('/:trip_id/itinerary/update/:activity_id', async (req, res) => {
    const { trip_id, activity_id } = req.params;
    const { activity_type, activity_name, start_time, location, details } = req.body;
    const back = itineraryDayQuery(req.query);
    const coords = location ? dayMap.parseCoords({ lat: req.body.location_lat, lng: req.body.location_lng, place_id: req.body.location_place_id }) : null;

    // New coordinates when a Places suggestion was picked; otherwise the saved
    // ones stay only while the location text is unchanged. The coordinate
    // columns come before location in SET because MySQL assigns left to right,
    // so "location <=> ?" still compares against the old text. time_locked is
    // the same: a time typed here is one the user chose, so "Reorder and plan"
    // treats it as locked again; an unchanged time keeps what it was.
    const updateSql = `
      UPDATE itinerary
      SET lat = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN lat ELSE NULL END,
          lng = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN lng ELSE NULL END,
          place_id = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN place_id ELSE NULL END,
          time_locked = CASE WHEN start_time <=> ? THEN time_locked ELSE NULL END,
          activity_type = ?, activity_name = ?, start_time = ?, duration = ?, location = ?, details = ?,
          activity_date = COALESCE(?, activity_date), day_number = COALESCE(?, day_number)
      WHERE trip_id = ? AND activity_id = ?
    `;
    const lat = coords ? coords.lat : null;
    const lng = coords ? coords.lng : null;
    const placeId = coords ? coords.place_id : null;
    const loc = location || null;

    try {
        // A changed day is checked like a move, and leaves the same note.
        const sentDay = req.body.activity_date || req.body.day_number;
        const moving = Boolean(sentDay) && sentDay !== (req.query.day || req.query.date);
        let target = {};
        if (moving) {
            const trip = await loadTripRow(trip_id);
            const [[{ maxDay }]] = await db.query("SELECT MAX(day_number) AS maxDay FROM itinerary WHERE trip_id = ?", [trip_id]);
            target = itineraryMove.parseMoveTarget(trip, { to_date: req.body.activity_date, to_day: req.body.day_number }, maxDay);
            if (target.error) return res.status(400).send(target.error);
        }
        await db.query(updateSql, [
            lat, lat, loc,
            lng, lng, loc,
            // A picked place with no id still replaces the old id.
            lat, placeId, loc,
            start_time || null,
            // A cleared time saves as no time (TIME rejects '').
            activity_type, activity_name, start_time || null, itineraryView.durationFromForm(req.body), location, details,
            target.date || null, target.day || null, trip_id, activity_id
        ]);
        const moved = !moving ? '' : `&moved=1&${target.day ? `moved_day=${target.day}` : `moved_date=${target.date}`}`;
        res.redirect(`/trips/${trip_id}/itinerary?${back}${moved}`);
    } catch (err) {
        console.error("❌ Failed to update activity:", err);
        res.status(500).send("❌ Failed to update activity.");
    }
});

// The day map looked up an item's location (Places) and saves where it is,
// so the next visit doesn't look it up again. Only fills in an item that has
// no coordinates yet and whose location is still the text that was looked
// up. Editors only (viewers are stopped by the router.param guard).
router.post('/:trip_id/itinerary/:activity_id/coords', async (req, res) => {
    const { trip_id, activity_id } = req.params;
    const coords = dayMap.parseCoords(req.body || {});
    const location = typeof req.body?.location === 'string' ? req.body.location.trim() : '';
    if (!/^\d+$/.test(activity_id) || !coords || !location) {
        return res.status(400).json({ error: 'Missing coordinates or location.' });
    }
    try {
        const [result] = await db.query(
            `UPDATE itinerary SET lat = ?, lng = ?, place_id = ?
             WHERE trip_id = ? AND activity_id = ? AND lat IS NULL AND TRIM(location) = ?`,
            [coords.lat, coords.lng, coords.place_id, trip_id, activity_id, location]
        );
        res.json({ saved: result.affectedRows > 0 });
    } catch (err) {
        console.error("❌ Failed to save activity coordinates:", err);
        res.status(500).json({ error: 'Failed to save coordinates.' });
    }
});

// 🗑️ Delete Activity (Form-based POST)
router.post('/:trip_id/itinerary/delete/:activity_id', async (req, res) => {
    const { trip_id, activity_id } = req.params;

    try {
        const deleted = await deleteActivities(req, trip_id, [activity_id]);
        res.redirect(`/trips/${trip_id}/itinerary?${itineraryDayQuery(req.body)}&deleted=${deleted}`);
    } catch (err) {
        console.error("❌ Failed to delete activity:", err);
        res.status(500).send("❌ Failed to delete activity.");
    }
});

// Delete the checked activities (one, several or the whole day) from the
// itinerary's selection bar.
router.post('/:trip_id/itinerary/delete-selected', async (req, res) => {
    const { trip_id } = req.params;
    const back = itineraryDayQuery({ day: req.body.return_day, date: req.body.return_date });
    const ids = itineraryMove.parseActivityIds(req.body.activity_ids);
    if (ids.length === 0) return res.redirect(`/trips/${trip_id}/itinerary?${back}`);

    try {
        const deleted = await deleteActivities(req, trip_id, ids);
        res.redirect(`/trips/${trip_id}/itinerary?${back}&deleted=${deleted}`);
    } catch (err) {
        console.error("❌ Failed to delete activities:", err);
        res.status(500).send("❌ Failed to delete activities.");
    }
});

// Undo on the "Deleted" note: puts the last deleted activities back as they were.
router.post('/:trip_id/itinerary/undo-delete', async (req, res) => {
    const { trip_id } = req.params;
    const back = itineraryDayQuery({ day: req.body.return_day, date: req.body.return_date });
    const saved = req.session.deletedActivities;

    try {
        if (saved && saved.tripId === Number(trip_id)) {
            // IGNORE: a second click finds them already back.
            for (const row of saved.rows) await db.query("INSERT IGNORE INTO itinerary SET ?", [row]);
            delete req.session.deletedActivities;
        }
        res.redirect(`/trips/${trip_id}/itinerary?${back}`);
    } catch (err) {
        console.error("❌ Failed to restore activities:", err);
        res.status(500).send("❌ Failed to restore the deleted activities.");
    }
});

// Move the checked activities (one, several or the whole day) to another day.
// Times and everything else stay as they are. Goes back to the day they were
// moved from, with a note linking to where they went.
router.post('/:trip_id/itinerary/move', async (req, res) => {
    const { trip_id } = req.params;
    const back = itineraryDayQuery({ day: req.body.return_day, date: req.body.return_date });
    const ids = itineraryMove.parseActivityIds(req.body.activity_ids);
    if (ids.length === 0) return res.redirect(`/trips/${trip_id}/itinerary?${back}`);

    try {
        const trip = await loadTripRow(trip_id);
        const [[{ maxDay }]] = await db.query(
            "SELECT MAX(day_number) AS maxDay FROM itinerary WHERE trip_id = ?", [trip_id]
        );
        const target = itineraryMove.parseMoveTarget(trip, req.body, maxDay);
        if (target.error) return res.status(400).send(target.error);

        // Only this trip's rows: ids from another trip match nothing.
        const [result] = await db.query(
            `UPDATE itinerary SET activity_date = ?, day_number = ? WHERE trip_id = ? AND activity_id IN (?)`,
            [target.date || null, target.day || null, trip_id, ids]
        );
        const where = target.day ? `moved_day=${target.day}` : `moved_date=${target.date}`;
        res.redirect(`/trips/${trip_id}/itinerary?${back}&moved=${result.affectedRows}&${where}`);
    } catch (err) {
        console.error("❌ Failed to move activities:", err);
        res.status(500).send("❌ Failed to move activities.");
    }
});

// Whether a day shows leaving the lodging and returning to it. With `all`,
// every day of the trip does the same.
router.post('/:trip_id/itinerary/lodging-trips', async (req, res) => {
    const { trip_id } = req.params;
    const shown = req.body.show === '1' ? 1 : 0;
    if (!isYmd(req.body.date)) return res.status(400).send("Missing the day to change.");
    try {
        if (req.body.all) {
            await inTransaction(db, async (conn) => {
                await conn.query("UPDATE trips SET lodging_trips = ? WHERE trip_id = ?", [shown, trip_id]);
                await conn.query("DELETE FROM trip_lodging_days WHERE trip_id = ?", [trip_id]);
            });
        } else {
            await db.query(
                "INSERT INTO trip_lodging_days (trip_id, day, shown) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE shown = VALUES(shown)",
                [trip_id, req.body.date, shown]
            );
        }
        res.redirect(`/trips/${trip_id}/itinerary?${itineraryDayQuery(req.body)}`);
    } catch (err) {
        console.error("❌ Failed to save the lodging setting:", err);
        res.status(500).send("❌ Failed to save the lodging setting.");
    }
});

//estimate drive time route

router.post('/:trip_id/estimate-drive-time', mapsLimiter, async (req, res) => {
    const { start, end } = req.body;
    // Only modes the widget offers; anything else falls back to driving.
    const mode = req.body.mode === 'walking' ? 'walking' : 'driving';
    if (!start || !end) {
        return res.status(400).json({ error: 'Missing start or end location.' });
    }

    try {
        const found = await travelTimes.estimate(start, end, mode);
        if (found.text) return res.json({ duration: found.text });
        console.error('❌ No travel time from Google:', found.error);
        return res.status(400).json({ error: found.error });
    } catch (error) {
        console.error('❌ Error fetching drive time:', error.message);
        return res.status(500).json({ error: 'Failed to calculate driving time.' });
    }
});

// Travel times for "Reorder and plan" (public/js/dayPlan.js): minutes for each
// pair asked for, between the trip's activities and the day's starting
// point. Places come from the saved activities, not the request. Editors only
// (viewers are stopped by the router.param guard), like saving the plan.
router.post('/:trip_id/itinerary/travel-times', mapsLimiter, async (req, res) => {
    const { trip_id } = req.params;
    const asked = dayPlan.parsePairs(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });

    try {
        const [rows] = asked.ids.length
            ? await db.query(
                "SELECT activity_id, location, lat, lng, place_id FROM itinerary WHERE trip_id = ? AND activity_id IN (?)",
                [trip_id, asked.ids])
            : [[]];
        const places = { start: asked.start };
        rows.forEach((row) => { places[row.activity_id] = travelTimes.placeOf(row); });
        const times = await travelTimes.lookUp(asked.pairs, places, asked.mode, { user: req.session.user.id });
        res.json({ times });
    } catch (err) {
        console.error("❌ Failed to look up travel times:", err.message);
        res.status(500).json({ error: 'Failed to look up travel times.' });
    }
});

// Save "Reorder and plan": start times, changed durations and locks for every
// activity of one day, all or nothing. Refused when the day no longer is what
// the plan was made from (edited in another tab, or by someone else).
router.post('/:trip_id/itinerary/plan', async (req, res) => {
    const { trip_id } = req.params;
    const plan = dayPlan.parsePlan(req.body);
    if (plan.error) return res.status(400).json({ error: plan.error });

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        const [rows] = await connection.query(
            `SELECT * FROM itinerary WHERE trip_id = ? AND ${plan.day ? 'day_number' : 'activity_date'} = ? FOR UPDATE`,
            [trip_id, plan.day || plan.date]
        );
        if (dayPlan.dayVersion(rows) !== plan.version || !dayPlan.sameActivities(rows, plan.items)) {
            await connection.rollback();
            return res.status(409).json({ error: 'This day was changed since you opened the plan. Reload the page and plan it again.' });
        }
        for (const item of plan.items) {
            await connection.query(
                `UPDATE itinerary SET start_time = ?, duration = COALESCE(?, duration), time_locked = ?
                 WHERE trip_id = ? AND activity_id = ?`,
                [item.start, item.duration, item.locked ? 1 : 0, trip_id, item.id]
            );
        }
        await connection.commit();
        res.json({ saved: plan.items.length });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error("❌ Failed to save the day's plan:", err);
        res.status(500).json({ error: "Couldn't save the plan. Nothing was changed." });
    } finally {
        if (connection) connection.release();
    }
});

// Route: Calendar View Itinerary
router.get('/:trip_id/calendar_itinerary', async (req, res) => {
    const { trip_id } = req.params;

    const tripSql = "SELECT * FROM trips WHERE trip_id = ?";
    const activitiesSql = "SELECT *, DATE_FORMAT(activity_date, '%Y-%m-%d') AS formatted_activity_date FROM itinerary WHERE trip_id = ? ORDER BY activity_date ASC, day_number ASC, start_time IS NULL, start_time ASC";

    try {
        const [tripResult] = await db.query(tripSql, [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }
        const trip = tripResult[0];

        // Format trip dates
        const options = { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        const [activitiesResult] = await db.query(activitiesSql, [trip_id]);

        const maxDay = Math.max(0, ...activitiesResult.map(a => a.day_number || 0));
        const days = itineraryView.tripDays(trip, await activityCounts(trip_id), {
            unscheduled: trip.unscheduled,
            totalDays: schedule.unscheduledDayCount(trip.trip_length, maxDay)
        });

        // Each day's activities, town and stay. An unscheduled trip's plan is
        // on stand-in dates (see loadTripPlan), and its bookings have no day.
        const plan = await destinations.loadTripPlan(db, trip);
        const [bookings] = trip.unscheduled ? [[]] : await db.query("SELECT * FROM bookings WHERE trip_id = ?", [trip_id]);
        const stays = bookings.filter(isLodging);
        days.forEach(day => {
            day.activities = activitiesResult.filter(a => (day.ymd ? a.formatted_activity_date === day.ymd : a.day_number === day.day));
            day.place = destinations.destinationForDay(plan, day.ymd || schedule.virtualDate(day.day));
            const stay = day.ymd && stays.find(b => ymdOf(b.start_date) <= day.ymd && day.ymd < ymdOf(b.end_date));
            day.stay = stay ? stay.vendor_name : null;
        });

        res.render('pages/calendar_itinerary', {
            user: req.session.user || { username: "Guest" },
            view: itineraryView,
            trip,
            days
        });
    } catch (err) {
        console.error("❌ Failed to load calendar itinerary:", err);
        res.status(500).send("Failed to fetch activities.");
    }
});

// Upload booking PDF
router.post('/:trip_id/bookings/upload', upload.single('bookingFile'), async (req, res) => {
    const { trip_id } = req.params;
    const { key: filename, originalname } = req.file;

    const sql = "INSERT INTO bookings (trip_id, file_name, original_name) VALUES (?, ?, ?)";
    try {
        await db.query(sql, [trip_id, filename, originalname]);
        console.log("✅ Booking file uploaded.");
        res.redirect(`/trips/${trip_id}/bookings`);
    } catch (err) {
        console.error("❌ DB Insert Error:", err);
        res.status(500).send("❌ Failed to upload booking file.");
    }
});

// Saved bookings that look like this one, without what they cost for someone
// who can't see the trip's expenses.
function bookingDuplicates(res, booking, saved) {
    return res.locals.hideExpenses ? findBookingDuplicates(withoutCosts(booking), saved.map(withoutCosts)) : findBookingDuplicates(booking, saved);
}

// ✍️ Route to Add a Booking (With File Upload Support)
router.post('/:trip_id/bookings/add', upload.single('bookingFile'), async (req, res) => {
    const { trip_id } = req.params;

    try {
        const decision = duplicateDecision(req.body);
        if (!decision) {
            const [saved] = await db.query("SELECT * FROM bookings WHERE trip_id = ?", [trip_id]);
            const [match] = bookingDuplicates(res, req.body, saved);
            if (match) {
                return renderDuplicatePrompt(req, res, {
                    trip: await loadTripRow(trip_id), noun: 'booking',
                    match: { ...match, id: match.booking.booking_id }, cancelHref: `/trips/${trip_id}/bookings`
                });
            }
        }
        // Updating keeps the saved value for anything left blank (see bookingSave.js).
        const file = takeUpload(req);
        const { replacedFile } = await insertBookingFromFields(trip_id, {
            ...req.body,
            end_date: req.body.end_date || '',
            extracted_data: null,
            replace_booking_id: decision && decision.type === 'update' ? decision.id : null
        }, { via: 'manual', userId: req.session.user?.id, file, hideExpenses: res.locals.hideExpenses });
        res.redirect(`/trips/${trip_id}/bookings`);
        await removeUnusedFiles({ db, s3 }, [replacedFile]);
    } catch (err) {
        console.error("❌ Error adding booking:", err);
        res.status(500).send("Error adding booking.");
    }
});

// Upload a booking PDF and let Claude extract the fields, for the user to
// review and edit before anything is saved.
router.post('/:trip_id/bookings/extract', aiLimiter, uploadMemory.single('bookingFile'), async (req, res) => {
    const { trip_id } = req.params;

    if (!req.file) {
        return res.status(400).send("No file uploaded.");
    }

    try {
        const [tripResult] = await db.query("SELECT * FROM trips WHERE trip_id = ?", [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }
        const trip = tripResult[0];

        // The trip's dates help read a date with no year; one still a year
        // off the trip is moved into it (see controllers/bookingDates.js).
        const extracted = fitExtractionToTrip(await extractBookingFromPdf(req.file.buffer, trip), trip);

        const key = Date.now() + '-' + req.file.originalname;
        await s3.send(new PutObjectCommand({
            Bucket: process.env.R2_BUCKET,
            Key: key,
            Body: req.file.buffer,
            ContentType: 'application/pdf'
        }));

        const [savedBookings] = await db.query("SELECT * FROM bookings WHERE trip_id = ?", [trip_id]);
        const duplicates = bookingDuplicates(res, extracted.booking || {}, savedBookings);

        const ymd = (value) => { const day = toDay(value); return day === null ? null : dayToYmd(day); };
        res.render('pages/booking_review', {
            trip,
            tripStartDate: ymd(trip.start_date),
            tripEndDate: ymd(trip.end_date),
            view: itineraryView,
            duplicates,
            booking: extracted.booking || {},
            yearAdjusted: extracted.yearAdjusted || 0,
            extractedData: JSON.stringify(extracted),
            uploadToken: holdUpload(req, { key, originalname: req.file.originalname }),
            originalName: req.file.originalname,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Failed to extract booking:", err);
        res.status(500).send("❌ Failed to read that document. Try again, or add the booking manually.");
    }
});

// Save a booking that was already extracted and reviewed - the file is
// already in R2 from the /extract step, so no re-upload here.
router.post('/:trip_id/bookings/add-extracted', async (req, res) => {
    const { trip_id } = req.params;

    try {
        const file = takeUpload(req);
        const { bookingId, hasExtras, replaced, replacedFile } = await insertBookingFromFields(trip_id, req.body, {
            via: 'pdf', name: file && file.name, userId: req.session.user?.id, file, hideExpenses: res.locals.hideExpenses
        });

        if (hasExtras) {
            res.redirect(`/trips/${trip_id}/bookings/${bookingId}/review-extras${replaced ? '?replaced=1' : ''}`);
        } else {
            res.redirect(`/trips/${trip_id}/bookings`);
        }
        await removeUnusedFiles({ db, s3 }, [replacedFile]);
    } catch (err) {
        console.error("❌ Error adding extracted booking:", err);
        res.status(500).send("Error adding booking.");
    }
});

// Show the itinerary/expense items pulled from the same document as a
// just-saved booking, so the user can pick which ones to add.
router.get('/:trip_id/bookings/:booking_id/review-extras', async (req, res) => {
    const { trip_id, booking_id } = req.params;

    try {
        const [tripResult] = await db.query("SELECT * FROM trips WHERE trip_id = ?", [trip_id]);
        if (tripResult.length === 0) {
            return res.status(404).send("Trip not found.");
        }
        const [bookingResult] = await db.query("SELECT * FROM bookings WHERE booking_id = ? AND trip_id = ?", [booking_id, trip_id]);
        if (bookingResult.length === 0) {
            return res.status(404).send("Booking not found.");
        }

        const trip = tripResult[0];
        const extracted = bookingResult[0].extracted_data || {};
        const itinerarySegments = extracted.itinerary_segments || [];
        const expenseItems = res.locals.hideExpenses ? [] : extracted.expense_items || [];

        if (itinerarySegments.length === 0 && expenseItems.length === 0) {
            return res.redirect(`/trips/${trip_id}/bookings`);
        }

        const { itineraryMatches, expenseMatches } = await matchExtrasToTrip(trip_id, itinerarySegments, expenseItems);

        // Point out dates outside the trip, which the itinerary wouldn't show.
        const ymd = (value) => { const day = toDay(value); return day === null ? null : dayToYmd(day); };
        const startDate = ymd(trip.start_date);
        const endDate = ymd(trip.end_date);
        const itinerary = itinerarySegments.map(seg => ({
            ...seg,
            outsideTrip: Boolean(startDate && endDate && isYmd(seg.activity_date) && (seg.activity_date < startDate || seg.activity_date > endDate))
        }));

        res.render('pages/booking_extras_review', {
            trip,
            tripStartDate: startDate,
            tripEndDate: endDate,
            bookingId: booking_id,
            bookingName: bookingResult[0].vendor_name,
            replaced: req.query.replaced === '1',
            view: itineraryView,
            found: { activities: itinerary.length, expenses: expenseItems.length },
            sections: itineraryView.importSections({ itinerary, itineraryMatches, expenses: expenseItems, expenseMatches }),
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Failed to load extras review:", err);
        res.status(500).send("❌ Failed to load extracted itinerary/expense items.");
    }
});

// The day map looked up where a booking is: keep it, so the next visit doesn't
// look it up again. Refused when the booking's address is no longer the text
// that was looked up. Editors only (viewers are stopped by the router.param guard).
router.post('/:trip_id/bookings/:booking_id/coords', async (req, res) => {
    const { trip_id, booking_id } = req.params;
    const coords = dayMap.parseCoords(req.body || {});
    if (!/^\d+$/.test(booking_id) || !coords) {
        return res.status(400).json({ error: 'Missing coordinates.' });
    }
    try {
        const [[booking]] = await db.query("SELECT * FROM bookings WHERE trip_id = ? AND booking_id = ?", [trip_id, booking_id]);
        const place = dayMap.bookingPlace(booking);
        if (!place || place !== req.body.location) return res.json({ saved: false });
        await db.query(
            "UPDATE bookings SET lat = ?, lng = ?, place_id = ?, located_for = ? WHERE trip_id = ? AND booking_id = ?",
            [coords.lat, coords.lng, coords.place_id, place, trip_id, booking_id]
        );
        res.json({ saved: true });
    } catch (err) {
        console.error("❌ Failed to save booking coordinates:", err);
        res.status(500).json({ error: 'Failed to save coordinates.' });
    }
});

// The reviewed items to save: no expenses from someone who can't see them.
function visibleExtras(req, res) {
    return res.locals.hideExpenses ? { ...req.body, expenses: {} } : req.body;
}

// Save whichever itinerary/expense items the user checked off.
router.post('/:trip_id/bookings/:booking_id/import-extras', async (req, res) => {
    const { trip_id, booking_id } = req.params;

    try {
        const [[booking]] = await db.query("SELECT booking_id FROM bookings WHERE booking_id = ? AND trip_id = ?", [booking_id, trip_id]);
        if (!booking) return res.status(404).send("Booking not found.");
        await insertSelectedExtras(trip_id, visibleExtras(req, res), req.session.user?.id, { via: 'booking', bookingId: booking.booking_id });
        res.redirect(`/trips/${trip_id}/bookings`);
    } catch (err) {
        console.error("❌ Failed to import extracted items:", err);
        res.status(500).send("❌ Failed to save the selected items.");
    }
});

// Paste a free-form itinerary (e.g. a day-by-day plan drafted in a separate
// chat) and let Claude pull out individual dated activities for review
// before anything is saved.
router.get('/:trip_id/itinerary/import', (req, res) => renderPlanImport(req, res));

// The paste page. After a problem it comes back with what was pasted.
async function renderPlanImport(req, res, error = null, status = 200) {
    try {
        const trip = await loadTripRow(req.params.trip_id);
        const ymd = (value) => { const day = toDay(value); return day === null ? null : dayToYmd(day); };
        res.status(status).render('pages/itinerary_import', {
            trip, error,
            planText: (req.body && req.body.planText) || '',
            // For a pasted calendar's headings ("Sun 25"), which leave out the month and year.
            tripStart: ymd(trip.start_date),
            tripEnd: ymd(trip.end_date)
        });
    } catch (err) {
        console.error("❌ Failed to load itinerary import page:", err);
        res.status(500).send("❌ Failed to load page.");
    }
}

router.post('/:trip_id/itinerary/import', aiLimiter, async (req, res) => {
    const { trip_id } = req.params;
    const planText = String(req.body.planText || '').trim();
    if (!planText) return renderPlanImport(req, res, 'Paste a plan first.', 400);

    try {
        const trip = await loadTripRow(trip_id);
        const ymd = (value) => { const day = toDay(value); return day === null ? null : dayToYmd(day); };
        const startDate = ymd(trip.start_date);
        const endDate = ymd(trip.end_date);

        const extracted = await extractItineraryFromPlanText(planText, {
            tripName: trip.trip_name,
            startDate,
            endDate,
            home: trip.start_location
        });

        if (res.locals.hideExpenses) extracted.expense_items = [];
        if (extracted.itinerary_segments.length === 0 && extracted.expense_items.length === 0 && extracted.stops.length === 0) {
            return renderPlanImport(req, res, 'No stops, activities or costs were found in that text. Check that the whole plan was pasted.', 422);
        }

        // Flag dates outside the trip so the review page can point them out.
        const outsideTrip = (date) => Boolean(startDate && endDate && isYmd(date) && (date < startDate || date > endDate));
        extracted.itinerary_segments.forEach(seg => { seg.outsideTrip = outsideTrip(seg.activity_date); });

        // A stop the trip already has (same town, same arrival) starts unticked.
        // A stop the trip already covers (same town, overlapping dates) is
        // offered as "combine with the saved one" instead of a second stop.
        const stopMatches = matchStops(extracted.stops, await loadStops(trip_id));
        stopMatches.forEach(match => { if (match) match.updateLabel = `Combine into one stop (${stopSpan(match.combined)})`; });

        const { itineraryMatches, expenseMatches } = await matchExtrasToTrip(trip_id, extracted.itinerary_segments, extracted.expense_items);

        res.render('pages/itinerary_import_review', {
            trip,
            tripStartDate: startDate,
            tripEndDate: endDate,
            view: itineraryView,
            found: { stops: extracted.stops.length, activities: extracted.itinerary_segments.length, expenses: extracted.expense_items.length },
            sections: itineraryView.importSections({
                stops: extracted.stops, stopMatches,
                itinerary: extracted.itinerary_segments, itineraryMatches,
                expenses: extracted.expense_items, expenseMatches
            }),
            apiKey: process.env.GOOGLE_API_KEY // Places suggestions on the location fields
        });
    } catch (err) {
        console.error("❌ Failed to extract itinerary plan:", err);
        renderPlanImport(req, res, 'That plan couldn\'t be read. Your text is still here, so try again in a moment.', 500);
    }
});

router.post('/:trip_id/itinerary/import/confirm', async (req, res) => {
    const { trip_id } = req.params;

    try {
        await insertSelectedStops(trip_id, req.body);
        await insertSelectedExtras(trip_id, visibleExtras(req, res), req.session.user?.id, { via: 'plan' });
        // An unscheduled trip has no dates to put these on: the plan's first
        // date becomes Day 1 and the rest follow from it.
        if (schedule.isUnscheduled(await loadTripRow(trip_id))) {
            const [[{ firstDate }]] = await db.query(
                `SELECT LEAST(
                    COALESCE((SELECT MIN(activity_date) FROM itinerary WHERE trip_id = ?), '9999-12-31'),
                    COALESCE((SELECT MIN(arrive_date) FROM trip_stops WHERE trip_id = ?), '9999-12-31')
                 ) AS firstDate`,
                [trip_id, trip_id]
            );
            if (firstDate && String(firstDate) !== '9999-12-31') await datesToDayNumbers(trip_id, firstDate);
        }
        res.redirect(`/trips/${trip_id}/itinerary`);
    } catch (err) {
        console.error("❌ Failed to import itinerary:", err);
        res.status(500).send("❌ Failed to save the selected items.");
    }
});

// Retrieve bookings for a trip
router.get('/:trip_id/bookings', async (req, res) => {
    const { trip_id } = req.params;
    const edit = parseInt(req.query.edit) || null;

    const tripQuery = "SELECT * FROM trips WHERE trip_id = ?";

    try {
        const [tripResults] = await db.query(tripQuery, [trip_id]);
        if (tripResults.length === 0) {
            return res.status(404).send("Trip not found.");
        }

        const trip = tripResults[0];

        // Format trip dates
        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        // Who added each, for trips more than one person adds to.
        const [bookings] = await db.query(
            `SELECT b.*, IF(u.user_id = ?, NULL, u.username) AS added_by_username
             FROM bookings b LEFT JOIN users u ON u.user_id = b.added_by WHERE b.trip_id = ?`,
            [req.session.user?.id || 0, trip_id]
        );

        // "I've booked it" links from trip gaps prefill the Add Booking form.
        const q = req.query;
        const prefill = {
            type: ['Transportation', 'Lodging', 'Activity', 'Food'].includes(q.type) ? q.type : '',
            start: /^\d{4}-\d{2}-\d{2}$/.test(q.start || '') ? q.start : '',
            end: /^\d{4}-\d{2}-\d{2}$/.test(q.end || '') ? q.end : '',
            location: typeof q.location === 'string' ? q.location : '',
            from: typeof q.from === 'string' ? q.from : '',
            to: typeof q.to === 'string' ? q.to : ''
        };

        res.render('pages/bookings', { trip, rows: bookingRows(bookings, trip, { showPeople: res.locals.tripRole !== 'viewer', hideExpenses: res.locals.hideExpenses }), apiKey: process.env.GOOGLE_API_KEY, edit, prefill });
    } catch (err) {
        console.error("❌ Failed to retrieve bookings:", err);
        res.status(500).send("Failed to retrieve bookings.");
    }
});

// Update booking entry
router.post('/:trip_id/bookings/update/:booking_id', async (req, res) => {
    const { trip_id, booking_id } = req.params;
    let { accommodation_type, vendor_name, start_date, end_date } = req.body;

    if (!end_date || end_date.trim() === '') {
        end_date = null;
    }
    // The edit form sends these too; blank clears them (it's an edit
    // of what's on screen, not a merge like a re-imported document).
    const text = (value) => String(value || '').trim() || null;

    const updateSql = `
        UPDATE bookings
        SET accommodation_type = ?, vendor_name = ?, start_date = ?, end_date = ?,
            location = ?, start_location = ?, end_location = ?, confirmation_number = ?, booking_link = ?,
            start_time = ?, end_time = ?, travel_number = ?, phone = ?, notes = ?
        WHERE booking_id = ? AND trip_id = ?
    `;

    const details = detailValues(req.body);

    try {
        // They weren't shown what it cost, so saving mustn't lose it.
        if (res.locals.hideExpenses) {
            const [[saved]] = await db.query("SELECT notes FROM bookings WHERE booking_id = ? AND trip_id = ?", [booking_id, trip_id]);
            details.notes = keepCosts(details.notes, saved && saved.notes);
        }
        await db.query(updateSql, [accommodation_type, vendor_name, start_date, end_date,
            text(req.body.location), text(req.body.start_location), text(req.body.end_location),
            cleanConfirmation(req.body.confirmation_number), text(req.body.booking_link),
            details.start_time, details.end_time, details.travel_number, details.phone, details.notes,
            booking_id, trip_id]);
        res.redirect(`/trips/${trip_id}/bookings`);
    } catch (err) {
        console.error("❌ Failed to update booking:", err);
        res.status(500).send("Failed to update booking.");
    }
});

// Download Booking
router.get('/:trip_id/bookings/download/:booking_id', async (req, res) => {
    const { trip_id, booking_id } = req.params;
    const sql = "SELECT * FROM bookings WHERE booking_id = ? AND trip_id = ?";

    try {
        const [results] = await db.query(sql, [booking_id, trip_id]);
        if (results.length === 0) return res.status(404).send("File not found.");

        const command = new GetObjectCommand({
            Bucket: process.env.R2_BUCKET,
            Key: results[0].file_name,
            ResponseContentDisposition: `attachment; filename="${results[0].original_name}"`
        });
        const url = await getSignedUrl(s3, command, { expiresIn: 300 });
        res.redirect(url);
    } catch (err) {
        console.error("❌ Failed to download booking:", err);
        res.status(404).send("File not found.");
    }
});

// Delete Booking
router.post('/:trip_id/bookings/delete/:booking_id', async (req, res) => {
    const { trip_id, booking_id } = req.params;
    const sql = "DELETE FROM bookings WHERE booking_id = ? AND trip_id = ?";
    try {
        const [[booking]] = await db.query("SELECT file_name FROM bookings WHERE booking_id = ? AND trip_id = ?", [booking_id, trip_id]);
        await db.query(sql, [booking_id, trip_id]);
        console.log(`🗑 Booking ${booking_id} deleted.`);
        res.redirect(`/trips/${trip_id}/bookings`);
        if (booking) await removeUnusedFiles({ db, s3 }, [booking.file_name]);
    } catch (err) {
        console.error("❌ Failed to delete file:", err);
        res.status(500).send("Failed to delete file.");
    }
});



//Route to upcomming trips
router.get('/upcoming', async (req, res) => {
    if (!req.session.user?.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0];

    console.log("🔎 Debug - userId:", userId);
    console.log("🔎 Debug - today:", today);

    const sql = `
        SELECT t.*, s.role,
            (SELECT u.username FROM trip_users o JOIN users u ON u.user_id = o.user_id
              WHERE o.trip_id = t.trip_id AND o.role = 'owner' LIMIT 1) AS owner_name
        FROM trips t
        JOIN trip_users s ON s.trip_id = t.trip_id
        WHERE s.user_id = ? AND s.archived_at IS NULL AND t.start_date >= ?
        ORDER BY t.start_date ASC
    `;
    try {
        const [results] = await db.query(sql, [userId, today]);
        console.log("🔎 Debug - Query Results:", results);

        if (results.length === 0) {
            console.warn("⚠️ No upcoming trips found for user:", userId);
        }

        results.forEach(trip => {
            schedule.describeTripDates(trip, (d) => new Date(d).toDateString());
        });

        res.render('pages/upcoming_trips', {
            trips: results,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Error fetching trips:", err);
        res.status(500).send("Failed to retrieve upcoming trips.");
    }
});

//route to past trips
router.get('/past', async (req, res) => {
    if (!req.session.user?.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0];

    console.log("🔎 Debug - userId:", userId);
    console.log("🔎 Debug - today:", today);

    const sql = `
        SELECT t.*, s.role,
            (SELECT u.username FROM trip_users o JOIN users u ON u.user_id = o.user_id
              WHERE o.trip_id = t.trip_id AND o.role = 'owner' LIMIT 1) AS owner_name
        FROM trips t
        JOIN trip_users s ON s.trip_id = t.trip_id
        WHERE s.user_id = ? AND s.archived_at IS NULL AND t.end_date < ?
        ORDER BY t.start_date ASC
    `;
    try {
        const [results] = await db.query(sql, [userId, today]);
        console.log("🔎 Debug - Query Results:", results);

        if (results.length === 0) {
            console.warn("⚠️ No past trips found for user:", userId);
        }

        results.forEach(trip => {
            schedule.describeTripDates(trip, (d) => new Date(d).toDateString());
        });

        res.render('pages/past_trips', {
            trips: results,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Error fetching trips:", err);
        res.status(500).send("Failed to retrieve past trips.");
    }
});

//route to unscheduled trips
router.get('/unscheduled', async (req, res) => {
    if (!req.session.user?.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0];

    console.log("🔎 Debug - userId:", userId);
    console.log("🔎 Debug - today:", today);

    const sql = `
        SELECT t.*, s.role,
            (SELECT u.username FROM trip_users o JOIN users u ON u.user_id = o.user_id
              WHERE o.trip_id = t.trip_id AND o.role = 'owner' LIMIT 1) AS owner_name
        FROM trips t
        JOIN trip_users s ON s.trip_id = t.trip_id
        WHERE s.user_id = ? AND s.archived_at IS NULL AND (t.start_date IS NULL OR t.end_date IS NULL)
        ORDER BY t.trip_name ASC
    `;
    try {
        const [results] = await db.query(sql, [userId, today]);
        console.log("🔎 Debug - Query Results:", results);

        if (results.length === 0) {
            console.warn("⚠️ No unscheduled trips found for user:", userId);
        }

        results.forEach(trip => {
            schedule.describeTripDates(trip, (d) => new Date(d).toDateString());
        });

        res.render('pages/unscheduled_trips', {
            trips: results,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Error fetching trips:", err);
        res.status(500).send("Failed to retrieve unscheduled trips.");
    }
});

//route to shared trips
router.get('/shared', async (req, res) => {
    if (!req.session.user?.id) {
        return res.redirect('/auth/login');
    }
    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0];

    console.log("🔎 Debug - userId:", userId);
    console.log("🔎 Debug - today:", today);

    const sql = `
        SELECT t.*, s.role,
            (SELECT u.username FROM trip_users o JOIN users u ON u.user_id = o.user_id
              WHERE o.trip_id = t.trip_id AND o.role = 'owner' LIMIT 1) AS owner_name
        FROM trips t
        JOIN trip_users s ON s.trip_id = t.trip_id
        WHERE s.user_id = ? AND s.archived_at IS NULL AND s.role != 'owner' AND (t.end_date IS NULL OR t.end_date >= ?)
        ORDER BY t.start_date IS NULL, t.start_date ASC, t.trip_name ASC
    `;
    try {
        const [results] = await db.query(sql, [userId, today]);
        console.log("🔎 Debug - Query Results:", results);

        if (results.length === 0) {
            console.warn("⚠️ No shared trips found for user:", userId);
        }

        results.forEach(trip => {
            schedule.describeTripDates(trip, (d) => new Date(d).toDateString());
        });

        res.render('pages/shared_trips', {
            trips: results,
            apiKey: process.env.GOOGLE_API_KEY
        });
    } catch (err) {
        console.error("❌ Error fetching trips:", err);
        res.status(500).send("Failed to retrieve shared trips.");
    }
});

// Trips this person has archived, most recent first
router.get('/archived', async (req, res) => {
    if (!req.session.user?.id) {
        return res.redirect('/auth/login');
    }

    const sql = `
        SELECT t.*, s.role,
            (SELECT COUNT(*) FROM trip_users m WHERE m.trip_id = t.trip_id) AS member_count,
            (SELECT u.username FROM trip_users o JOIN users u ON u.user_id = o.user_id
              WHERE o.trip_id = t.trip_id AND o.role = 'owner' LIMIT 1) AS owner_name
        FROM trips t
        JOIN trip_users s ON s.trip_id = t.trip_id
        WHERE s.user_id = ? AND s.archived_at IS NOT NULL
        ORDER BY s.archived_at DESC, t.trip_id DESC
    `;
    try {
        const [trips] = await db.query(sql, [req.session.user.id]);
        trips.forEach(trip => {
            schedule.describeTripDates(trip, (d) => new Date(d).toDateString());
        });
        res.render('pages/archived_trips', { trips, apiKey: process.env.GOOGLE_API_KEY });
    } catch (err) {
        console.error("❌ Error fetching trips:", err);
        res.status(500).send("Failed to retrieve archived trips.");
    }
});

// Route to show the trip dashboard
// This route will display the trip details and map
// The whole trip on one page, to print or save as a PDF
router.get('/:trip_id/print', async (req, res) => {
    const canSeeCosts = !res.locals.hideExpenses;
    try {
        const page = await loadTripPrint(db, req.params.trip_id, req.session.user.id, {
            costs: canSeeCosts && req.query.costs === '1',
            packing: req.query.packing === '1'
        });
        if (!page) return res.status(404).send("Trip not found.");
        res.render('pages/trip_print', { ...page, canSeeCosts });
    } catch (err) {
        console.error("❌ Failed to load the printable trip:", err);
        res.status(500).send("Failed to load the trip.");
    }
});

router.get('/:trip_id', async (req, res) => {
    const tripId = req.params.trip_id;

    const tripSql = "SELECT * FROM trips WHERE trip_id = ?";
    const sharedUsersSql = `
        SELECT DISTINCT users.user_id, users.username, users.email, trip_users.role, trip_users.hide_expenses
        FROM trip_users
        JOIN users ON trip_users.user_id = users.user_id
        WHERE trip_users.trip_id = ?
        ORDER BY trip_users.role <> 'owner', users.username
    `;

    try {
        const [tripResults] = await db.query(tripSql, [tripId]);
        if (tripResults.length === 0) {
            return res.status(404).send("Trip not found.");
        }

        let trip = tripResults[0];

        // Format dates
        const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
        schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

        const [sharedUsers] = await db.query(sharedUsersSql, [tripId]);
        // Who has been invited is only the owner's business.
        const pendingInvites = res.locals.tripRole === 'owner' ? await invites.listInvites(db, tripId) : [];
        // Shown once, right after inviting someone.
        let inviteNote = null;
        if (req.session.inviteNote && req.session.inviteNote.tripId === trip.trip_id) {
            inviteNote = req.session.inviteNote;
            delete req.session.inviteNote;
        }
        const plan = await destinations.loadTripPlan(db, trip);
        const gaps = await loadTripGaps(db, trip, plan);

        // A line on how far along each part is.
        const counts = await activityCounts(tripId);
        const days = itineraryView.tripDays(trip, counts, {
            unscheduled: trip.unscheduled,
            totalDays: schedule.unscheduledDayCount(trip.trip_length, Math.max(0, ...counts.map(c => c.day_number || 0)))
        });
        const [bookings] = await db.query("SELECT * FROM bookings WHERE trip_id = ?", [tripId]);
        const [expenses] = res.locals.hideExpenses ? [[]] : await db.query("SELECT amount, currency FROM expenses WHERE trip_id = ? ORDER BY expense_id", [tripId]);
        const lines = {
            itinerary: tripSummary.itineraryLine(days, { openEnded: trip.unscheduled && !trip.trip_length }),
            bookings: tripSummary.bookingsLine(bookings, trip, ymdOf(new Date())),
            expenses: tripSummary.expensesLine(expenses),
            packing: tripSummary.packingLine(await loadVisiblePackingItems(tripId, req.session.user.id))
        };

        res.render('pages/trip_dashboard', {
            trip,
            lines,
            route: tripSummary.tripRoute(plan.orderedStops.map((stop) => stop.place), destinations.tripDestinations(plan)),
            shareProblem: { email: 'Enter a valid email address, like name@example.com.', already: 'That person is already on this trip.' }[req.query.share] || null,
            // Where the trip goes (never home), for the insurance link.
            tripDestination: destinations.mainDestination(plan),
            tripGaps: [...gaps.transport, ...gaps.lodging].sort((a, b) => a.startDay - b.startDay),
            sharedUsers,
            pendingInvites,
            inviteNote,
            // Shown to the old owner, right after handing the trip over.
            ownerChanged: req.query.owner === 'changed' && res.locals.tripRole !== 'owner'
        });
    } catch (err) {
        console.error("❌ Error fetching trip:", err);
        res.status(404).send("Trip not found.");
    }
});




module.exports = router;
