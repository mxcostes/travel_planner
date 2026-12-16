const test = require('node:test');
const assert = require('node:assert/strict');
const { fitExtractionToTrip, shiftYear } = require('../controllers/bookingDates');

const florida = { start_date: '2027-01-05', end_date: '2027-01-12' };

test('a booking read a year early is moved into the trip, with the rest of its dates', () => {
    const extracted = {
        booking: { accommodation_type: 'Lodging', start_date: '2026-01-06', end_date: '2026-01-10' },
        itinerary_segments: [{ activity_date: '2026-01-06', arrival_date: null }],
        expense_items: [{ expense_date: '2026-01-06' }]
    };
    const fitted = fitExtractionToTrip(extracted, florida);
    assert.equal(fitted.yearAdjusted, 1);
    assert.deepEqual([fitted.booking.start_date, fitted.booking.end_date], ['2027-01-06', '2027-01-10']);
    assert.equal(fitted.itinerary_segments[0].activity_date, '2027-01-06');
    assert.equal(fitted.expense_items[0].expense_date, '2027-01-06');
});

test('a booking already in the trip, or not a year off, is left alone', () => {
    const inTrip = { booking: { start_date: '2027-01-06', end_date: '2027-01-10' } };
    assert.equal(fitExtractionToTrip(inTrip, florida), inTrip);
    const unrelated = { booking: { start_date: '2027-06-01' } };
    assert.equal(fitExtractionToTrip(unrelated, florida), unrelated);
    // Mysql DATE columns as Dates work too.
    const asDates = { start_date: new Date(2027, 0, 5), end_date: new Date(2027, 0, 12) };
    assert.equal(fitExtractionToTrip({ booking: { start_date: '2026-01-06' } }, asDates).booking.start_date, '2027-01-06');
});

test('shiftYear keeps Feb 29 valid', () => {
    assert.equal(shiftYear('2028-02-29', -1), '2027-02-28');
    assert.equal(shiftYear('2026-01-06', 1), '2027-01-06');
});
