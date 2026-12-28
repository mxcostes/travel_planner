const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCoords, shortTime, mapStops, bookingPlace, mapBookings, dayRoute, jsonForScript } = require('../controllers/dayMap');

test('parseCoords keeps valid coordinates and a place id', () => {
    assert.deepEqual(
        parseCoords({ lat: '41.8902102', lng: '12.4922309', place_id: 'ChIJrRMgU7ZhLxMRxAOFkC7I8Sg' }),
        { lat: 41.89021, lng: 12.492231, place_id: 'ChIJrRMgU7ZhLxMRxAOFkC7I8Sg' }
    );
});

test('parseCoords needs both numbers, in range', () => {
    assert.equal(parseCoords({ lat: '41.9', lng: '' }), null);
    assert.equal(parseCoords({ lat: 'abc', lng: '12' }), null);
    assert.equal(parseCoords({ lat: '91', lng: '12' }), null);
    assert.equal(parseCoords({ lat: '10', lng: '-181' }), null);
    assert.equal(parseCoords({}), null);
});

test('parseCoords drops a malformed place id but keeps the point', () => {
    assert.deepEqual(parseCoords({ lat: 0, lng: 0, place_id: 'bad id"><' }), { lat: 0, lng: 0, place_id: null });
});

test('shortTime trims seconds', () => {
    assert.equal(shortTime('09:30:00'), '09:30');
    assert.equal(shortTime('9:05'), '09:05');
    assert.equal(shortTime(null), null);
});

test('mapStops keeps located items in time order, untimed last', () => {
    const stops = mapStops([
        { activity_id: 1, activity_name: 'Lunch', start_time: '13:00:00', location: 'Trattoria' },
        { activity_id: 2, activity_name: 'No place', start_time: '08:00:00', location: '  ' },
        { activity_id: 3, activity_name: 'Whenever', start_time: null, location: 'Park' },
        { activity_id: 4, activity_name: 'Colosseum', start_time: '09:00:00', location: 'Colosseum', lat: '41.890210', lng: '12.492231', place_id: 'abc' }
    ]);
    assert.deepEqual(stops.map(s => s.id), [4, 1, 3]);
    assert.deepEqual(stops[0], {
        id: 4, number: 1, name: 'Colosseum', type: null, time: '09:00', location: 'Colosseum',
        lat: 41.89021, lng: 12.492231, placeId: 'abc'
    });
    assert.equal(stops[1].lat, null);
    assert.deepEqual(stops.map(s => s.number), [1, 2, 3], 'numbered down the list, skipping the one with no place');
});

test('jsonForScript cannot close the script element', () => {
    const out = jsonForScript({ name: '</script><script>alert(1)</script>' });
    assert.ok(!out.includes('<'));
    assert.deepEqual(JSON.parse(out), { name: '</script><script>alert(1)</script>' });
});

test('mapBookings gives stays, activities and food with a place an icon, and transport none', () => {
    const pins = mapBookings([
        { booking_id: 1, accommodation_type: 'Transportation', vendor_name: 'TAP', start_location: 'Boston', end_location: 'Lisbon' },
        { booking_id: 2, accommodation_type: 'Lodging', vendor_name: 'Casa', start_location: 'Rua da Saudade 14', formattedStartDate: 'Mar 13', formattedEndDate: 'Mar 17' },
        { booking_id: 3, accommodation_type: 'Activity', vendor_name: 'Tour', location: 'Sintra' },
        { booking_id: 4, accommodation_type: 'Food', vendor_name: 'Taberna', location: ' Rua 20 ' },
        { booking_id: 5, accommodation_type: 'Food', vendor_name: 'Nowhere', location: '' }
    ]);
    assert.deepEqual(pins.map((p) => [p.id, p.icon, p.location, p.when]), [
        ['booking-2', '🛏️', 'Rua da Saudade 14', 'Mar 13 - Mar 17'],
        ['booking-3', '🎟️', 'Sintra', ''],
        ['booking-4', '🍽️', 'Rua 20', '']
    ]);
    assert.equal(bookingPlace(undefined), null);
});

test('mapBookings drops saved coordinates once the address has changed', () => {
    const booking = { booking_id: 1, accommodation_type: 'Food', vendor_name: 'T', location: 'New street', lat: '38.7', lng: '-9.1', place_id: 'p', located_for: 'Old street' };
    assert.equal(mapBookings([booking])[0].lat, null);
    const [pin] = mapBookings([{ ...booking, located_for: 'New street' }]);
    assert.deepEqual([pin.lat, pin.lng, pin.placeId], [38.7, -9.1, 'p']);
});

test('dayRoute goes through the day in order, stays by their booking pin', () => {
    assert.deepEqual(dayRoute([
        { stay: { kind: 'leave', booking_id: 5, time: null } },
        { activity: { activity_id: 1, start_time: '10:00:00', duration: '01:30:00' } },
        { activity: { activity_id: 2, start_time: '23:00:00', duration: '02:00:00' } },
        { activity: { activity_id: 3, start_time: null, duration: '01:00:00' } }
    ]), [
        { id: 'leave-5', kind: 'leave', booking: 'booking-5', time: null },
        { id: 1, time: '10:00', ends: '11:30' },
        { id: 2, time: '23:00', ends: '01:00' },
        { id: 3, time: null, ends: null }
    ]);
});
