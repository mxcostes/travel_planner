const test = require('node:test');
const assert = require('node:assert/strict');
const { stopSuggestions, buildTripPlan, destinationForDay } = require('../controllers/destinations');

test('a stop named for the region covers a suggested town in it', () => {
    const trip = { start_date: '2027-04-23', end_date: '2027-05-08', start_location: 'Tokyo, Japan', end_location: 'Naha, Okinawa, Japan' };
    const stops = [
        { stop_id: 1, place: 'Tokyo, Japan', arrive_date: '2027-04-24', leave_date: '2027-04-27' },
        { stop_id: 2, place: 'Okinawa', arrive_date: '2027-05-03', leave_date: '2027-05-08' }
    ];
    assert.deepEqual(stopSuggestions(trip, stops), []);
});

const oneWay = {
    trip_id: 1,
    start_date: '2027-03-01',
    end_date: '2027-03-08',
    start_location: 'Rome, Metropolitan City of Rome Capital, Italy',
    end_location: 'Florence, Italy'
};
const stop = (place, arrive, leave, stop_id = 0) => ({ place, arrive_date: arrive, leave_date: leave, stop_id });

test('a one-way trip suggests its start on day 1 and its end on the last day', () => {
    assert.deepEqual(stopSuggestions(oneWay, []), [
        { kind: 'start', place: oneWay.start_location, label: 'Rome, Italy', arrive_date: '2027-03-01' },
        { kind: 'end', place: 'Florence, Italy', label: 'Florence, Italy', arrive_date: '2027-03-08' }
    ]);
});

test('a round trip suggests nothing: its start and end are most likely home', () => {
    assert.deepEqual(stopSuggestions({ ...oneWay, end_location: 'Rome, Italy' }, []), []);
});

test('a place that is already a stop is not suggested again', () => {
    const kinds = stopSuggestions(oneWay, [stop('Rome, Italy', '2027-03-03', null, 1)]).map(s => s.kind);
    assert.deepEqual(kinds, ['end']);
});

test('a day a stop already covers or arrives on gets no suggestion', () => {
    const covered = stopSuggestions(oneWay, [stop('Naples, Italy', '2027-03-01', '2027-03-03', 1)]);
    assert.deepEqual(covered.map(s => s.kind), ['end']);
    const arriving = stopSuggestions(oneWay, [stop('Siena, Italy', '2027-03-08', null, 1)]);
    assert.deepEqual(arriving.map(s => s.kind), ['start']);
});

test('blank or broken locations are not suggested', () => {
    assert.deepEqual(stopSuggestions({ ...oneWay, start_location: 'undefined', end_location: '' }, []), []);
});

test('a one-day trip only suggests its start', () => {
    const trip = { ...oneWay, end_date: '2027-03-01' };
    assert.deepEqual(stopSuggestions(trip, []).map(s => s.kind), ['start']);
});

test('an unscheduled trip suggests by day number, and needs a length for the end', () => {
    const trip = { ...oneWay, start_date: null, end_date: null, trip_length: 5 };
    assert.deepEqual(stopSuggestions(trip, []).map(s => [s.kind, s.arrive_day]), [['start', 1], ['end', 5]]);
    assert.deepEqual(stopSuggestions({ ...trip, trip_length: null }, []).map(s => s.kind), ['start']);
    const withStop = [{ place: 'Pisa, Italy', arrive_day: 1, leave_day: 3, stop_id: 1 }];
    assert.deepEqual(stopSuggestions(trip, withStop).map(s => s.kind), ['end']);
});

test('adding both suggestions puts the start on the first days and the end on the last', () => {
    const [start, end] = stopSuggestions(oneWay, []);
    const plan = buildTripPlan(oneWay, {
        stops: [stop(start.place, start.arrive_date, null, 1), stop(end.place, end.arrive_date, null, 2)]
    });
    assert.equal(destinationForDay(plan, '2027-03-01'), 'Rome, Italy');
    assert.equal(destinationForDay(plan, '2027-03-07'), 'Rome, Italy');
    assert.equal(destinationForDay(plan, '2027-03-08'), 'Florence, Italy');
    assert.deepEqual(stopSuggestions(oneWay, plan.orderedStops.map(s => stop(s.place, '2027-03-01', null))), []);
});
