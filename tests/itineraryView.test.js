const test = require('node:test');
const assert = require('node:assert/strict');
const { clockTime, durationText, durationFromForm, tripDays, dayTimeline, dateText, importSections, foundText } = require('../controllers/itineraryView');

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

test('dates read short or long, and nonsense is none', () => {
    assert.equal(dateText('2027-03-16'), 'Tue, Mar 16');
    assert.equal(dateText('2027-03-16', true), 'Tuesday, March 16');
    assert.equal(dateText(''), null);
    assert.equal(dateText('March'), null);
});

test('imported items are sorted into what needs a look, days and already saved', () => {
    const itinerary = [
        { activity_name: 'late', activity_date: '2027-03-17', start_time: '18:00' },
        { activity_name: 'untimed', activity_date: '2027-03-17', start_time: null },
        { activity_name: 'early', activity_date: '2027-03-17', start_time: '09:00' },
        { activity_name: 'first day', activity_date: '2027-03-16' },
        { activity_name: 'outside', activity_date: '2027-04-30', outsideTrip: true },
        { activity_name: 'no date', activity_date: null },
        { activity_name: 'changed', activity_date: '2027-03-16' },
        { activity_name: 'same', activity_date: '2027-03-16' }
    ];
    const itineraryMatches = [null, null, null, null, null, null, { identical: false }, { identical: true }];
    const s = importSections({ itinerary, itineraryMatches, stops: [{ place: 'Porto' }], expenses: [{ amount: 1 }], expenseMatches: [{ identical: false }] });
    const at = (items) => items.map((x) => `${x.kind}:${x.i}`);
    assert.deepEqual(s.days.map((d) => [d.label, at(d.items)]), [
        ['Tuesday, March 16', ['itinerary:3']],
        ['Wednesday, March 17', ['itinerary:2', 'itinerary:0', 'itinerary:1']]
    ]);
    assert.deepEqual(at(s.attention), ['itinerary:4', 'itinerary:5', 'itinerary:6', 'expenses:0']);
    assert.deepEqual(at(s.saved), ['itinerary:7']);
    assert.deepEqual(at(s.stops), ['stops:0']);
    assert.deepEqual(s.expenses, []);
});

test('what was found reads as a list', () => {
    assert.equal(foundText({ stops: 2, activities: 4, expenses: 1 }), '2 stops, 4 activities and 1 expense');
    assert.equal(foundText({ activities: 1 }), '1 activity');
    assert.equal(foundText(), '');
});
