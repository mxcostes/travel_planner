const test = require('node:test');
const assert = require('node:assert/strict');

const { hashToken } = require('../controllers/linkTokens');
const { acceptInvite, createInvite, findInvite, inviteEmail, isRole, renewInvite } = require('../controllers/tripInvites');

const TOKEN = 'a'.repeat(43);

// A pool whose one connection answers acceptInvite's queries.
function fakeDb({ invite, member } = {}) {
    const ran = [];
    const conn = {
        beginTransaction: async () => ran.push('begin'), commit: async () => ran.push('commit'),
        rollback: async () => ran.push('rollback'), release: () => ran.push('release'),
        query: async (sql, params) => {
            if (/FROM trip_invites WHERE token_hash/.test(sql)) return [invite ? [invite] : []];
            if (/^SELECT user_id FROM trip_users/.test(sql)) return [member ? [{ user_id: 9 }] : []];
            ran.push([sql.split(' ').slice(0, 3).join(' '), params]);
            return [[]];
        }
    };
    return { ran, getConnection: async () => conn };
}
const invite = { invite_id: 4, trip_id: 7, role: 'editor', hide_expenses: 1 };

test('joining gives the invited access and uses the invite up', async () => {
    const db = fakeDb({ invite });
    assert.equal(await acceptInvite(db, TOKEN, 9), 7);
    assert.deepEqual(db.ran, ['begin', ['INSERT INTO trip_users', [7, 9, 'editor', 1]], ['DELETE FROM trip_invites', [4]], 'commit', 'release']);
});

test('someone already on the trip changes nothing', async () => {
    const db = fakeDb({ invite, member: true });
    assert.equal(await acceptInvite(db, TOKEN, 9), 7);
    assert.deepEqual(db.ran, ['begin', 'commit', 'release']);
});

test('a dead or malformed link joins nothing', async () => {
    const db = fakeDb();
    assert.equal(await acceptInvite(db, TOKEN, 9), null);
    assert.deepEqual(db.ran, ['begin', 'rollback', 'release']);
    const untouched = { query: () => assert.fail('queried'), getConnection: () => assert.fail('connected') };
    for (const bad of [undefined, '', { a: 1 }, ['a']]) {
        assert.equal(await acceptInvite(untouched, bad, 9), null);
        assert.equal(await findInvite(untouched, bad), null);
    }
});

test('only the hash of a link is saved', async () => {
    let params;
    const token = await createInvite({ query: async (sql, p) => { params = p; } }, { tripId: 7, email: 'a@b.co', role: 'viewer', hideExpenses: 'on', invitedBy: 1 });
    assert.deepEqual(params, [7, 'a@b.co', 'viewer', 1, hashToken(token), 1]);
});

test("another trip's invite can't be renewed", async () => {
    assert.equal(await renewInvite({ query: async () => [[]] }, 7, 4), null);
});

test('nobody can be invited as an owner', () => {
    assert.equal(isRole('viewer') && isRole('editor'), true);
    for (const bad of ['owner', undefined, ['editor']]) assert.equal(isRole(bad), false);
});

test('names in the email stay on one line and a sensible length', () => {
    const { subject, text } = inviteEmail({ to: 'a@b.co', inviter: 'maya\r\nBcc: x', tripName: 'Rome\n\n' + 'x'.repeat(300), url: 'https://kosmos.test/invite?token=t' });
    assert.equal(subject, 'maya Bcc: x invited you to a trip on Kosmos');
    assert.match(text, /"Rome x{94}…"/);
    assert.match(text, /\nhttps:\/\/kosmos\.test\/invite\?token=t\n/);
});
