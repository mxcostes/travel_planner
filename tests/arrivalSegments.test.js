const test = require('node:test');
const assert = require('node:assert/strict');
const { withArrivalSegments } = require('../controllers/arrivalSegments');

const leg = (extra = {}) => ({
    activity_type: 'Travel',
    activity_name: 'TP 258 Boston to Lisbon',
    activity_date: '2027-01-10',
    start_time: '09:15',
    location: 'Boston (BOS)',
    details: null,
    ...extra
});

test('a leg with an arrival gets an "Arrive in" item right after it', () => {
    const out = withArrivalSegments([leg({ arrival_date: '2027-01-10', arrival_time: '20:40', arrival_location: 'Lisbon (LIS)' })]);
    assert.equal(out.length, 2);
    assert.deepEqual(out[1], {
        activity_type: 'Travel',
        activity_name: 'Arrive in Lisbon (LIS)',
        activity_date: '2027-01-10',
        start_time: '20:40',
        location: 'Lisbon (LIS)',
        details: 'Arrival of TP 258 Boston to Lisbon'
    });
});

test('an overnight leg with no arrival date lands the next day', () => {
    const out = withArrivalSegments([leg({ start_time: '22:30', arrival_time: '7:05', arrival_location: 'Lisbon' })]);
    assert.equal(out[1].activity_date, '2027-01-11');
    assert.equal(out[1].start_time, '07:05');
});

test('a same-day arrival with no date uses the departure date', () => {
    const out = withArrivalSegments([leg({ arrival_time: '13:00', arrival_location: 'Lisbon' })]);
    assert.equal(out[1].activity_date, '2027-01-10');
});

test('every leg of a connection gets its own arrival, in order', () => {
    const out = withArrivalSegments([
        leg({ arrival_time: '12:00', arrival_location: 'Madrid (MAD)' }),
        leg({ activity_name: 'IB 1 Madrid to Lisbon', start_time: '14:00', location: 'Madrid (MAD)', arrival_time: '14:20', arrival_location: 'Lisbon (LIS)' })
    ]);
    assert.deepEqual(out.map(s => s.activity_name), [
        'TP 258 Boston to Lisbon', 'Arrive in Madrid (MAD)', 'IB 1 Madrid to Lisbon', 'Arrive in Lisbon (LIS)'
    ]);
});

test('no second arrival when the document already lists one at that time', () => {
    const out = withArrivalSegments([
        leg({ arrival_time: '20:40', arrival_location: 'Lisbon (LIS)' }),
        { activity_type: 'Travel', activity_name: 'Land in Lisbon', activity_date: '2027-01-10', start_time: '20:40', location: 'LIS' }
    ]);
    assert.equal(out.length, 2);
});

test('no second arrival when an untimed "arrive" item names the same place', () => {
    const out = withArrivalSegments([
        leg({ arrival_date: '2027-01-10', arrival_location: 'Lisbon (LIS)' }),
        { activity_type: 'Travel', activity_name: 'Arrive Lisbon', activity_date: '2027-01-10', start_time: null, location: null }
    ]);
    assert.equal(out.length, 2);
});

test('legs without arrival info, and non-travel items, are left alone', () => {
    const items = [
        leg(),
        { activity_type: 'Activity', activity_name: 'Tour', activity_date: '2027-01-11', arrival_time: '10:00' }
    ];
    assert.deepEqual(withArrivalSegments(items), items);
    assert.deepEqual(withArrivalSegments(undefined), []);
});

test('an arrival with no place is named after the leg', () => {
    const out = withArrivalSegments([leg({ arrival_time: '20:40' })]);
    assert.equal(out[1].activity_name, 'Arrive: TP 258 Boston to Lisbon');
    assert.equal(out[1].location, null);
});
