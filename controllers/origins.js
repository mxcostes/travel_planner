// Where things in a trip came from. A booking, itinerary item or expense
// keeps how it was added (created_via), and what a document added keeps the
// booking it came with (booking_id), so it can be traced back.
//   manual   typed in
//   pdf      a scanned PDF (bookings)
//   email    a forwarded email (bookings)
//   booking  offered after saving a booking (itinerary, expenses)
//   plan     an imported itinerary (itinerary, expenses)
//   receipt  a scanned receipt (expenses)
// Null means it was saved before this was kept.

const { ymdOf } = require('./lodgingSegments');
const { withDetails } = require('./bookingDetails');

const VIA = new Set(['manual', 'pdf', 'email', 'booking', 'plan', 'receipt']);
const clean = (value) => (value === null || value === undefined ? '' : String(value).trim());
const dayText = (value) => {
    const ymd = ymdOf(value);
    return ymd && new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/**
 * What to save about where something came from.
 * @param source { via, name (PDF file or email subject), sender, userId }
 */
function sourceValues(source = {}) {
    return {
        via: VIA.has(source.via) ? source.via : null,
        name: clean(source.name).slice(0, 255) || null,
        sender: clean(source.sender).slice(0, 255) || null,
        userId: source.userId || null
    };
}

function described(via, name) {
    if (via === 'pdf') return name ? `PDF ${name}` : 'a PDF';
    if (via === 'email') return name ? `email “${name}”` : 'an email';
    return null;
}

/**
 * A booking's origin, as a line for its row:
 * "From PDF tap-eticket.pdf · added Nov 2, 2026 by maya · updated Nov 9, 2026 from email “Your flight changed”"
 * @param showPeople include who added it and who the email came from
 */
function bookingOrigin(booking, { showPeople = true } = {}) {
    const from = described(booking.created_via, clean(booking.source_name));
    const added = dayText(booking.uploaded_at);
    const updatedFrom = described(booking.updated_via, clean(booking.updated_source_name));
    const updated = dayText(booking.updated_from_at);
    return [
        from ? `From ${from}${showPeople && booking.source_sender ? ` sent by ${booking.source_sender}` : ''}`
            : booking.created_via === 'manual' && 'Entered by hand',
        added && `added ${added}${showPeople && booking.added_by_username ? ` by ${booking.added_by_username}` : ''}`,
        updated && `updated ${updated}${updatedFrom ? ` from ${updatedFrom}` : ' by hand'}`
    ].filter(Boolean).join(' · ').replace(/^added/, 'Added');
}

/**
 * An itinerary item's or expense's origin, or null for one typed in (or saved
 * before this was kept). `bookings` is the trip's bookings.
 * -> { text, bookingId } where bookingId is set when there's one to open
 */
function itemOrigin(item, bookings = []) {
    if (item.booking_id) {
        const booking = bookings.find((b) => b.booking_id === item.booking_id);
        return booking ? { text: `From ${booking.vendor_name}`, bookingId: booking.booking_id }
            : { text: "From a booking that's been deleted", bookingId: null };
    }
    const text = { booking: 'From a booking', plan: 'From an imported plan', receipt: 'From a scanned receipt' }[item.created_via];
    return text ? { text, bookingId: null } : null;
}

const parse = (value) => {
    if (!value || typeof value === 'object') return value || null;
    try { return JSON.parse(value); } catch (e) { return null; }
};

/**
 * Works out what can be known about bookings saved before any of this was
 * kept: how each was added, its details from the document kept with it, and
 * which itinerary items and expenses came from it. Run once, when the columns
 * are added (config/ensureSchema.js). Only fills what's empty.
 */
async function backfillOrigins(db) {
    const [bookings] = await db.query(
        `SELECT b.*, t.user_id AS owner_id FROM bookings b JOIN trips t ON t.trip_id = b.trip_id WHERE b.created_via IS NULL`);
    const [imports] = await db.query("SELECT user_id, sender_email, original_name, file_name, extracted_data FROM pending_imports WHERE status = 'reviewed'");
    const code = (extracted) => clean(extracted && extracted.booking && extracted.booking.confirmation_number);

    for (const booking of bookings) {
        try {
            const extracted = parse(booking.extracted_data);
            // Its email: the same file, or for one without a PDF the same subject.
            const email = extracted && imports.find((i) => (booking.file_name
                ? i.file_name === booking.file_name
                : !i.file_name && clean(i.original_name) === clean(booking.original_name) && code(parse(i.extracted_data)) === code(extracted)));
            const via = !extracted ? 'manual' : email || !booking.file_name ? 'email' : 'pdf';
            const details = extracted ? withDetails({ ...extracted.booking, accommodation_type: booking.accommodation_type, start_date: ymdOf(booking.start_date), end_date: ymdOf(booking.end_date) },
                extracted.itinerary_segments) : {};
            await db.query(
                `UPDATE bookings SET created_via = ?, source_name = ?, source_sender = ?, added_by = COALESCE(added_by, ?),
                    start_time = COALESCE(start_time, ?), end_time = COALESCE(end_time, ?), travel_number = COALESCE(travel_number, ?),
                    phone = COALESCE(phone, ?), notes = COALESCE(notes, ?)
                 WHERE booking_id = ?`,
                [via, via === 'manual' ? null : clean(booking.original_name) || null, email ? email.sender_email : null, email ? email.user_id : null,
                    details.start_time || null, details.end_time || null, details.travel_number || null, details.phone || null, details.notes || null,
                    booking.booking_id]
            );
            for (const s of (extracted && extracted.itinerary_segments) || []) {
                if (!s || !s.activity_name || !ymdOf(s.activity_date)) continue;
                await db.query(
                    `UPDATE itinerary SET created_via = 'booking', booking_id = ?
                     WHERE trip_id = ? AND booking_id IS NULL AND activity_name = ? AND activity_date = ?`,
                    [booking.booking_id, booking.trip_id, s.activity_name, ymdOf(s.activity_date)]
                );
            }
            for (const e of (extracted && extracted.expense_items) || []) {
                if (!e || !clean(e.description)) continue;
                await db.query(
                    `UPDATE expenses SET created_via = 'booking', booking_id = ?
                     WHERE trip_id = ? AND booking_id IS NULL AND receipt_file IS NULL AND description = ? AND amount = ?`,
                    [booking.booking_id, booking.trip_id, clean(e.description), Number(e.amount) || 0]
                );
            }
        } catch (err) {
            // One odd document mustn't stop the rest, or the server starting.
            console.error(`⚠️ Could not work out where booking ${booking.booking_id} came from:`, err.message);
        }
    }
}

module.exports = { sourceValues, bookingOrigin, itemOrigin, backfillOrigins };
