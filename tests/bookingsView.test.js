const test = require('node:test');
const assert = require('node:assert/strict');
const { bookingRows, bookingWhere } = require('../controllers/bookingsView');

const trip = { start_date: '2027-03-12', end_date: '2027-03-20' };

test('bookings are listed by date, with how long a stay is', () => {
    const rows = bookingRows([
        { booking_id: 1, accommodation_type: 'Lodging', start_date: '2027-03-13', end_date: '2027-03-17', location: 'Rua 14' },
        { booking_id: 2, accommodation_type: 'Transportation', start_date: '2027-03-12', end_date: '2027-03-13' },
        { booking_id: 3, accommodation_type: 'Food', start_date: '2027-03-14', end_date: '2027-03-14' }
    ], trip);
    assert.deepEqual(rows.map((r) => [r.booking.booking_id, r.start, r.facts, r.icon, r.day]), [
        [2, 'Fri, Mar 12', 'Transportation · until Sat, Mar 13', '🧳', '2027-03-12'],
        [1, 'Sat, Mar 13', 'Lodging · until Wed, Mar 17 · 4 nights', '🛏️', '2027-03-13'],
        [3, 'Sun, Mar 14', 'Food', '🍽️', '2027-03-14']
    ]);
});

test("a date outside the trip has its year and no itinerary day", () => {
    const [row] = bookingRows([{ booking_id: 1, accommodation_type: 'Food', start_date: '2026-03-14' }], trip);
    assert.equal(row.start, 'Sat, Mar 14, 2026');
    assert.equal(row.day, null);
    const [undated] = bookingRows([{ booking_id: 1, accommodation_type: 'Food', start_date: '2027-03-14' }], {});
    assert.equal(undated.day, null);
});

test('bookingWhere reads the place from whichever field has it', () => {
    assert.equal(bookingWhere({ accommodation_type: 'Transportation', start_location: 'Boston', end_location: 'Lisbon', location: 'x' }), 'Boston to Lisbon');
    assert.equal(bookingWhere({ accommodation_type: 'Lodging', location: 'Rua 14', start_location: 'x' }), 'Rua 14');
    assert.equal(bookingWhere({ accommodation_type: 'Lodging', start_location: 'Rua 14', end_location: 'Rua 14' }), 'Rua 14');
    assert.equal(bookingWhere({ accommodation_type: 'Food' }), '');
});
