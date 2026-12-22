const test = require('node:test');
const assert = require('node:assert/strict');
const { townNames, tripRoute, itineraryLine, bookingsLine, expensesLine, packingLine } = require('../controllers/tripSummary');

test('itineraryLine counts activities and empty days', () => {
    assert.equal(itineraryLine([{ count: 2 }, { count: 0 }, { count: 1 }]), '3 activities · 1 of 3 days still empty');
    assert.equal(itineraryLine([{ count: 1 }]), '1 activity · something on every day');
    assert.equal(itineraryLine([{ count: 1 }, { count: 0 }], { openEnded: true }), '1 activity');
    assert.equal(itineraryLine([{ count: 0 }]), 'Nothing planned yet');
});

test('bookingsLine names the next booking, if any is still to come', () => {
    const trip = { start_date: '2027-03-12', end_date: '2027-03-20' };
    const bookings = [
        { booking_id: 1, vendor_name: 'Casa', start_date: '2027-03-13' },
        { booking_id: 2, vendor_name: 'TAP', start_date: '2027-03-12' }
    ];
    assert.equal(bookingsLine(bookings, trip, '2027-01-01'), '2 bookings · next is TAP, Fri, Mar 12');
    assert.equal(bookingsLine(bookings, trip, '2027-03-13'), '2 bookings · next is Casa, Sat, Mar 13');
    assert.equal(bookingsLine(bookings, trip, '2027-04-01'), '2 bookings');
    assert.equal(bookingsLine([], trip, '2027-01-01'), 'Nothing booked yet');
});

test('townNames drops countries and airport codes, and repeats', () => {
    assert.deepEqual(townNames(['Lisbon, Portugal', 'Lisbon (LIS)', 'Porto, Portugal']), ['Lisbon', 'Porto']);
    assert.deepEqual(townNames([]), []);
});

test('tripRoute is the stops when there are any, else the guess', () => {
    const stops = ['Tokyo, Japan', 'Kyoto', 'Hikone, Shiga, Japan', 'Osaka', 'Hiroshima', 'Okinawa'];
    assert.deepEqual(tripRoute(stops, ['Montreal, Canada', 'Tokyo, Japan', 'Itsukushima Shrine, Japan']),
        ['Tokyo', 'Kyoto', 'Hikone', 'Osaka', 'Hiroshima', 'Okinawa']);
    assert.deepEqual(tripRoute(['Tokyo, Japan', 'Tokyo', 'Kyoto', 'Tokyo']), ['Tokyo', 'Kyoto', 'Tokyo']);
    assert.deepEqual(tripRoute(['Rua Augusta 12, 1100-048 Lisboa, Portugal']), ['Lisboa']);
    assert.deepEqual(tripRoute([], ['Lisbon, Portugal', 'Porto, Portugal']), ['Lisbon', 'Porto']);
    assert.deepEqual(tripRoute(), []);
});

test('expensesLine and packingLine', () => {
    assert.equal(expensesLine([{ amount: 5, currency: 'USD' }, { amount: 7, currency: 'EUR' }]), '5.00 USD + 7.00 EUR so far');
    assert.equal(expensesLine([]), 'Nothing spent yet');
    assert.equal(packingLine([{ packed: 1 }, { packed: 0 }]), '1 of 2 packed');
    assert.equal(packingLine([{ packed: 1 }, { packed: 1 }]), 'All 2 packed');
    assert.equal(packingLine([]), 'Nothing on the list yet');
});
