const test = require('node:test');
const assert = require('node:assert/strict');
const { lodgingPlace, stayEventsForDay } = require('../controllers/lodgingSegments');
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

test('saving a scanned stay with its address in start_location fills in location', async () => {
    // Stand-in for config/db: record the INSERT instead of running it.
    const dbPath = require.resolve('../config/db');
    const savePath = require.resolve('../controllers/bookingSave');
    const calls = [];
    const realDb = require.cache[dbPath];
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { query: async (sql, params) => { calls.push({ sql, params }); return [{ insertId: 42, affectedRows: 1 }]; } } };
    delete require.cache[savePath];
    try {
        const { insertBookingFromFields } = require('../controllers/bookingSave');
        const extracted = { booking: { ...hotel, location: null }, itinerary_segments: [], expense_items: [] };
        const result = await insertBookingFromFields(7, {
            accommodation_type: 'Lodging', vendor_name: 'Hotel Roma', start_date: '2027-03-02', end_date: '2027-03-06',
            location: '', start_location: 'Mondello, Palermo, PA, Italy', end_location: '', extracted_data: JSON.stringify(extracted)
        });
        assert.deepEqual(result, { bookingId: 42, hasExtras: false, replaced: false, replacedFile: null });
        assert.equal(calls[0].params[5], 'Mondello, Palermo, PA, Italy'); // location
    } finally {
        if (realDb) require.cache[dbPath] = realDb; else delete require.cache[dbPath];
        delete require.cache[savePath];
    }
});

test('a stay shows check-in on its first day and check-out on its last, from the booking', () => {
    const booking = {
        booking_id: 9, accommodation_type: 'Lodging', vendor_name: 'Beach Inn',
        // DATE columns arrive as local-midnight Dates.
        start_date: new Date(2027, 0, 6), end_date: new Date(2027, 0, 10), location: 'Miami Beach, FL, USA',
        extracted_data: { booking: { check_in_time: '16:00', check_out_time: '11:00' } }
    };
    assert.deepEqual(stayEventsForDay([booking], '2027-01-06'), [
        { kind: 'check-in', name: 'Check in at Beach Inn', time: '16:00', location: 'Miami Beach, FL, USA', booking_id: 9 }
    ]);
    assert.deepEqual(stayEventsForDay([booking], '2027-01-08'), []);
    assert.deepEqual(stayEventsForDay([booking], '2027-01-10').map(e => [e.kind, e.time]), [['check-out', '11:00']]);
    // A day with a check-in item already saved doesn't show a second one.
    assert.deepEqual(stayEventsForDay([booking], '2027-01-06', [{ activity_name: 'Hotel check-in' }]), []);
    // Moving from one stay to the next: check out first, then check in.
    const next = { ...booking, booking_id: 10, vendor_name: 'Keys Lodge', start_date: '2027-01-10', end_date: '2027-01-12', extracted_data: null };
    assert.deepEqual(stayEventsForDay([next, booking], '2027-01-10').map(e => e.name), ['Check out of Beach Inn', 'Check in at Keys Lodge']);
    assert.deepEqual(stayEventsForDay([{ ...booking, accommodation_type: 'Transportation' }], '2027-01-06'), []);
});
