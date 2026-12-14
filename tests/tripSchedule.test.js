const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../controllers/tripSchedule');

test('isUnscheduled: a trip missing either date is unscheduled', () => {
    assert.equal(s.isUnscheduled({ start_date: '2027-03-01', end_date: '2027-03-05' }), false);
    assert.equal(s.isUnscheduled({ start_date: null, end_date: null }), true);
    assert.equal(s.isUnscheduled({ start_date: '2027-03-01', end_date: null }), true);
    assert.equal(s.isUnscheduled(null), true);
});

test('parseDayCount: whole days from 1 to 365, blank is null', () => {
    assert.equal(s.parseDayCount(''), null);
    assert.equal(s.parseDayCount(undefined), null);
    assert.equal(s.parseDayCount(' 7 '), 7);
    assert.equal(s.parseDayCount(1), 1);
    assert.equal(s.parseDayCount('365'), 365);
    for (const bad of ['0', '-3', '2.5', 'abc', '366', '1e2']) {
        assert.equal(s.parseDayCount(bad), undefined, bad);
    }
});

test('parseTripDates: unticked works as before and needs both dates', () => {
    assert.deepEqual(s.parseTripDates({ start_date: '2027-03-01', end_date: '2027-03-05', trip_length: '9' }),
        { start_date: '2027-03-01', end_date: '2027-03-05', trip_length: null });
    assert.ok(s.parseTripDates({ start_date: '2027-03-01', end_date: '' }).error);
    assert.ok(s.parseTripDates({}).error);
    assert.ok(s.parseTripDates({ start_date: '2027-03-05', end_date: '2027-03-01' }).error);
});

test('parseTripDates: unscheduled drops the dates and keeps an optional length', () => {
    assert.deepEqual(s.parseTripDates({ unscheduled: '1', start_date: '2027-03-01', end_date: '2027-03-05', trip_length: '' }),
        { start_date: null, end_date: null, trip_length: null });
    assert.deepEqual(s.parseTripDates({ unscheduled: 'on', trip_length: '5' }),
        { start_date: null, end_date: null, trip_length: 5 });
    assert.ok(s.parseTripDates({ unscheduled: '1', trip_length: '0' }).error);
    assert.ok(s.parseTripDates({ unscheduled: '1', trip_length: 'soon' }).error);
});

test('inclusiveDays / tripLengthFor count both ends', () => {
    assert.equal(s.inclusiveDays('2027-03-01', '2027-03-03'), 3);
    assert.equal(s.inclusiveDays(new Date(2027, 2, 1), new Date(2027, 2, 1)), 1);
    assert.equal(s.inclusiveDays('2027-03-03', '2027-03-01'), null);
    assert.equal(s.tripLengthFor({ start_date: '2027-03-01', end_date: '2027-03-07' }), 7);
    assert.equal(s.tripLengthFor({ start_date: null, end_date: null, trip_length: 4 }), 4);
    assert.equal(s.tripLengthFor({ start_date: null, end_date: null, trip_length: null }), null);
});

test('describeTripDates: no "Invalid Date" for an unscheduled trip', () => {
    const fmt = (d) => `<${d}>`;
    const dated = s.describeTripDates({ start_date: '2027-03-01', end_date: '2027-03-02' }, fmt);
    assert.equal(dated.unscheduled, false);
    assert.equal(dated.formattedDateRange, '<2027-03-01> - <2027-03-02>');

    const open = s.describeTripDates({ start_date: null, end_date: null, trip_length: null }, fmt);
    assert.equal(open.unscheduled, true);
    assert.equal(open.formattedStartDate, null);
    assert.equal(open.formattedDateRange, 'Unscheduled');

    assert.equal(s.describeTripDates({ trip_length: 1 }, fmt).formattedDateRange, 'Unscheduled · 1 day');
    assert.equal(s.describeTripDates({ trip_length: 5 }, fmt).formattedDateRange, 'Unscheduled · 5 days');
});

test('unscheduledDayCount: the length, or further if days past it are used, at least 1', () => {
    assert.equal(s.unscheduledDayCount(null, null), 1);
    assert.equal(s.unscheduledDayCount(5, null), 5);
    assert.equal(s.unscheduledDayCount(5, 3), 5);
    assert.equal(s.unscheduledDayCount(3, 6), 6);
    assert.equal(s.unscheduledDayCount(null, 4), 4);
});

test('pickDay: defaults to Day 1 and stays in range', () => {
    assert.equal(s.pickDay(undefined, 5, false), 1);
    assert.equal(s.pickDay('3', 5, false), 3);
    assert.equal(s.pickDay('9', 5, false), 5);
    assert.equal(s.pickDay('6', 5, true), 6); // open-ended: one past the last
    assert.equal(s.pickDay('9', 5, true), 6);
    assert.equal(s.pickDay('x', 5, true), 1);
});

test('virtualDate / dayOfVirtualDate / dayLabel round-trip day numbers', () => {
    assert.equal(s.virtualDate(1), '1970-01-02');
    for (const n of [1, 2, 31, 365]) assert.equal(s.dayOfVirtualDate(s.virtualDate(n)), n);
    assert.equal(s.virtualDate(null), null);
    assert.equal(s.virtualDate(0), null);
    assert.equal(s.dayOfVirtualDate(null), null);
    assert.equal(s.dayLabel(s.virtualDate(4)), 'Day 4');
    assert.equal(s.dayLabel(4), 'Day 4');
    assert.equal(s.dayLabel(null), '');
});

test('virtualStop / virtualTrip put day-numbered stops on stand-in dates', () => {
    assert.deepEqual(s.virtualStop({ stop_id: 9, place: 'Rome', arrive_day: 2, leave_day: null }),
        { stop_id: 9, place: 'Rome', arrive_day: 2, leave_day: null, arrive_date: s.virtualDate(2), leave_date: null });
    const t = s.virtualTrip({ trip_id: 1, start_date: null, end_date: null, trip_length: 4 });
    assert.equal(t.start_date, s.virtualDate(1));
    assert.equal(t.end_date, s.virtualDate(4));
    assert.equal(s.virtualTrip({ trip_length: null }).end_date, s.virtualDate(s.MAX_TRIP_DAYS));
});

test('an unscheduled trip plan answers "where are you on Day N" from its stops', () => {
    const { buildTripPlan, destinationDetailForDay } = require('../controllers/destinations');
    const trip = { trip_id: 1, start_date: null, end_date: null, trip_length: 5, start_location: 'London, UK', end_location: 'London, UK' };
    const stops = [
        { stop_id: 1, place: 'Paris, France', arrive_day: 1, leave_day: null },
        { stop_id: 2, place: 'Lyon, France', arrive_day: 3, leave_day: null },
        { stop_id: 3, place: 'Dijon, France', arrive_day: 4, leave_day: 5 } // one night
    ].map(s.virtualStop);
    const plan = buildTripPlan(s.virtualTrip(trip), { stops });
    const placeOn = (day) => destinationDetailForDay(plan, s.virtualDate(day)).place;
    assert.match(placeOn(1), /Paris/);
    assert.match(placeOn(2), /Paris/);
    assert.match(placeOn(3), /Lyon/);
    assert.match(placeOn(4), /Dijon/);
    assert.match(placeOn(5), /Lyon/);
    const detail = destinationDetailForDay(plan, s.virtualDate(3));
    assert.equal(s.dayOfVirtualDate(detail.stop.arrive), 3);
});
