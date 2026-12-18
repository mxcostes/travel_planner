const test = require('node:test');
const assert = require('node:assert/strict');
const dp = require('../controllers/dayPlan');

const row = (over) => ({ activity_id: 1, activity_name: 'X', start_time: null, duration: null, location: null, time_locked: null, ...over });

test('undecided: locked with a time, flexible without; a saved choice wins', () => {
    assert.equal(dp.isTimeLocked(row({ start_time: '17:00:00' })), true);
    assert.equal(dp.isTimeLocked(row({})), false);
    assert.equal(dp.isTimeLocked(row({ start_time: '10:00:00', time_locked: 0 })), false);
    assert.equal(dp.isTimeLocked(row({ start_time: '10:00:00', time_locked: 1 })), true);
    assert.equal(dp.isTimeLocked(row({ time_locked: 1 })), false, 'a lock needs a time');
});

test('a saved duration is used, otherwise 60 minutes', () => {
    const stops = dp.planData([row({ duration: '01:30:00' }), row({}), row({ duration: '00:00:00' })]).stops;
    assert.deepEqual(stops.map((s) => [s.duration, s.assumed]), [[90, false], [60, true], [60, true]]);
});

test('the version changes with anything the plan depends on, not with order or coordinates', () => {
    const a = row({ activity_id: 1, location: 'A' });
    const b = row({ activity_id: 2, start_time: '17:00:00' });
    const v = dp.dayVersion([a, b]);
    assert.equal(dp.dayVersion([b, { ...a, lat: 1, lng: 2 }]), v);
    for (const changed of [{ start_time: '08:00:00' }, { duration: '02:00:00' }, { location: 'B' }]) {
        assert.notEqual(dp.dayVersion([{ ...a, ...changed }, b]), v);
    }
    assert.notEqual(dp.dayVersion([a]), v);
});

const stay = (vendor_name, start_date, end_date, location) => ({ accommodation_type: 'Lodging', vendor_name, start_date, end_date, location });

test("the day starts from that night's lodging; the morning's is offered after it", () => {
    const stays = [stay('Old', '2027-04-23', '2027-04-25', 'Old St'), stay('New', '2027-04-25', '2027-04-28', 'New St')];
    assert.deepEqual(dp.startingPoints(stays, '2027-04-25').map((s) => s.label), ['New', 'Old']);
    assert.deepEqual(dp.startingPoints(stays, '2027-04-24').map((s) => s.label), ['Old']);
    assert.deepEqual(dp.startingPoints(stays, '2027-04-28').map((s) => s.label), ['New']);
    assert.deepEqual(dp.startingPoints(stays, '2027-04-29'), []);
    assert.deepEqual(dp.startingPoints([{ ...stays[0], accommodation_type: 'Event' }], '2027-04-24'), []);
    assert.equal(dp.startingPoints([stay('Inn', '2027-04-24', null, '')], '2027-04-24')[0].location, 'Inn');
});

const plan = (items, over = {}) => ({ date: '2027-04-25', version: 'v', items, ...over });

test('parsePlan keeps valid items, with a duration only when sent', () => {
    const parsed = dp.parsePlan(plan([
        { id: 1, start: '09:30', duration: 90, locked: false },
        { id: 2, start: '17:00', locked: true },
        { id: 3, start: null, locked: true }
    ]));
    assert.deepEqual(parsed.items, [
        { id: 1, start: '09:30', duration: '01:30:00', locked: false },
        { id: 2, start: '17:00', duration: null, locked: true },
        { id: 3, start: null, duration: null, locked: false }
    ]);
    assert.equal(dp.parsePlan(plan([{ id: 1, start: null }], { date: undefined, day: 3 })).day, 3);
});

test('parsePlan refuses anything malformed', () => {
    for (const bad of [
        null, plan([]), plan([{ id: 1 }], { date: 'x' }), plan([{ id: 'a' }]), plan([{ id: 1 }, { id: 1 }]),
        plan([{ id: 1, start: '24:00' }]), plan([{ id: 1, start: '9:00' }]), plan([{ id: 1, duration: 0 }]), plan([{ id: 1, duration: 1.5 }])
    ]) assert.ok(dp.parsePlan(bad).error, JSON.stringify(bad));
});

test('a plan must cover exactly the day\'s activities', () => {
    const rows = [row({ activity_id: 1 }), row({ activity_id: 2 })];
    assert.equal(dp.sameActivities(rows, [{ id: 2 }, { id: 1 }]), true);
    assert.equal(dp.sameActivities(rows, [{ id: 1 }]), false);
    assert.equal(dp.sameActivities(rows, [{ id: 1 }, { id: 3 }]), false);
});

test('parsePairs checks the mode and the pairs', () => {
    const ok = dp.parsePairs({ mode: 'driving', start: ' Hotel|X ', pairs: [['start', 1], [1, 2]] });
    assert.deepEqual(ok, { mode: 'driving', ids: [1, 2], start: 'Hotel X', pairs: [['start', 1], [1, 2]] });
    for (const bad of [{ mode: 'flying', pairs: [[1, 2]] }, { mode: 'driving', pairs: [] }, { mode: 'driving', pairs: [[1, 1]] }, { mode: 'driving', pairs: [[1, 'start']] }]) {
        assert.ok(dp.parsePairs(bad).error);
    }
});
