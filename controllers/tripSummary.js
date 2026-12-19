// What the trip dashboard says about each part of a trip, in a line. No
// database, so it can be tested on its own.

const { bookingRows } = require('./bookingsView');
const { expenseTotals } = require('./expensesView');

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** `days` is itineraryView.tripDays; `openEnded` trips have no last day, so none count as empty. */
function itineraryLine(days = [], { openEnded = false } = {}) {
    const planned = days.reduce((sum, day) => sum + day.count, 0);
    if (!planned) return 'Nothing planned yet';
    const empty = days.filter((day) => !day.count).length;
    const gaps = openEnded ? null : empty ? `${empty} of ${count(days.length, 'day', 'days')} still empty` : 'something on every day';
    return [count(planned, 'activity', 'activities'), gaps].filter(Boolean).join(' · ');
}

/** How many bookings, and the next one to start on or after `today` ('YYYY-MM-DD'). */
function bookingsLine(bookings = [], trip = {}, today) {
    if (!bookings.length) return 'Nothing booked yet';
    const next = bookingRows(bookings, trip).find((row) => row.startYmd >= today);
    return [count(bookings.length, 'booking', 'bookings'), next && `next is ${next.booking.vendor_name}, ${next.start}`].filter(Boolean).join(' · ');
}

function expensesLine(expenses = []) {
    return expenses.length ? `${expenseTotals(expenses).overall.join(' + ')} so far` : 'Nothing spent yet';
}

function packingLine(items = []) {
    if (!items.length) return 'Nothing on the list yet';
    const packed = items.filter((item) => item.packed).length;
    return packed === items.length ? `All ${items.length} packed` : `${packed} of ${items.length} packed`;
}

/** "Lisbon, Portugal", "Lisbon (LIS)", "Porto, Portugal" -> Lisbon, Porto: an airport is its city. */
function townNames(places = []) {
    return [...new Set(places.map((place) => place.split(',')[0].replace(/\s*\([A-Z]{3}\)$/, '').trim()).filter(Boolean))];
}

module.exports = { townNames, itineraryLine, bookingsLine, expensesLine, packingLine };
