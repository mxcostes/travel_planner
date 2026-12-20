const test = require('node:test');
const assert = require('node:assert/strict');
const { timeOf, detailValues, withDetails } = require('../controllers/bookingDetails');
const { bookingOrigin, itemOrigin } = require('../controllers/origins');
const { bookingTimes } = require('../controllers/bookingsView');
const { findBookingDuplicates } = require('../controllers/importDuplicates');
const { buildTripPlan, daysInPlace } = require('../controllers/destinations');

const flight = { accommodation_type: 'Transportation', vendor_name: 'TAP', start_date: '2027-03-12', end_date: null };

test('times are kept only when they are a time of day', () => {
    assert.deepEqual(['9:05', '21:35:00', '', null, '25:00', 'noon'].map(timeOf), ['09:05', '21:35', null, null, null, null]);
    assert.deepEqual(detailValues({ start_time: '', notes: '  Seat 4A ' }), { start_time: null, end_time: null, travel_number: null, phone: null, notes: 'Seat 4A' });
});

test("a flight's times come from its legs when the booking has none", () => {
    const legs = [
        { activity_type: 'Travel', activity_name: 'TP 216', activity_date: '2027-03-12', start_time: '21:35', arrival_date: '2027-03-13', arrival_time: '08:50' },
        { activity_type: 'Travel', activity_name: 'Arrive in Lisbon', activity_date: '2027-03-13', start_time: '08:50' }
    ];
    const out = withDetails(flight, legs);
    assert.deepEqual([out.start_time, out.end_date, out.end_time], ['21:35', '2027-03-13', '08:50']);
    // A round trip ends when the flight home lands, not the first one.
    const round = withDetails({ ...flight, end_date: '2027-03-20' }, [...legs,
        { activity_type: 'Travel', activity_name: 'TP 217', activity_date: '2027-03-20', start_time: '17:00', arrival_time: '19:40' }]);
    assert.deepEqual([round.start_time, round.end_date, round.end_time], ['21:35', '2027-03-20', '19:40']);
    // What the booking says itself wins.
    assert.equal(withDetails({ ...flight, start_time: '22:00' }, legs).start_time, '22:00');
});

test("a stay's times are its check-in and check-out", () => {
    const out = withDetails({ accommodation_type: 'Lodging', check_in_time: '15:00', check_out_time: '11:00' });
    assert.deepEqual([out.start_time, out.end_time], ['15:00', '11:00']);
});

test('bookingTimes words the times for the type', () => {
    assert.deepEqual(bookingTimes({ ...flight, start_time: '21:35:00', end_time: '08:50:00' }, 'Sat, Mar 13'), ['leaves 9:35 PM', 'arrives Sat, Mar 13, 8:50 AM']);
    assert.deepEqual(bookingTimes({ accommodation_type: 'Lodging', start_time: '15:00' }, 'Wed, Mar 17'), ['check-in 3:00 PM', 'until Wed, Mar 17']);
    assert.deepEqual(bookingTimes({ accommodation_type: 'Food', start_time: '19:30', end_time: '21:00' }), ['7:30 PM to 9:00 PM']);
    assert.deepEqual(bookingTimes(flight), []);
});

test('a schedule change shows as a changed time', () => {
    const saved = { ...flight, booking_id: 1, confirmation_number: 'TP8K2Q', start_time: '21:35:00' };
    const [match] = findBookingDuplicates({ ...flight, confirmation_number: 'TP8K2Q', start_time: '22:10' }, [saved]);
    assert.deepEqual(match.diff.filter((d) => d.changed && d.incoming).map((d) => [d.field, d.saved, d.incoming]), [['start_time', '21:35', '22:10']]);
});

test('a booking says where it came from', () => {
    const uploaded_at = '2026-11-02';
    assert.equal(bookingOrigin({ created_via: 'pdf', source_name: 'tap.pdf', uploaded_at, added_by_username: 'maya' }), 'From PDF tap.pdf · added Nov 2, 2026 by maya');
    assert.equal(bookingOrigin({ created_via: 'manual', uploaded_at, updated_via: 'email', updated_source_name: 'Your flight changed', updated_from_at: '2026-11-09' }),
        'Entered by hand · added Nov 2, 2026 · updated Nov 9, 2026 from email “Your flight changed”');
    const email = { created_via: 'email', source_name: 'Your stay', source_sender: 'a@example.com', uploaded_at };
    assert.equal(bookingOrigin(email), 'From email “Your stay” sent by a@example.com · added Nov 2, 2026');
    assert.equal(bookingOrigin(email, { showPeople: false }), 'From email “Your stay” · added Nov 2, 2026');
    assert.equal(bookingOrigin({ uploaded_at }), 'Added Nov 2, 2026');
});

test('an item says which booking or import it came from, and nothing when typed in', () => {
    const bookings = [{ booking_id: 4, vendor_name: 'TAP' }];
    assert.deepEqual(itemOrigin({ created_via: 'booking', booking_id: 4 }, bookings), { text: 'From TAP', bookingId: 4 });
    assert.deepEqual(itemOrigin({ created_via: 'booking', booking_id: 9 }, bookings), { text: "From a booking that's been deleted", bookingId: null });
    assert.equal(itemOrigin({ created_via: 'plan' }).text, 'From an imported plan');
    assert.equal(itemOrigin({ created_via: 'manual' }), null);
    assert.equal(itemOrigin({}), null);
});

test('daysInPlace gives each run of days in a town', () => {
    const plan = buildTripPlan({ start_date: '2027-03-01', end_date: '2027-03-06', start_location: 'Boston, MA, USA', end_location: 'Boston, MA, USA' }, {
        stops: [{ place: 'Rome, Italy', arrive_date: '2027-03-01', leave_date: '2027-03-03', stop_id: 1 }, { place: 'Siena, Italy', arrive_date: '2027-03-03', leave_date: '2027-03-04', stop_id: 2 },
            { place: 'Rome, Italy', arrive_date: '2027-03-04', leave_date: '2027-03-06', stop_id: 3 }],
        itinerary: [{ activity_date: '2027-03-02', location: 'Villa Adriana, Tivoli, Italy' }]
    });
    assert.deepEqual(daysInPlace(plan, 'Tivoli, Italy'), [{ from: '2027-03-02', to: '2027-03-02' }]); // a day trip
    assert.deepEqual(daysInPlace(plan, 'Rome, Italy'), [{ from: '2027-03-01', to: '2027-03-02' }, { from: '2027-03-04', to: '2027-03-05' }]);
    assert.deepEqual(daysInPlace(plan, 'Oslo, Norway'), []);
});
