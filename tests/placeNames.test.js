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
    assert.deepEqual(distinctTowns([guess('Lisbon (LIS)')]), ['Lisbon']);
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
