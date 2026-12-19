const test = require('node:test');
const assert = require('node:assert/strict');
const { clockTime, durationText, durationFromForm, tripDays, dayTimeline } = require('../controllers/itineraryView');

test('times read as a 12-hour clock', () => {
    assert.equal(clockTime('09:00:00'), '9:00 AM');
    assert.equal(clockTime('00:05'), '12:05 AM');
    assert.equal(clockTime('12:30:00'), '12:30 PM');
    assert.equal(clockTime('21:35:00'), '9:35 PM');
    assert.equal(clockTime(null), null);
    assert.equal(clockTime('25:00'), null);
});

test('durations read as words, and zero is none', () => {
    assert.equal(durationText('01:30:00'), '1 hr 30 min');
    assert.equal(durationText('00:45:00'), '45 min');
    assert.equal(durationText('02:00:00'), '2 hr');
    assert.equal(durationText('00:00:00'), null);
    assert.equal(durationText(null), null);
});

test('a form duration may be blank, partial or given whole', () => {
    assert.equal(durationFromForm({}), null);
    assert.equal(durationFromForm({ duration_hours: '', duration_minutes: '' }), null);
    assert.equal(durationFromForm({ duration_hours: '2', duration_minutes: '' }), '02:00:00');
    assert.equal(durationFromForm({ duration_minutes: '90' }), '01:30:00');
    assert.equal(durationFromForm({ duration: '00:45:00' }), '00:45:00');
    assert.equal(durationFromForm({ duration_hours: '99' }), '23:59:00');
    assert.equal(durationFromForm({ duration_hours: '-1', duration_minutes: 'x' }), null);
});

test('a dated trip lists every date with its count, across months', () => {
    const days = tripDays({ start_date: '2027-03-31', end_date: '2027-04-02' }, [{ ymd: '2027-04-01', n: 3 }]);
    assert.deepEqual(days.map((d) => [d.query, d.top, d.number, d.month, d.count]), [
        ['date=2027-03-31', 'Wed', 31, 'Mar', 0],
        ['date=2027-04-01', 'Thu', 1, 'Apr', 3],
        ['date=2027-04-02', 'Fri', 2, null, 0]
    ]);
    assert.equal(days[1].label, 'Thursday, April 1');
});

test('an unscheduled trip lists day numbers', () => {
    const days = tripDays({}, [{ day_number: 2, n: '1' }], { unscheduled: true, totalDays: 2 });
    assert.deepEqual(days.map((d) => [d.query, d.label, d.count]), [['day=1', 'Day 1', 0], ['day=2', 'Day 2', 1]]);
});

test('check-ins and check-outs take their place among the activities', () => {
    const names = (rows) => rows.map((r) => (r.activity ? r.activity.id : r.stay.kind));
    const activities = [{ id: 'a', start_time: '09:00:00' }, { id: 'b', start_time: '18:00:00' }, { id: 'c', start_time: null }];
    assert.deepEqual(names(dayTimeline(activities, [{ kind: 'check-out', time: '11:00' }, { kind: 'check-in', time: '15:00' }])),
        ['a', 'check-out', 'check-in', 'b', 'c']);
    assert.deepEqual(names(dayTimeline(activities, [{ kind: 'check-out', time: null }, { kind: 'check-in', time: null }])),
        ['check-out', 'a', 'b', 'check-in', 'c']);
    assert.deepEqual(names(dayTimeline([], [{ kind: 'check-out', time: null }, { kind: 'check-in', time: null }])), ['check-out', 'check-in']);
});
