// How the bookings page lists a trip's bookings. No database, so it can be
// tested on its own.

const { toDay } = require('./tripGaps');
const { isLodging, ymdOf } = require('./lodgingSegments');
const { BOOKING_ICONS } = require('./dayMap');
const { dateText } = require('./itineraryView');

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
 * The trip's bookings in date order, each with what its row shows: icon, start
 * ("Sat, Mar 13"), facts ("Lodging · until Wed, Mar 17 · 4 nights") and where.
 * A year is added only when it isn't the trip's, which is often a typo.
 * `day` is the date to open on the itinerary, or null when the trip doesn't
 * cover it.
 */
function bookingRows(bookings = [], trip = {}) {
    const tripStart = ymdOf(trip.start_date);
    const tripEnd = ymdOf(trip.end_date);
    const show = (ymd) => {
        const text = dateText(ymd);
        return text && (tripStart && tripStart.slice(0, 4) === ymd.slice(0, 4) ? text : `${text}, ${ymd.slice(0, 4)}`);
    };
    return bookings
        .map((booking) => {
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
                    later && `until ${show(end)}`,
                    nights && `${nights} ${nights === 1 ? 'night' : 'nights'}`
                ].filter(Boolean).join(' · '),
                where: bookingWhere(booking),
                day: start && tripStart && tripEnd && start >= tripStart && start <= tripEnd ? start : null
            };
        })
        .sort((a, b) => a.startYmd.localeCompare(b.startYmd) || a.booking.booking_id - b.booking.booking_id);
}

module.exports = { bookingRows, bookingWhere };
