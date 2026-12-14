const test = require('node:test');
const assert = require('node:assert/strict');
const { stopsFromNights } = require('../controllers/planStops');

const home = 'Montreal, QC, Canada';

test('consecutive nights in one town become one stop', () => {
    const stops = stopsFromNights([
        { date: '2027-04-24', place: 'Tokyo' },
        { date: '2027-04-25', place: 'Tokyo' },
        { date: '2027-04-26', place: 'Tokyo, Japan' },
        { date: '2027-04-27', place: 'Kyoto' },
        { date: '2027-04-28', place: 'Kyoto' }
    ], home);
    assert.deepEqual(stops, [
        { place: 'Tokyo', arrive_date: '2027-04-24', leave_date: '2027-04-27' },
        { place: 'Kyoto', arrive_date: '2027-04-27', leave_date: '2027-04-29' }
    ]);
});

test('nights in transit or at home are not stops', () => {
    const stops = stopsFromNights([
        { date: '2027-04-23', place: null },
        { date: '2027-04-24', place: 'Tokyo' },
        { date: '2027-05-08', place: 'Montreal' }
    ], home);
    assert.deepEqual(stops, [{ place: 'Tokyo', arrive_date: '2027-04-24', leave_date: '2027-04-25' }]);
});

test('nights arrive in any order, and a missing date splits a run', () => {
    const stops = stopsFromNights([
        { date: '2027-05-03', place: 'Naha' },
        { date: '2027-05-01', place: 'Naha' },
        { date: 'not a date', place: 'Nowhere' }
    ]);
    assert.deepEqual(stops, [
        { place: 'Naha', arrive_date: '2027-05-01', leave_date: '2027-05-02' },
        { place: 'Naha', arrive_date: '2027-05-03', leave_date: '2027-05-04' }
    ]);
});
