const test = require('node:test');
const assert = require('node:assert/strict');
const { townKey, distinctTowns } = require('../controllers/placeNames');
const { buildTripPlan, tripDestinations } = require('../controllers/destinations');

const sure = (place) => ({ place, known: true });
const guess = (place) => ({ place, known: false });

test('townKey is equal for one town written different ways', () => {
    ['Lisbon (LIS)', 'Lisbon Airport', 'lisbon', 'Lisboa, Portugal', 'Rua Augusta 12, 1100-048 Lisboa, Portugal']
        .forEach((place) => assert.equal(townKey(place), 'lisbon', place));
    assert.equal(townKey('São Paulo, Brazil'), townKey('Sao Paulo'));
    assert.equal(townKey('NYC'), townKey('New York, NY, USA'));
    assert.notEqual(townKey('Porto, Portugal'), townKey('Vila Nova de Gaia, Portugal'));
});

test('distinctTowns lists a town once, by its clearest name, where it first came up', () => {
    assert.deepEqual(
        distinctTowns([guess('Lisbon (LIS)'), sure('Sintra'), sure('Lisbon, Portugal'), guess('Sintra, Portugal'), guess('Lisboa, Portugal')]),
        ['Lisbon, Portugal', 'Sintra']
    );
    assert.deepEqual(distinctTowns([guess('Lisbon (LIS)')]), ['Lisbon, Portugal']);
});

test('distinctTowns puts spots and airports under a town the trip stays in', () => {
    assert.deepEqual(distinctTowns([guess('London Heathrow (LHR)'), sure('London, UK'), guess('Tate Modern, London')]), ['London, UK']);
});

test('distinctTowns keeps different towns apart', () => {
    assert.deepEqual(distinctTowns([sure('New York, NY, USA'), guess('Buffalo, New York')]), ['New York, USA', 'Buffalo, New York']);
    assert.deepEqual(distinctTowns([sure('Porto, Portugal'), guess('Porto Covo, Portugal')]), ['Porto, Portugal', 'Porto Covo, Portugal']);
});

test('tripDestinations has each town once across stops, stays, flights and activities', () => {
    const trip = { trip_id: 1, start_date: '2027-03-12', end_date: '2027-03-20', start_location: 'Boston, MA, USA', end_location: 'Boston, MA, USA' };
    const plan = buildTripPlan(trip, {
        stops: [{ place: 'Lisbon, Portugal', arrive_date: '2027-03-13', leave_date: '2027-03-17', stop_id: 1 }],
        bookings: [
            { accommodation_type: 'Transportation', start_date: '2027-03-12', end_date: '2027-03-12', end_location: 'Lisbon (LIS)' },
            { accommodation_type: 'Lodging', start_date: '2027-03-13', end_date: '2027-03-17', location: 'Rua Augusta 12, 1100-048 Lisboa, Portugal' }
        ],
        itinerary: [{ activity_date: '2027-03-14', location: 'Belém Tower, Lisbon' }, { activity_date: '2027-03-15', location: 'Sintra, Portugal' }]
    });
    assert.deepEqual(tripDestinations(plan), ['Lisbon, Portugal', 'Sintra, Portugal']);
});

test('airline names for an airport are the city it serves', () => {
    assert.equal(townKey('JAX'), 'jacksonville');
    assert.equal(townKey('Newark, NJ/New York, NY, US (EWR - Liberty)'), 'new york');
    assert.equal(townKey('Newark, NJ/New York, US'), 'new york');
    assert.equal(townKey('Sarasota/Bradenton, FL, US (SRQ)'), 'sarasota');
    assert.deepEqual(distinctTowns([guess('Sarasota/Bradenton, FL, US'), guess('JAX')]), ['Sarasota, USA', 'Jacksonville, USA']);
    // The second town of the pair, when that's the one being visited.
    assert.deepEqual(distinctTowns([sure('Bradenton, FL, USA'), guess('Sarasota/Bradenton, FL, US')]), ['Bradenton, USA']);
});

test('a street address with no comma before the town is that town', () => {
    assert.equal(townKey('3500 Ocean Dr Vero Beach, FL 32963'), 'vero beach');
    assert.equal(townKey('3500 Ocean Dr Vero Beach'), 'vero beach');
    assert.equal(townKey('1 Main St Suite 4, Austin, TX 78701, USA'), 'austin');
    assert.equal(townKey('75007 Paris, France'), 'paris');
});

test("the reported Florida trip lists each town once, without home or airports passed through", () => {
    const trip = { trip_id: 1, start_date: '2027-01-02', end_date: '2027-01-12', start_location: 'New York, NY, USA', end_location: 'Miami, FL, USA' };
    const fly = (date, end_location) => ({ accommodation_type: 'Transportation', start_date: date, end_location });
    const stay = (start_date, end_date, location) => ({ accommodation_type: 'Lodging', start_date, end_date, location });
    const plan = buildTripPlan(trip, {
        stops: [{ place: 'Miami, FL, USA', arrive_date: '2027-01-02', leave_date: '2027-01-04', stop_id: 1 }],
        bookings: [
            stay('2027-01-04', '2027-01-07', '1 Bay St, Jacksonville, FL 32202, USA'), fly('2027-01-05', 'Boston, MA, US (BOS)'), fly('2027-01-06', 'JAX'),
            stay('2027-01-07', '2027-01-09', '3500 Ocean Dr, Vero Beach, FL 32963, USA'), stay('2027-01-09', '2027-01-12', '2 Gulf Rd, Sarasota, FL 34236, USA'),
            fly('2027-01-12', 'Newark, NJ/New York, NY, US (EWR)')
        ],
        itinerary: [{ activity_date: '2027-01-08', location: '3500 Ocean Dr Vero Beach' }, { activity_date: '2027-01-12', location: 'Sarasota/Bradenton, FL, US (SRQ)' }]
    });
    assert.deepEqual(tripDestinations(plan), ['Miami, USA', 'Jacksonville, USA', 'Vero Beach, USA', 'Sarasota, USA']);
});

test('an airport on its own still counts when nothing says otherwise', () => {
    const trip = { trip_id: 1, start_date: '2027-01-02', end_date: '2027-01-12', start_location: 'New York, NY, USA', end_location: 'New York, NY, USA' };
    const plan = buildTripPlan(trip, { bookings: [{ accommodation_type: 'Transportation', start_date: '2027-01-02', end_location: 'Boston, MA, US (BOS)' }] });
    assert.deepEqual(tripDestinations(plan), ['Boston, USA']);
});
