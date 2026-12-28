// How the bookings page lists a trip's bookings. No database, so it can be
// tested on its own.

const { toDay } = require('./tripGaps');
const { isLodging, ymdOf } = require('./lodgingSegments');
const { BOOKING_ICONS } = require('./dayMap');
const { dateText, clockTime } = require('./itineraryView');
const { bookingOrigin } = require('./origins');
const { withoutCosts } = require('./costNotes');

const clean = (value) => String(value == null ? '' : value).trim();

/**
 * Where a booking is, as one line: "Boston to Lisbon" for transport, else its
 * location (older bookings may have it in start/end location instead).
 */
function bookingWhere(booking) {
    const ends = [...new Set([clean(booking.start_location), clean(booking.end_location)].filter(Boolean))].join(' to ');
    const location = clean(booking.location);
    return clean(booking.accommodation_type) === 'Transportation' ? ends || location : location || ends;
}

/**
 * When a booking starts and ends, in the words for its type: ["leaves 9:35 PM",
 * "arrives Sat, Mar 13, 8:50 AM"]. `until` is its end date as text when that's
 * a later day.
 */
function bookingTimes(booking, until) {
    const starts = clockTime(booking.start_time);
    const ends = clockTime(booking.end_time);
    const end = [until, ends].filter(Boolean).join(', ');
    switch (clean(booking.accommodation_type)) {
        case 'Transportation':
            return [starts && `leaves ${starts}`, ends ? `arrives ${end}` : until && `until ${until}`].filter(Boolean);
        case 'Lodging':
            return [starts && `check-in ${starts}`, until && `until ${until}`, ends && `check-out ${ends}`].filter(Boolean);
        default:
            return [starts && ends && !until ? `${starts} to ${ends}` : starts, (until || (ends && !starts)) && `until ${end}`].filter(Boolean);
    }
}

/** Whether a booking's document offers activities, or expenses for someone who sees those, to add. */
function hasExtras(booking, hideExpenses) {
    let data = booking.extracted_data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
    return Boolean(data && ((data.itinerary_segments || []).length || (!hideExpenses && (data.expense_items || []).length)));
}

/**
 * The trip's bookings in date order, each with what its row shows: icon, start
 * ("Sat, Mar 13"), facts ("Lodging · until Wed, Mar 17 · 4 nights") and where.
 * A year is added only when it isn't the trip's, which is often a typo.
 * `day` is the date to open on the itinerary, or null when the trip doesn't
 * cover it. `showPeople` adds who added it and which address emailed it;
 * `hideExpenses` leaves out what it cost (costNotes.js).
 */
function bookingRows(bookings = [], trip = {}, { showPeople = true, hideExpenses = false } = {}) {
    const tripStart = ymdOf(trip.start_date);
    const tripEnd = ymdOf(trip.end_date);
    const show = (ymd) => {
        const text = dateText(ymd);
        return text && (tripStart && tripStart.slice(0, 4) === ymd.slice(0, 4) ? text : `${text}, ${ymd.slice(0, 4)}`);
    };
    return bookings
        .map((saved) => {
            const booking = hideExpenses ? withoutCosts(saved) : saved;
            const start = ymdOf(booking.start_date);
            const end = ymdOf(booking.end_date);
            const later = start && end && end > start;
            const nights = later && isLodging(booking) ? toDay(end) - toDay(start) : 0;
            return {
                booking,
                startYmd: start || '',
                endYmd: end || '',
                icon: BOOKING_ICONS[clean(booking.accommodation_type).toLowerCase()] || '🧳',
                start: show(start),
                facts: [
                    clean(booking.accommodation_type),
                    clean(booking.travel_number),
                    ...bookingTimes(booking, later && show(end)),
                    nights && `${nights} ${nights === 1 ? 'night' : 'nights'}`
                ].filter(Boolean).join(' · '),
                where: bookingWhere(booking),
                origin: bookingOrigin(booking, { showPeople }),
                hasExtras: hasExtras(booking, hideExpenses),
                day: start && tripStart && tripEnd && start >= tripStart && start <= tripEnd ? start : null
            };
        })
        .sort((a, b) => a.startYmd.localeCompare(b.startYmd) || a.booking.booking_id - b.booking.booking_id);
}

module.exports = { bookingRows, bookingWhere, bookingTimes };
