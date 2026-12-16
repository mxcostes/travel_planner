const test = require('node:test');
const assert = require('node:assert/strict');
const { fitExtractionToTrip, fitExtractionToTrips, shiftYear } = require('../controllers/bookingDates');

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

test('an emailed booking a year off one of the trips is moved into that trip', () => {
    const trips = [
        { trip_id: 1, trip_name: 'Rome', start_date: new Date(2026, 5, 1), end_date: new Date(2026, 5, 9) },
        { trip_id: 2, trip_name: 'Florida', start_date: new Date(2027, 0, 5), end_date: new Date(2027, 0, 12) }
    ];
    const emailed = { booking: { start_date: '2026-01-06', end_date: '2026-01-10' } };
    const fitted = fitExtractionToTrips(emailed, trips);
    assert.equal(fitted.trip.trip_id, 2);
    assert.equal(fitted.extracted.booking.start_date, '2027-01-06');
    assert.equal(fitted.extracted.yearAdjusted, 1);

    // Already inside a trip, or a year off none of them: left as it was.
    const inRome = { booking: { start_date: '2026-06-03' } };
    assert.deepEqual(fitExtractionToTrips(inRome, trips), { extracted: inRome, trip: null });
    const elsewhere = { booking: { start_date: '2026-09-01' } };
    assert.deepEqual(fitExtractionToTrips(elsewhere, trips), { extracted: elsewhere, trip: null });
    assert.deepEqual(fitExtractionToTrips({}, trips), { extracted: {}, trip: null });
});
