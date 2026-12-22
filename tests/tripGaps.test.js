const test = require('node:test');
const assert = require('node:assert/strict');
const { findTripGaps, gapTouchesDate, cityOf, searchLabel, samePlace } = require('../controllers/tripGaps');

const trip = {
    trip_id: 1,
    start_date: '2027-03-01',
    end_date: '2027-03-07',
    start_location: 'New York, NY, USA',
    end_location: 'Palermo, Italy'
};

const lodging = (start, end, location) => ({ accommodation_type: 'Lodging', vendor_name: 'Hotel', start_date: start, end_date: end, location });
const transport = (start, from, to, end = null) => ({ accommodation_type: 'Transportation', vendor_name: 'Air', start_date: start, end_date: end, start_location: from, end_location: to });

test('cityOf steps over a region to the town', () => {
    const cases = {
        'Hikone, Shiga, Japan': 'Hikone', 'Naha, Okinawa, Japan': 'Naha',
        '1-1 Konkicho, Hikone, Shiga 522-0061, Japan': 'Hikone',
        'Palermo, Sicily, Italy': 'Palermo', 'Mondello, Palermo, PA, Sicily, Italy': 'Palermo',
        'Medellín, Medellin, Antioquia, Colombia': 'Medellin',
        'Austin, Texas, USA': 'Austin', 'Long Beach, California, USA': 'Long Beach',
        'Paris, Île-de-France, France': 'Paris', 'Ubud, Gianyar Regency, Bali, Indonesia': 'Ubud',
        'San Vito Lo Capo, Free municipal consortium of Trapani, Italy': 'San Vito Lo Capo',
        // A region that is also a city stays the city.
        'Kinkaku-ji, Kyoto, Japan': 'Kyoto', 'Central Park, New York, USA': 'New York',
        'Frogner, Oslo, Norway': 'Oslo',
        // With no town to be found, the region is the best there is.
        'Churaumi Aquarium, Okinawa, Japan': 'Okinawa', '12 Main St, Texas, USA': 'Texas', 'Okinawa, Japan': 'Okinawa'
    };
    for (const [place, town] of Object.entries(cases)) assert.equal(cityOf(place), town, place);
    assert.equal(searchLabel('Hikone, Shiga, Japan'), 'Hikone, Japan');
    assert.ok(samePlace('Naha, Okinawa, Japan', 'Okinawa'));
});

test('cityOf pulls the town out of common address shapes', () => {
    assert.equal(cityOf('Via Roma 1, 98039 Taormina ME, Italy'), 'Taormina');
    assert.equal(cityOf('123 Main St, Austin, TX 78701, USA'), 'Austin');
    assert.equal(cityOf('Rome, Italy'), 'Rome');
    assert.equal(cityOf('NYC'), 'NYC');
    // Google city suggestions put a named region between town and country.
    assert.equal(cityOf('Rome, Metropolitan City of Rome Capital, Italy'), 'Rome');
    assert.equal(searchLabel('Siena, Province of Siena, Italy'), 'Siena, Italy');
    assert.equal(cityOf('Austin, Travis County, TX, USA'), 'Austin');
    assert.equal(searchLabel('Via Roma 1, 98039 Taormina ME, Italy'), 'Taormina, Italy');
});

test('samePlace treats two hotels in one town as the same place', () => {
    assert.ok(samePlace('Via Roma 1, 98039 Taormina ME, Italy', 'Corso Umberto 5, 98039 Taormina ME, Italy'));
    assert.ok(samePlace('Palermo', 'Piazza Pretoria, 90133 Palermo PA, Italy'));
    assert.ok(!samePlace('Palermo, Italy', 'Taormina, Italy'));
    assert.ok(samePlace(null, 'Taormina, Italy'));
});

test('a fully booked trip has no gaps', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-04', 'Palermo, Italy'),
        transport('2027-03-04', 'Palermo, Italy', 'Taormina, Italy'),
        lodging('2027-03-04', '2027-03-07', 'Taormina, Italy'),
        transport('2027-03-07', 'Taormina, Italy', 'New York, NY, USA')
    ]);
    assert.equal(gaps.count, 0);
});

test('uncovered nights are grouped into one lodging gap', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-03', 'Palermo, Italy'),
        lodging('2027-03-05', '2027-03-07', 'Palermo, Italy'),
        transport('2027-03-07', 'Palermo, Italy', 'JFK')
    ]);
    assert.equal(gaps.transport.length, 0);
    assert.equal(gaps.lodging.length, 1);
    assert.equal(gaps.lodging[0].checkIn, '2027-03-03');
    assert.equal(gaps.lodging[0].checkOut, '2027-03-05');
    assert.equal(gaps.lodging[0].nights, 2);
    assert.equal(gaps.lodging[0].place, 'Palermo, Italy');
});

test('a move between towns with no transport booked is flagged', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-04', 'Palermo, Italy'),
        lodging('2027-03-04', '2027-03-07', 'Taormina, Italy'),
        transport('2027-03-07', 'Taormina, Italy', 'JFK')
    ]);
    assert.equal(gaps.lodging.length, 0);
    assert.equal(gaps.transport.length, 1);
    assert.equal(gaps.transport[0].leg, 'between');
    assert.equal(gaps.transport[0].fromPlace, 'Palermo, Italy');
    assert.equal(gaps.transport[0].toPlace, 'Taormina, Italy');
    assert.equal(gaps.transport[0].date, '2027-03-04');
});

test('an itinerary Travel entry counts as transport', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-04', 'Palermo, Italy'),
        lodging('2027-03-04', '2027-03-07', 'Taormina, Italy'),
        transport('2027-03-07', 'Taormina, Italy', 'JFK')
    ], [{ activity_type: 'Travel', activity_date: new Date(2027, 2, 4), location: 'Palermo Centrale' }]);
    assert.equal(gaps.count, 0);
});

test('an empty trip needs getting there, every night, and getting home', () => {
    const gaps = findTripGaps(trip, []);
    assert.equal(gaps.lodging.length, 1);
    assert.equal(gaps.lodging[0].nights, 6);
    assert.deepEqual(gaps.transport.map(g => g.leg), ['outbound', 'return']);
});

test('an overnight train covers the night it runs', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-03', 'Palermo, Italy'),
        transport('2027-03-03', 'Palermo, Italy', 'Palermo, Italy', '2027-03-04'),
        lodging('2027-03-04', '2027-03-07', 'Palermo, Italy'),
        transport('2027-03-07', 'Palermo, Italy', 'JFK')
    ]);
    assert.equal(gaps.count, 0);
});

test('a round-trip flight booking does not cover the nights between its legs', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'New York, NY, USA', 'Palermo, Italy', '2027-03-07')
    ]);
    assert.equal(gaps.lodging.length, 1);
    assert.equal(gaps.lodging[0].checkIn, '2027-03-01');
    assert.equal(gaps.lodging[0].checkOut, '2027-03-07');
    assert.ok(gapTouchesDate(gaps.lodging[0], '2027-03-04'));
});

test('a long transport range does not mark the days in between as travel days', () => {
    const gaps = findTripGaps(trip, [
        transport('2027-03-01', 'New York, NY, USA', 'Palermo, Italy', '2027-03-07'),
        lodging('2027-03-01', '2027-03-03', 'Palermo, Italy'),
        lodging('2027-03-04', '2027-03-07', 'Taormina, Italy')
    ]);
    assert.deepEqual(gaps.transport.map(g => g.leg), ['between']);
});

test('trips without dates produce no gaps', () => {
    assert.equal(findTripGaps({ ...trip, start_date: null }, []).count, 0);
});

test('gapTouchesDate matches the days a gap spans', () => {
    const [gap] = findTripGaps(trip, [
        transport('2027-03-01', 'JFK', 'Palermo, Italy'),
        lodging('2027-03-01', '2027-03-03', 'Palermo, Italy'),
        lodging('2027-03-05', '2027-03-07', 'Palermo, Italy'),
        transport('2027-03-07', 'Palermo, Italy', 'JFK')
    ]).lodging;
    assert.ok(gapTouchesDate(gap, '2027-03-03'));
    assert.ok(gapTouchesDate(gap, '2027-03-04'));
    assert.ok(!gapTouchesDate(gap, '2027-03-05'));
});

test('with only stops, lodging gaps split by town and moves between stops are flagged', () => {
    const roundTrip = { ...trip, end_location: 'New York, NY, USA' };
    const stops = [
        { place: 'Palermo, Italy', arrive_date: '2027-03-01', leave_date: '2027-03-04' },
        { place: 'Taormina, Italy', arrive_date: '2027-03-04', leave_date: null }
    ];
    const placeForDay = (ymd) => (ymd < '2027-03-04' ? 'Palermo, Italy' : 'Taormina, Italy');
    const gaps = findTripGaps(roundTrip, [], [], { stops, stopOnDay: placeForDay, placeForDay });
    assert.deepEqual(gaps.lodging.map(g => [g.checkIn, g.checkOut, g.place]), [
        ['2027-03-01', '2027-03-04', 'Palermo, Italy'],
        ['2027-03-04', '2027-03-07', 'Taormina, Italy']
    ]);
    assert.deepEqual(gaps.transport.map(g => [g.leg, g.fromPlace, g.toPlace]), [
        ['outbound', 'New York, USA', 'Palermo, Italy'],
        ['between', 'Palermo, Italy', 'Taormina, Italy'],
        ['return', 'Taormina, Italy', 'New York, USA']
    ]);
});

test('a one-night change inside a stop reads as a trip there and back', () => {
    const roundTrip = { ...trip, end_location: 'New York, NY, USA' };
    const stopOnDay = (ymd) => (ymd === '2027-03-03' ? 'Siracusa, Italy' : 'Taormina, Italy');
    const gaps = findTripGaps(roundTrip, [], [], { stopOnDay, placeForDay: stopOnDay });
    assert.deepEqual(gaps.transport.filter(g => g.leg === 'between').map(g => [g.fromPlace, g.toPlace]), [
        ['Taormina, Italy', 'Siracusa, Italy'],
        ['Siracusa, Italy', 'Taormina, Italy']
    ]);
});
