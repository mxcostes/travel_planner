const test = require('node:test');
const assert = require('node:assert/strict');
const { lodgingPlace, withStaySegments } = require('../controllers/lodgingSegments');
const { buildTripPlan, destinationDetailForDay } = require('../controllers/destinations');
const { findTripGaps, dayToYmd } = require('../controllers/tripGaps');

const hotel = {
    accommodation_type: 'Lodging',
    vendor_name: 'Hotel Roma',
    start_date: '2027-03-02',
    end_date: '2027-03-05',
    location: 'Via Roma 1, 00184 Roma RM, Italy',
    check_in_time: '15:00',
    check_out_time: '11:00'
};

test('a stay gets check-in and check-out items on its first and last day', () => {
    assert.deepEqual(withStaySegments(hotel, []).map(s => [s.activity_name, s.activity_date, s.start_time, s.location]), [
        ['Check in at Hotel Roma', '2027-03-02', '15:00', hotel.location],
        ['Check out of Hotel Roma', '2027-03-05', '11:00', hotel.location]
    ]);
});

test('check-in/out items the document already listed are not added twice', () => {
    const doc = [{ activity_type: 'Activity', activity_name: 'Hotel check-in', activity_date: '2027-03-02' }];
    const names = withStaySegments(hotel, doc).map(s => s.activity_name);
    assert.deepEqual(names, ['Hotel check-in', 'Check out of Hotel Roma']);
});

test('only stays get them, and a stay with no end date gets just the check-in', () => {
    assert.deepEqual(withStaySegments({ ...hotel, accommodation_type: 'Transportation' }, []), []);
    const oneDay = withStaySegments({ ...hotel, end_date: null, check_in_time: null }, []);
    assert.deepEqual(oneDay.map(s => [s.activity_name, s.start_time]), [['Check in at Hotel Roma', null]]);
});

test('a stay\'s place is read from location, else start or end location', () => {
    assert.equal(lodgingPlace(hotel), hotel.location);
    assert.equal(lodgingPlace({ location: '', start_location: 'Mondello, Palermo, PA, Italy' }), 'Mondello, Palermo, PA, Italy');
    assert.equal(lodgingPlace({ location: 'undefined', start_location: '', end_location: 'Palermo, Italy' }), 'Palermo, Italy');
    assert.equal(lodgingPlace({ location: '' }), null);
});

test('a stay with its address in start_location still counts as where they sleep', () => {
    const trip = { trip_id: 1, start_date: '2027-03-01', end_date: '2027-03-08', start_location: 'New York, NY, USA', end_location: 'New York, NY, USA' };
    const stay = { ...hotel, location: '', start_location: 'Mondello, Palermo, PA, Italy' };
    const plan = buildTripPlan(trip, { bookings: [stay] });
    assert.deepEqual(destinationDetailForDay(plan, '2027-03-03'), { place: 'Palermo, Italy', source: 'lodging' });
    // Nights 2-4 are booked; only the 1st and the 5th-7th still need a bed.
    const gaps = findTripGaps(trip, [stay]).lodging.map(g => [dayToYmd(g.startDay), dayToYmd(g.endDay), g.place]);
    assert.deepEqual(gaps, [['2027-03-01', '2027-03-01', 'Palermo, Italy'], ['2027-03-05', '2027-03-07', 'Palermo, Italy']]);
});

test('saving a scanned stay fills its place and offers check-in/out items for review', async () => {
    // Stand-in for config/db: record the INSERT instead of running it.
    const dbPath = require.resolve('../config/db');
    const savePath = require.resolve('../controllers/bookingSave');
    const calls = [];
    const realDb = require.cache[dbPath];
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { query: async (sql, params) => { calls.push({ sql, params }); return [{ insertId: 42, affectedRows: 1 }]; } } };
    delete require.cache[savePath];
    try {
        const { insertBookingFromFields } = require('../controllers/bookingSave');
        const extracted = { booking: { ...hotel, location: null, start_location: 'Mondello, Palermo, PA, Italy' }, itinerary_segments: [], expense_items: [] };
        const result = await insertBookingFromFields(7, {
            accommodation_type: 'Lodging', vendor_name: 'Hotel Roma', start_date: '2027-03-02', end_date: '2027-03-06',
            location: '', start_location: 'Mondello, Palermo, PA, Italy', end_location: '', extracted_data: JSON.stringify(extracted)
        });
        assert.deepEqual(result, { bookingId: 42, hasExtras: true, replaced: false });
        const params = calls[0].params;
        assert.equal(params[5], 'Mondello, Palermo, PA, Italy'); // location
        const saved = JSON.parse(params[params.length - 1]);
        // The dates as reviewed (checking out the 6th, not the document's 5th), with the document's times.
        assert.deepEqual(saved.itinerary_segments.map(s => [s.activity_name, s.activity_date, s.start_time]), [
            ['Check in at Hotel Roma', '2027-03-02', '15:00'],
            ['Check out of Hotel Roma', '2027-03-06', '11:00']
        ]);
    } finally {
        if (realDb) require.cache[dbPath] = realDb; else delete require.cache[dbPath];
        delete require.cache[savePath];
    }
});
