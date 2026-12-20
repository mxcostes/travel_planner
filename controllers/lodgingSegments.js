// A scanned hotel/stay booking ("Lodging") should leave two things behind:
//
//   1. "Check in" / "Check out" on its first and last day of the itinerary
//      (stayEventsForDay). These are read from the booking each time rather
//      than saved as itinerary items, so they follow the booking's dates; the
//      times come from the scanned document when it gave them.
//   2. A place, so the nights it covers count as where the traveller is
//      staying (controllers/destinations.js). The address sometimes lands in
//      start_location / end_location instead of location; lodgingPlace
//      reads any of them.

const HHMM = /^(\d{1,2}):(\d{2})/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const clean = (value) => (value == null ? '' : String(value).trim());
const isLodging = (booking) => clean(booking && booking.accommodation_type).toLowerCase() === 'lodging';
const timeOf = (value) => {
    const match = HHMM.exec(clean(value));
    return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
};
// "undefined"/"null" are what a broken autocomplete widget leaves behind.
const realPlace = (value) => (/^(undefined|null)?$/i.test(clean(value)) ? '' : clean(value));

/** Where a lodging booking is: location, else start_location, else end_location. */
function lodgingPlace(booking) {
    if (!booking) return null;
    return realPlace(booking.location) || realPlace(booking.start_location) || realPlace(booking.end_location) || null;
}

// A booking date as 'YYYY-MM-DD': a string as given, or a DATE column that
// mysql2 returned as a local-midnight Date.
function ymdOf(value) {
    if (value instanceof Date && !isNaN(value)) {
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    }
    const text = clean(value).slice(0, 10);
    return YMD.test(text) ? text : null;
}

// The booking's own time when it has the column (blank means it was cleared),
// else the one its document gave.
function stayTime(booking, column, field) {
    if (booking && booking[column] !== undefined) return timeOf(booking[column]);
    return documentTime(booking, field);
}

function documentTime(booking, field) {
    let data = booking && booking.extracted_data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
    return timeOf(data && data.booking && data.booking[field]);
}

/**
 * The check-ins and check-outs on one day ('YYYY-MM-DD'), straight from the
 * trip's stay bookings, so the itinerary shows them without anyone having to
 * add them as items. Skipped when the day's own itinerary already has a
 * check-in (or check-out) item, e.g. one saved from the scan review.
 * -> [{ kind: 'check-in'|'check-out', name, time, location, booking_id }], by time.
 */
function stayEventsForDay(bookings = [], ymd, activities = []) {
    const has = (pattern) => activities.some((a) => pattern.test(clean(a && a.activity_name)));
    const events = [];
    for (const b of bookings) {
        if (!isLodging(b)) continue;
        const start = ymdOf(b.start_date);
        const end = ymdOf(b.end_date);
        const name = clean(b.vendor_name) || 'your stay';
        const base = { location: lodgingPlace(b), booking_id: b.booking_id };
        if (start === ymd && !has(/check.?in/i)) {
            events.push({ ...base, kind: 'check-in', name: `Check in at ${name}`, time: stayTime(b, 'start_time', 'check_in_time') });
        }
        if (end && start && end > start && end === ymd && !has(/check.?out/i)) {
            events.push({ ...base, kind: 'check-out', name: `Check out of ${name}`, time: stayTime(b, 'end_time', 'check_out_time') });
        }
    }
    // Check-outs (mornings) before check-ins; then by time when known.
    return events.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'check-out' ? -1 : 1) || String(a.time || '').localeCompare(String(b.time || '')));
}

module.exports = { isLodging, lodgingPlace, stayEventsForDay, ymdOf };
