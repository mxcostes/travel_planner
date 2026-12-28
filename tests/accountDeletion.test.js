const test = require('node:test');
const assert = require('node:assert/strict');
const { deletionToken, isDeletionToken, sendDeletionLink, deleteAccount } = require('../controllers/accountDeletion');

const maya = { user_id: 7, username: 'maya', email: 'maya@example.com' };
const HOUR = 60 * 60 * 1000;

test('a link works for an hour, for that account at that address', () => {
    const now = 1800000000000;
    const token = deletionToken(maya, now);
    assert.equal(isDeletionToken(token, maya, now + HOUR - 1), true);
    assert.equal(isDeletionToken(token, maya, now + HOUR), false);
    assert.equal(isDeletionToken(token, { ...maya, user_id: 8 }, now), false);
    assert.equal(isDeletionToken(token, { ...maya, email: 'new@example.com' }, now), false);
});

test('a changed or made-up token is refused', () => {
    const now = 1800000000000;
    const [expires, signed] = deletionToken(maya, now).split('.');
    assert.equal(isDeletionToken(`${Number(expires) + HOUR}.${signed}`, maya, now), false);
    for (const bad of [undefined, '', 'x', `${expires}.`, `${expires}.${'a'.repeat(43)}`, [`${expires}.${signed}`], { a: 1 }]) {
        assert.equal(isDeletionToken(bad, maya, now), false);
    }
});

test('the email goes to the account and holds a link that works', async () => {
    let email;
    await sendDeletionLink({ appUrl: () => 'https://kosmos.test', sendEmail: async (e) => { email = e; } }, maya);
    assert.equal(email.to, maya.email);
    assert.equal(isDeletionToken(/https:\/\/kosmos\.test\/account\/delete\?token=(\S+)/.exec(email.text)[1], maya), true);
});

test('a failed deletion is undone and reported', async () => {
    const ran = [];
    const conn = {
        query: async (sql) => { ran.push(sql); if (/^DELETE FROM users/.test(sql)) throw new Error('locked'); return [[]]; },
        beginTransaction: async () => {}, commit: async () => ran.push('commit'), rollback: async () => ran.push('rollback'), release: () => ran.push('release')
    };
    await assert.rejects(deleteAccount({ getConnection: async () => conn }, 7), /locked/);
    assert.deepEqual(ran.slice(-2), ['rollback', 'release']);
    assert.ok(!ran.includes('commit'));
});
