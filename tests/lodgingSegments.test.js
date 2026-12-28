const test = require('node:test');
const assert = require('node:assert/strict');
const { lodgingPlace, stayEventsForDay, addLodgingTrips, loadLodgingDays, showsLodgingTrips, sameOnAllDays } = require('../controllers/lodgingSegments');
const { buildTripPlan, destinationDetailForDay } = require('../controllers/destinations');
const { findTripGaps, dayToYmd } = require('../controllers/tripGaps');
const { dayTimeline } = require('../controllers/itineraryView');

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

// The names on a day, with leaving and returning added.
const dayNames = (bookings, ymd, activities) => addLodgingTrips(dayTimeline(activities, stayEventsForDay(bookings, ymd, activities)), bookings, ymd)
    .map(({ activity, stay }) => (activity ? activity.activity_name : stay.name));
const roma = { booking_id: 1, accommodation_type: 'Lodging', vendor_name: 'Hotel Roma', start_date: '2027-03-02', end_date: '2027-03-05', location: 'Via Roma 1', start_time: '15:00', end_time: '11:00' };
const at = (activity_name, start_time = null, location = null) => ({ activity_name, start_time, location });

test('a day in the middle of a stay leaves the lodging and returns to it', () => {
    assert.deepEqual(dayNames([roma], '2027-03-03', [at('Museum', '10:00'), at('Walk')]), ['Leave Hotel Roma', 'Museum', 'Walk', 'Return to Hotel Roma']);
    assert.deepEqual(dayNames([roma], '2027-03-03', []), []);
    assert.deepEqual(dayNames([roma], '2027-03-08', [at('Museum')]), ['Museum']);
    assert.deepEqual(dayNames([{ ...roma, accommodation_type: 'Activity' }], '2027-03-03', [at('Museum')]), ['Museum']);
});

test('check-in and check-out count as arriving and leaving', () => {
    assert.deepEqual(dayNames([roma], '2027-03-02', [at('Lunch', '12:00')]), ['Lunch', 'Check in at Hotel Roma']);
    assert.deepEqual(dayNames([roma], '2027-03-02', [at('Dinner', '19:00')]), ['Check in at Hotel Roma', 'Dinner', 'Return to Hotel Roma']);
    assert.deepEqual(dayNames([roma], '2027-03-05', [at('Lunch', '12:00')]), ['Check out of Hotel Roma', 'Lunch']);
    // Out before the check-out time, so they come back for it.
    assert.deepEqual(dayNames([roma], '2027-03-05', [at('Market', '08:00'), at('Train', '13:00')]), ['Leave Hotel Roma', 'Market', 'Check out of Hotel Roma', 'Train']);
    assert.deepEqual(dayNames([roma], '2027-03-05', [at('Hotel checkout', '09:00'), at('Train', '13:00')]), ['Hotel checkout', 'Train']);
});

test('changing lodging, or a night away mid-stay, uses the right one at each end', () => {
    const milano = { ...roma, booking_id: 2, vendor_name: 'Casa Milano', start_date: '2027-03-05', end_date: '2027-03-07', location: 'Via Milano 2' };
    assert.deepEqual(dayNames([roma, milano], '2027-03-05', [at('Train', '12:00'), at('Dinner', '19:00')]),
        ['Check out of Hotel Roma', 'Train', 'Check in at Casa Milano', 'Dinner', 'Return to Casa Milano']);
    const away = { ...milano, start_date: '2027-03-03', end_date: '2027-03-04', start_time: null };
    assert.deepEqual(dayNames([roma, away], '2027-03-03', [at('Train', '12:00')]), ['Leave Hotel Roma', 'Train', 'Check in at Casa Milano']);
});

test('leaving and returning are not added twice', () => {
    assert.deepEqual(dayNames([roma], '2027-03-03', [at('Breakfast', '08:00', 'via roma 1'), at('Museum', '10:00'), at('Back to the hotel', '22:00')]),
        ['Breakfast', 'Museum', 'Back to the hotel']);
    assert.deepEqual(dayNames([roma], '2027-03-03', [at('Leave for Pompeii', '08:00')]), ['Leave Hotel Roma', 'Leave for Pompeii', 'Return to Hotel Roma']);
});

test('a day has its own lodging setting, else the trip\'s', async () => {
    const db = { query: async () => [[{ day: new Date(2027, 2, 3), shown: 0 }, { day: new Date(2027, 2, 9), shown: 1 }]] };
    const days = await loadLodgingDays(db, 1);
    assert.deepEqual(days, { '2027-03-03': false, '2027-03-09': true });
    const on = { lodging_trips: 1 }, off = { lodging_trips: 0 };
    assert.deepEqual([showsLodgingTrips(on, days, '2027-03-03'), showsLodgingTrips(on, days, '2027-03-04')], [false, true]);
    assert.deepEqual([showsLodgingTrips(off, days, '2027-03-09'), showsLodgingTrips(off, days, '2027-03-04')], [true, false]);
    assert.deepEqual([sameOnAllDays(off, {}), sameOnAllDays(on, { '2027-03-03': true }), sameOnAllDays(on, days)], [true, true, false]);
});
