const test = require('node:test');
const assert = require('node:assert/strict');
const { printDays } = require('../controllers/tripPrint');

const trip = { start_date: '2027-03-12', end_date: '2027-03-14', unscheduled: false };
const names = (day) => day.lines.map((line) => [line.time, line.name]);

test('activities, bookings and check-ins share one timeline, by time', () => {
    const activities = [
        { activity_id: 1, activity_name: 'Dinner', activity_date: '2027-03-13', start_time: '19:00:00' },
        { activity_id: 2, activity_name: 'Wander', activity_date: '2027-03-13' }
    ];
    const bookings = [
        { booking_id: 1, accommodation_type: 'Transportation', vendor_name: 'TAP', start_date: '2027-03-12', end_date: '2027-03-13', start_time: '21:35:00', end_time: '08:50:00', start_location: 'Boston', end_location: 'Lisbon', travel_number: 'TP 216' },
        { booking_id: 2, accommodation_type: 'Lodging', vendor_name: 'Casa', start_date: '2027-03-13', end_date: '2027-03-14', start_time: '15:00:00', end_time: null }
    ];
    const days = printDays(trip, activities, bookings);
    assert.equal(days.length, 3);
    assert.deepEqual(names(days[0]), [['9:35 PM', 'TAP']]);
    assert.equal(days[0].lines[0].where, 'Boston to Lisbon');
    assert.deepEqual(names(days[1]), [['8:50 AM', 'Arrive: TAP'], ['3:00 PM', 'Check in at Casa'], ['7:00 PM', 'Dinner'], [null, 'Wander']]);
    assert.deepEqual(names(days[2]), [[null, 'Check out of Casa']]);
});

test('a booking already on the itinerary is not listed twice', () => {
    const activities = [{ activity_name: 'Sintra day trip', activity_date: '2027-03-12', start_time: '09:00', booking_id: 3 }];
    const bookings = [{ booking_id: 3, accommodation_type: 'Activity', vendor_name: 'Sintra Tours', start_date: '2027-03-12' }];
    assert.deepEqual(names(printDays(trip, activities, bookings)[0]), [['9:00 AM', 'Sintra day trip']]);

    const typedIn = [{ activity_name: 'Flight TP216 / TP 216 to Lisbon', activity_date: '2027-03-12' }, { activity_name: 'Dinner at Taberna do Bairro', activity_date: '2027-03-12' }];
    const booked = (vendor_name, travel_number) => ({ booking_id: 9, accommodation_type: 'Activity', vendor_name, travel_number, start_date: '2027-03-12' });
    assert.equal(printDays(trip, typedIn, [booked('TAP', 'TP 216'), booked('Taberna do Bairro')])[0].lines.length, 2);
    assert.equal(printDays(trip, typedIn, [booked('Taberna'), booked('Bairro Alto Tour'), booked('TAP', 'TP 21')])[0].lines.length, 4);
});

test('activities outside the trip, or on no day, are still there', () => {
    const activities = [{ activity_name: 'Pack', activity_date: '2027-03-10' }, { activity_name: 'Someday' }];
    const days = printDays(trip, activities, []);
    assert.equal(days[0].label, 'Wednesday, March 10, 2027');
    assert.equal(days.length, 5);
    assert.deepEqual([days[4].label, days[4].lines[0].name], ['Not on a day yet', 'Someday']);
});

test('a trip with no dates goes by day number', () => {
    const days = printDays({ unscheduled: true, trip_length: 2 }, [{ activity_name: 'Hike', day_number: 3 }], []);
    assert.deepEqual(days.map((day) => [day.label, day.lines.length]), [['Day 1', 0], ['Day 2', 0], ['Day 3', 1]]);
});

test('leaving and returning to the lodging print when the trip shows them', () => {
    const stay = [{ booking_id: 2, accommodation_type: 'Lodging', vendor_name: 'Casa', start_date: '2027-03-12', end_date: '2027-03-14' }];
    const activities = [{ activity_name: 'Museum', activity_date: '2027-03-13', start_time: '10:00' }];
    assert.deepEqual(names(printDays({ ...trip, lodging_trips: 1 }, activities, stay)[1]), [[null, 'Leave Casa'], ['10:00 AM', 'Museum'], [null, 'Return to Casa']]);
    assert.deepEqual(names(printDays(trip, activities, stay)[1]), [['10:00 AM', 'Museum']]);
    // A day turned off on its own.
    assert.deepEqual(names(printDays({ ...trip, lodging_trips: 1 }, activities, stay, undefined, { '2027-03-13': false })[1]), [['10:00 AM', 'Museum']]);
});
