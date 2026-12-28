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

const squash = (value) => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const LODGING_WORD = /\b(hotel|hostel|lodging|accommodation|airbnb|apartment|motel|resort|villa)\b/;

// Whether an activity already is the stay's end of the day: something at the
// lodging itself (breakfast there), or typed in ("Back to hotel").
function isAtStay(activity, booking, verb) {
    const place = squash(lodgingPlace(booking));
    if (place && squash(activity.location) === place) return true;
    const name = squash(activity.activity_name);
    const vendor = squash(booking.vendor_name);
    return verb.test(name) && (LODGING_WORD.test(name) || Boolean(vendor && name.includes(vendor)));
}

/**
 * A day's timeline (itineraryView.dayTimeline) with "Leave" the lodging they
 * woke up in at the start and "Return to" the one they sleep in at the end.
 * Read from the bookings each time, like check-ins. Not added when the day has
 * no activities, or already starts with the check-out, ends with the check-in,
 * or has an activity that does the same.
 */
function addLodgingTrips(timeline = [], bookings = [], ymd) {
    if (!timeline.some((row) => row.activity)) return timeline;
    const stays = bookings.filter(isLodging)
        .map((booking) => ({ booking, start: ymdOf(booking.start_date), end: ymdOf(booking.end_date) }))
        .filter((s) => s.start)
        // With two at once, the one they went to last (a night away mid-stay).
        .sort((a, b) => b.start.localeCompare(a.start));
    const morning = stays.find((s) => s.start < ymd && s.end && ymd <= s.end);
    const night = stays.find((s) => (s.end && s.end > s.start ? s.start <= ymd && ymd < s.end : s.start === ymd));

    const covers = (row, stay, kind, changesToday, itemName, verb) => (row.stay
        ? row.stay.kind === kind // any stay's: a group may have booked several
        : (changesToday && itemName.test(clean(row.activity.activity_name))) || isAtStay(row.activity, stay.booking, verb));
    const event = (stay, kind, words) => ({ stay: {
        kind, name: `${words} ${clean(stay.booking.vendor_name) || 'your stay'}`, time: null,
        location: lodgingPlace(stay.booking), booking_id: stay.booking.booking_id
    } });

    const rows = timeline.slice();
    if (morning && !covers(timeline[0], morning, 'check-out', morning.end === ymd, /check.?out/i, /^(leave|leaving|depart|head out)\b/)) {
        rows.unshift(event(morning, 'leave', 'Leave'));
    }
    if (night && !covers(timeline[timeline.length - 1], night, 'check-in', night.start === ymd, /check.?in/i, /^(return|returning|back|go back|head back)\b/)) {
        rows.push(event(night, 'return', 'Return to'));
    }
    return rows;
}

/** The days with a setting of their own, as { 'YYYY-MM-DD': true|false }. */
async function loadLodgingDays(db, tripId) {
    const [rows] = await db.query("SELECT day, shown FROM trip_lodging_days WHERE trip_id = ?", [tripId]);
    return Object.fromEntries(rows.map((row) => [ymdOf(row.day), Boolean(row.shown)]));
}

/** Whether a day shows leaving and returning: its own setting, else the trip's. */
function showsLodgingTrips(trip, lodgingDays, ymd) {
    return ymd in lodgingDays ? lodgingDays[ymd] : Boolean(trip.lodging_trips);
}

/** Whether every day has the same setting, so there is nothing to apply to the others. */
function sameOnAllDays(trip, lodgingDays) {
    return Object.values(lodgingDays).every((shown) => shown === Boolean(trip.lodging_trips));
}

module.exports = { loadLodgingDays, showsLodgingTrips, sameOnAllDays, isLodging, lodgingPlace, stayEventsForDay, addLodgingTrips, ymdOf };
