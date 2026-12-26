const test = require('node:test');
const assert = require('node:assert/strict');

const { hashToken } = require('../controllers/linkTokens');
const { isLinkValid, resetPassword, sendResetLink } = require('../controllers/passwordReset');

// Answers the queries sendResetLink makes, and records them.
function fakeDb({ user, open = 0 } = {}) {
    const calls = [];
    return {
        calls,
        ran: (pattern) => calls.filter(c => pattern.test(c.sql)),
        query: async (sql, params) => {
            calls.push({ sql, params });
            if (/FROM users/.test(sql)) return [user ? [user] : []];
            if (/COUNT/.test(sql)) return [[{ n: open }]];
            return [[]];
        }
    };
}
const maya = { user_id: 7, username: 'maya', email: 'maya@example.com' };
const appUrl = () => 'https://kosmos.test';

test('the email carries the token and the database only its hash', async () => {
    const db = fakeDb({ user: maya });
    let email;
    assert.equal(await sendResetLink(db, { appUrl, sendEmail: async (e) => { email = e; } }, 'Maya@example.com'), true);

    const token = /https:\/\/kosmos\.test\/auth\/reset-password\?token=([\w-]{43})\n/.exec(email.text)[1];
    const [{ params }] = db.ran(/^INSERT/);
    assert.deepEqual(params, [hashToken(token), 7]);
    assert.ok(!JSON.stringify(db.calls).includes(token));
    assert.equal(email.to, 'maya@example.com'); // the saved address
});

test('nothing is sent to an unknown address or past the limit', async () => {
    const sendEmail = async () => assert.fail('sent an email');
    assert.equal(await sendResetLink(fakeDb(), { appUrl, sendEmail }, 'who@example.com'), false);
    assert.equal(await sendResetLink(fakeDb({ user: maya, open: 3 }), { appUrl, sendEmail }, maya.email), false);
});

test('a link whose email failed is removed', async () => {
    const db = fakeDb({ user: maya });
    await assert.rejects(sendResetLink(db, { appUrl, sendEmail: async () => { throw new Error('down'); } }, maya.email), /down/);
    assert.deepEqual(db.ran(/DELETE.*token_hash/)[0].params, [db.ran(/^INSERT/)[0].params[0]]);
});

test('anything that is not a token is refused without a query', async () => {
    const db = { query: () => assert.fail('queried'), getConnection: () => assert.fail('connected') };
    for (const bad of [undefined, '', 'short', { token_hash: 1 }, ['a']]) {
        assert.equal(await isLinkValid(db, bad), false);
        assert.equal(await resetPassword(db, bad, 'hash'), false);
    }
});
