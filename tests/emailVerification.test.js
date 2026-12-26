const test = require('node:test');
const assert = require('node:assert/strict');

const { hashToken } = require('../controllers/linkTokens');
const { changeUnconfirmedEmail, findVerification, prepareVerification, verifyEmail } = require('../controllers/emailVerification');

const TOKEN = 'a'.repeat(43);
const maya = { userId: 7, username: 'maya', email: 'maya@example.com' };
const appUrl = () => 'https://kosmos.test';

// Records queries; answers each with the first matching reply.
function fakeDb(replies = []) {
    const ran = [];
    const query = async (sql, params) => {
        ran.push({ sql, params });
        const found = replies.find(([pattern]) => pattern.test(sql));
        return [found ? found[1] : []];
    };
    const step = (name) => async () => { ran.push({ sql: name }); };
    return { ran, query, did: (pattern) => ran.filter(r => pattern.test(r.sql)),
        getConnection: async () => ({ query, beginTransaction: step('begin'), commit: step('commit'), rollback: step('rollback'), release: () => {} }) };
}

test('the email carries the link and the database only its hash', async () => {
    const db = fakeDb();
    let email;
    const send = await prepareVerification(db, { appUrl, sendEmail: async (e) => { email = e; } }, maya);
    assert.equal(email, undefined); // saved first, sent when asked
    await send();
    const token = /https:\/\/kosmos\.test\/auth\/verify-email\?token=([\w-]{43})\n/.exec(email.text)[1];
    assert.deepEqual(db.did(/^INSERT/)[0].params, [hashToken(token), 7, maya.email]);
    assert.equal(email.to, maya.email);
});

test('a link whose email failed is removed', async () => {
    const db = fakeDb();
    const send = await prepareVerification(db, { appUrl, sendEmail: async () => { throw new Error('down'); } }, maya);
    await assert.rejects(send(), /down/);
    assert.deepEqual(db.did(/DELETE.*token_hash/)[0].params, [db.did(/^INSERT/)[0].params[0]]);
});

test('confirming marks the address and uses up its links', async () => {
    const db = fakeDb([[/^SELECT/, [{ user_id: 7, email: maya.email }]], [/^UPDATE/, { affectedRows: 1 }]]);
    assert.equal(await verifyEmail(db, TOKEN), true);
    assert.deepEqual(db.did(/^UPDATE/)[0].params, [7, maya.email]);
    assert.equal(db.did(/^DELETE/).length, 1);
});

test('a dead or malformed link confirms nothing', async () => {
    const db = fakeDb();
    assert.equal(await verifyEmail(db, TOKEN), false);
    assert.equal(db.did(/^UPDATE/).length, 0);
    const untouched = { query: () => assert.fail('queried') };
    for (const bad of [undefined, '', ['a'], { a: 1 }]) assert.equal(await findVerification(untouched, bad), null);
});

test('changing the address kills links sent to the old one', async () => {
    const db = fakeDb([[/^UPDATE/, { affectedRows: 1 }]]);
    assert.equal(await changeUnconfirmedEmail(db, 7, 'new@example.com'), true);
    assert.equal(db.did(/DELETE FROM email_verifications/).length, 1);
    assert.equal(db.did(/DELETE FROM password_resets/).length, 1);
});

test('a confirmed address is left alone', async () => {
    const db = fakeDb([[/^UPDATE/, { affectedRows: 0 }]]);
    assert.equal(await changeUnconfirmedEmail(db, 7, 'new@example.com'), false);
    assert.equal(db.did(/^DELETE/).length, 0);
});
