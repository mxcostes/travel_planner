// A scanned hotel/stay booking ("Lodging") should leave two things behind:
//
//   1. "Check in" / "Check out" itinerary items on its first and last day,
//      offered on the extras review page like a flight's legs. The booking
//      document rarely lists these as separate items, so they're made here
//      from the booking itself (dates as the user saved them, times if the
//      document gave them).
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

const listed = (segments, date, pattern) =>
    segments.some((s) => s && clean(s.activity_date) === date && pattern.test(clean(s.activity_name)));

/**
 * segments plus "Check in" / "Check out" items for a lodging booking, unless
 * the document already listed them on those dates.
 * @param booking   { accommodation_type, vendor_name, start_date, end_date,
 *                    location, check_in_time, check_out_time, ... }
 */
function withStaySegments(booking, segments = []) {
    const list = Array.isArray(segments) ? segments.slice() : [];
    if (!isLodging(booking)) return list;
    const start = clean(booking.start_date);
    const end = clean(booking.end_date);
    if (!YMD.test(start)) return list;

    const name = clean(booking.vendor_name) || 'your stay';
    const place = lodgingPlace(booking);
    const make = (verb, date, time) => ({
        activity_type: 'Activity',
        activity_name: `${verb} ${verb === 'Check in' ? 'at' : 'of'} ${name}`,
        activity_date: date,
        start_time: time,
        location: place,
        details: clean(booking.confirmation_number) ? `Confirmation ${clean(booking.confirmation_number)}` : null
    });

    if (!listed(list, start, /check.?in/i)) list.push(make('Check in', start, timeOf(booking.check_in_time)));
    if (YMD.test(end) && end > start && !listed(list, end, /check.?out/i)) {
        list.push(make('Check out', end, timeOf(booking.check_out_time)));
    }
    return list;
}

module.exports = { isLodging, lodgingPlace, withStaySegments };
