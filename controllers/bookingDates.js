// Booking documents often give dates without a year ("Tue, Jan 6"), and the
// extraction then guesses one - often the current year, which for a trip
// next January puts the booking a year early, on no day of the trip. When a
// document is scanned from a trip, a booking that lands outside the trip but
// fits it exactly one year later (or earlier) is moved by that year, along
// with every other date the document gave.

const { toDay } = require('./tripGaps');

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

function shiftYear(ymd, years) {
    const match = YMD.exec(String(ymd || '').trim());
    if (!match) return ymd;
    const year = Number(match[1]) + years;
    // Feb 29 into a non-leap year becomes Feb 28.
    let day = match[3];
    if (match[2] === '02' && day === '29' && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) day = '28';
    return `${year}-${match[2]}-${day}`;
}

/** How many years (+1 / -1) to move a booking so it falls in the trip; 0 to leave it. */
function yearOffset(booking, trip) {
    const tripStart = toDay(trip && trip.start_date);
    const tripEnd = toDay(trip && trip.end_date);
    const start = toDay(booking && booking.start_date);
    if (tripStart === null || tripEnd === null || start === null) return 0;
    if (start >= tripStart && start <= tripEnd) return 0;
    for (const years of [1, -1]) {
        const moved = toDay(shiftYear(booking.start_date, years));
        if (moved !== null && moved >= tripStart && moved <= tripEnd) return years;
    }
    return 0;
}

/** The extraction with its dates moved into the trip's year when they're a year off. */
function fitExtractionToTrip(extracted, trip) {
    if (!extracted || !extracted.booking) return extracted;
    const years = yearOffset(extracted.booking, trip);
    if (!years) return extracted;
    const move = (obj, fields) => {
        if (!obj) return obj;
        const out = { ...obj };
        fields.forEach((f) => { if (out[f]) out[f] = shiftYear(out[f], years); });
        return out;
    };
    return {
        ...extracted,
        booking: move(extracted.booking, ['start_date', 'end_date']),
        itinerary_segments: (extracted.itinerary_segments || []).map((s) => move(s, ['activity_date', 'arrival_date'])),
        expense_items: (extracted.expense_items || []).map((e) => move(e, ['expense_date'])),
        yearAdjusted: years
    };
}

/**
 * For a document not scanned from a trip (a forwarded email): when no trip
 * covers the booking's start but one would a year later (or earlier), the
 * extraction moved into that trip and the trip it was moved for. Otherwise
 * the extraction as it was and no trip.
 */
function fitExtractionToTrips(extracted, trips = []) {
    const booking = extracted && extracted.booking;
    if (!booking) return { extracted, trip: null };
    const covered = trips.some((trip) => {
        const tripStart = toDay(trip.start_date);
        const tripEnd = toDay(trip.end_date);
        const start = toDay(booking.start_date);
        return tripStart !== null && tripEnd !== null && start !== null && start >= tripStart && start <= tripEnd;
    });
    if (covered) return { extracted, trip: null };
    const trip = trips.find((t) => yearOffset(booking, t) !== 0);
    if (!trip) return { extracted, trip: null };
    return { extracted: fitExtractionToTrip(extracted, trip), trip };
}

module.exports = { fitExtractionToTrip, fitExtractionToTrips, yearOffset, shiftYear };
