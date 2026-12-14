const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTripPlan, mainDestination, destinationForDay, tripDestinations } = require('../controllers/destinations');

// A round trip: start and end are both home, so neither says where it goes.
const roundTrip = {
    trip_id: 1,
    start_date: '2027-03-01',
    end_date: '2027-03-08',
    start_location: 'New York, NY, USA',
    end_location: 'New York, NY, USA'
};

const stop = (place, arrive, leave, stop_id = 0) => ({ place, arrive_date: arrive, leave_date: leave, stop_id });
const lodging = (start, end, location) => ({ accommodation_type: 'Lodging', start_date: start, end_date: end, location });
const transport = (start, end, end_location) => ({ accommodation_type: 'Transportation', start_date: start, end_date: end, end_location });
const activity = (date, location) => ({ activity_date: date, location });

test('a round trip with nothing booked has no destination, not home', () => {
    const plan = buildTripPlan(roundTrip);
    assert.equal(mainDestination(plan), null);
    assert.equal(destinationForDay(plan, '2027-03-03'), null);
    assert.deepEqual(tripDestinations(plan), []);
});

test('a one-way trip falls back to its end location', () => {
    const plan = buildTripPlan({ ...roundTrip, end_location: 'Via Roma 1, 90133 Palermo PA, Italy' });
    assert.equal(mainDestination(plan), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-03'), 'Palermo, Italy');
});

test('stops decide each night and the main destination', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [
            stop('Palermo, Italy', '2027-03-01', '2027-03-03', 1),
            stop('Taormina, Italy', '2027-03-03', '2027-03-08', 2)
        ]
    });
    assert.equal(destinationForDay(plan, '2027-03-01'), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-02'), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-03'), 'Taormina, Italy');
    assert.equal(mainDestination(plan), 'Taormina, Italy');
    assert.deepEqual(tripDestinations(plan), ['Palermo, Italy', 'Taormina, Italy']);
});

test('a stop without a leave date lasts until the next stop', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [stop('Palermo, Italy', '2027-03-01', null, 1), stop('Taormina, Italy', '2027-03-05', null, 2)]
    });
    assert.equal(destinationForDay(plan, '2027-03-04'), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-07'), 'Taormina, Italy');
});

test('stops outrank lodging bookings for the same night', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [stop('Taormina, Italy', '2027-03-01', '2027-03-08')],
        bookings: [lodging('2027-03-01', '2027-03-08', 'Via Roma 1, 90133 Palermo PA, Italy')]
    });
    assert.equal(destinationForDay(plan, '2027-03-02'), 'Taormina, Italy');
});

test('without stops, lodging bookings say where each night is', () => {
    const plan = buildTripPlan(roundTrip, {
        bookings: [
            lodging('2027-03-01', '2027-03-03', 'Via Roma 1, 90133 Palermo PA, Italy'),
            lodging('2027-03-03', '2027-03-08', 'Corso Umberto 5, 98039 Taormina ME, Italy')
        ]
    });
    assert.equal(destinationForDay(plan, '2027-03-02'), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-05'), 'Taormina, Italy');
    assert.equal(mainDestination(plan), 'Taormina, Italy');
});

test('the last day, after checkout, stays with the place just left', () => {
    const plan = buildTripPlan(roundTrip, {
        bookings: [lodging('2027-03-01', '2027-03-08', 'Corso Umberto 5, 98039 Taormina ME, Italy')]
    });
    assert.equal(destinationForDay(plan, '2027-03-08'), 'Taormina, Italy');
});

test('a round-trip flight points at where it lands, never home', () => {
    const plan = buildTripPlan(roundTrip, {
        bookings: [transport('2027-03-01', '2027-03-08', 'Lisbon, Portugal')]
    });
    assert.equal(mainDestination(plan), 'Lisbon, Portugal');
    assert.equal(destinationForDay(plan, '2027-03-04'), 'Lisbon, Portugal');
});

test('itinerary activities fill in days nothing else covers, by town', () => {
    const plan = buildTripPlan(roundTrip, {
        itinerary: [
            activity('2027-03-02', 'Rua Augusta 1, 1100-048 Lisboa, Portugal'),
            activity('2027-03-02', 'Lisboa, Portugal'),
            activity('2027-03-04', 'Sintra, Portugal'),
            activity('2027-03-05', '5th Ave, New York, NY 10001, USA')
        ]
    });
    assert.equal(destinationForDay(plan, '2027-03-04'), 'Sintra, Portugal');
    assert.equal(mainDestination(plan), 'Lisboa, Portugal');
    assert.deepEqual(tripDestinations(plan), ['Lisboa, Portugal', 'Sintra, Portugal']);
});

const { destinationDetailForDay } = require('../controllers/destinations');

test('a one-night stop overrides the open-ended stop around it, which then resumes', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [
            stop('Taormina, Italy', '2027-03-01', null, 1),
            stop('Siracusa, Italy', '2027-03-04', '2027-03-05', 2)
        ]
    });
    assert.equal(destinationForDay(plan, '2027-03-03'), 'Taormina, Italy');
    assert.equal(destinationForDay(plan, '2027-03-04'), 'Siracusa, Italy');
    assert.equal(destinationForDay(plan, '2027-03-05'), 'Taormina, Italy');
});

test('an open-ended stop added later in the trip replaces the route from that day', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [stop('Palermo, Italy', '2027-03-01', null, 1), stop('Taormina, Italy', '2027-03-05', null, 2)]
    });
    assert.equal(destinationForDay(plan, '2027-03-04'), 'Palermo, Italy');
    assert.equal(destinationForDay(plan, '2027-03-05'), 'Taormina, Italy');
});

test('the day detail says where the answer came from', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [stop('Palermo, Italy', '2027-03-01', '2027-03-03')],
        bookings: [lodging('2027-03-03', '2027-03-05', 'Corso Umberto 5, 98039 Taormina ME, Italy')],
        itinerary: [activity('2027-03-06', 'Sintra, Portugal')]
    });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-01'), {
        place: 'Palermo, Italy', source: 'stop', stop: { id: 0, arrive: '2027-03-01', leave: '2027-03-03' }
    });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-03'), { place: 'Taormina, Italy', source: 'lodging' });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-06'), { place: 'Sintra, Portugal', source: 'activities' });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-07'), { place: 'Taormina, Italy', source: 'nearby' });
    assert.deepEqual(destinationDetailForDay(buildTripPlan(roundTrip), '2027-03-02'), { place: null, source: null });
});

test('a stop saved as "undefined" by a broken autocomplete is ignored', () => {
    const plan = buildTripPlan(roundTrip, {
        stops: [stop('Palermo, Italy', '2027-03-01', null, 1), stop('undefined', '2027-03-03', '2027-03-04', 2)]
    });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-03').place, 'Palermo, Italy');
    assert.deepEqual(tripDestinations(plan), ['Palermo, Italy']);
});

test('stops and lodging in the start location town still count', () => {
    // "Start Location" used as the first place visited, not home.
    const trip = { ...roundTrip, start_location: 'Rome, Metropolitan City of Rome Capital, Italy', end_location: 'Florence, Italy' };
    const plan = buildTripPlan(trip, {
        stops: [stop('Rome, Metropolitan City of Rome Capital, Italy', '2027-03-01', '2027-03-04', 1)],
        bookings: [lodging('2027-03-04', '2027-03-06', 'Via Roma 1, 00184 Roma RM, Italy')]
    });
    assert.equal(destinationDetailForDay(plan, '2027-03-02').source, 'stop');
    assert.equal(destinationDetailForDay(plan, '2027-03-04').source, 'lodging');
    assert.equal(destinationDetailForDay(plan, '2027-03-07').place, destinationDetailForDay(plan, '2027-03-05').place);
});

test('a stop is not dropped because its name contains the start town', () => {
    const trip = { ...roundTrip, start_location: 'New York, NY, USA' };
    const plan = buildTripPlan(trip, { stops: [stop('York, UK', '2027-03-01', '2027-03-08')] });
    assert.equal(destinationForDay(plan, '2027-03-03'), 'York, UK');
});
