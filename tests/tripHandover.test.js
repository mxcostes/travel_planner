const test = require('node:test');
const assert = require('node:assert/strict');
const { handOver, handoverEmail } = require('../controllers/tripHandover');

function fakeDb({ owner = 1, member = true } = {}) {
    const ran = [];
    const conn = {
        query: async (sql, params) => {
            ran.push({ sql, params });
            if (/FROM trips/.test(sql)) return [owner ? [{ user_id: owner }] : []];
            if (/FROM trip_users/.test(sql)) return [member ? [{ user_id: 2 }] : []];
            return [{}];
        },
        beginTransaction: async () => {}, commit: async () => ran.push({ sql: 'commit' }), rollback: async () => ran.push({ sql: 'rollback' }), release: () => {}
    };
    return { ran, getConnection: async () => conn };
}

test('the trip and both roles change together', async () => {
    const db = fakeDb();
    assert.equal(await handOver(db, { tripId: 9, from: 1, to: '2' }), true);
    const updates = db.ran.filter((r) => /^UPDATE/.test(r.sql));
    assert.deepEqual(updates.map((r) => r.params), [[2, 9], [9, 1], [9, 2], [2, 9]]);
    assert.equal(db.ran.at(-1).sql, 'commit');
});

test('nothing changes for someone not on the trip, or once it has another owner', async () => {
    for (const db of [fakeDb({ member: false }), fakeDb({ owner: 5 }), fakeDb({ owner: null })]) {
        assert.equal(await handOver(db, { tripId: 9, from: 1, to: 2 }), false);
        assert.ok(!db.ran.some((r) => /^UPDATE/.test(r.sql)));
        assert.equal(db.ran.at(-1).sql, 'rollback');
    }
});

test('names in the email stay on one line', () => {
    const email = handoverEmail({ to: 'a@example.com', username: 'theo', from: 'may\na', tripName: 'Rome\n\nhttp://bad', url: 'https://kosmos.test/trips/9' });
    assert.equal(email.subject, 'may a made you the owner of a trip on Kosmos');
    assert.match(email.text, /"Rome http:\/\/bad"/);
});
