const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../controllers/itineraryMove');

const dated = { start_date: '2027-03-01', end_date: '2027-03-05' };

test('parseActivityIds: one or many, unique positive whole numbers only', () => {
    assert.deepEqual(m.parseActivityIds('7'), [7]);
    assert.deepEqual(m.parseActivityIds(['3', '3', '9', 'x', '-1', '0', '2.5', ' 4 ']), [3, 9, 4]);
    assert.deepEqual(m.parseActivityIds(undefined), []);
    const many = Array.from({ length: 900 }, (_, i) => String(i + 1));
    assert.equal(m.parseActivityIds(many).length, m.MAX_MOVE_IDS);
});

test('parseMoveTarget: a scheduled trip needs a date within its dates', () => {
    assert.deepEqual(m.parseMoveTarget(dated, { to_date: '2027-03-03' }), { date: '2027-03-03' });
    assert.deepEqual(m.parseMoveTarget(dated, { to_date: '2027-03-01' }), { date: '2027-03-01' });
    assert.deepEqual(m.parseMoveTarget(dated, { to_date: '2027-03-05' }), { date: '2027-03-05' });
    for (const bad of ['2027-02-28', '2027-03-06', '', 'tomorrow', undefined]) {
        assert.ok(m.parseMoveTarget(dated, { to_date: bad }).error, String(bad));
    }
    // to_day means nothing on a dated trip.
    assert.ok(m.parseMoveTarget(dated, { to_day: '2' }).error);
});

test('parseMoveTarget: an unscheduled trip takes a day up to its last', () => {
    const fixed = { start_date: null, end_date: null, trip_length: 4 };
    assert.deepEqual(m.parseMoveTarget(fixed, { to_day: '4' }), { day: 4 });
    assert.ok(m.parseMoveTarget(fixed, { to_day: '5' }).error);
    assert.ok(m.parseMoveTarget(fixed, { to_day: '0' }).error);
    // Items already on a later day stretch it.
    assert.deepEqual(m.parseMoveTarget(fixed, { to_day: '6' }, 6), { day: 6 });

    // No set length: one day past the last used, like "+ Day".
    const open = { start_date: null, end_date: null, trip_length: null };
    assert.deepEqual(m.parseMoveTarget(open, { to_day: '4' }, 3), { day: 4 });
    assert.ok(m.parseMoveTarget(open, { to_day: '5' }, 3).error);
});

test('moveNotice: a note naming where they went, or null', () => {
    assert.equal(m.moveNotice({}), null);
    assert.equal(m.moveNotice({ moved: '2' }), null);
    assert.deepEqual(m.moveNotice({ moved: '1', moved_day: '3' }),
        { count: 1, noun: 'activity', label: 'Day 3', query: 'day=3' });
    assert.deepEqual(m.moveNotice({ moved: '4', moved_date: '2027-03-02' }),
        { count: 4, noun: 'activities', label: 'Tue, Mar 2', query: 'date=2027-03-02' });
    assert.equal(m.moveNotice({ moved: '0', moved_day: '3' }), null);
});

test('deleteNotice: a count of deleted activities, or null', () => {
    assert.equal(m.deleteNotice({}), null);
    assert.equal(m.deleteNotice({ deleted: '0' }), null);
    assert.deepEqual(m.deleteNotice({ deleted: '1' }), { count: 1, noun: 'activity' });
    assert.deepEqual(m.deleteNotice({ deleted: '3' }), { count: 3, noun: 'activities' });
});
