const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

const { googlePerson, googleReady, googleUrl, linkGoogle, matchAccount, readIdToken } = require('../controllers/googleAuth');

const KEYS = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'APP_URL'];
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
const post = axios.post;
test.beforeEach(() => Object.assign(process.env, { GOOGLE_OAUTH_CLIENT_ID: 'app', GOOGLE_OAUTH_CLIENT_SECRET: 'hush', APP_URL: 'https://kosmos.test' }));
test.afterEach(() => {
    KEYS.forEach(k => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
    axios.post = post;
});

const NOW = 1_800_000_000;
const good = { iss: 'https://accounts.google.com', aud: 'app', exp: NOW + 3600, nonce: 'n', sub: '123', email: 'maya@gmail.com', email_verified: true, name: 'Maya' };
const token = (claims) => `h.${Buffer.from(JSON.stringify({ ...good, ...claims })).toString('base64url')}.s`;

test('needs both keys', () => {
    assert.equal(googleReady(), true);
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    assert.equal(googleReady(), false);
});

test('the Google link asks only for who they are', () => {
    const url = new URL(googleUrl({ state: 's', nonce: 'n' }));
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('scope'), 'openid email profile');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://kosmos.test/auth/google/callback');
    assert.equal(url.searchParams.get('state'), 's');
    assert.ok(!url.href.includes('hush'));
});

test('reads a good token', () => {
    assert.deepEqual(readIdToken(token(), 'n', NOW), { sub: '123', email: 'maya@gmail.com', name: 'Maya', emailVerified: true, googleRunsEmail: true });
});

test('refuses tokens that are not for this app, attempt or moment', () => {
    const bad = [{ iss: 'https://evil.test' }, { aud: 'other' }, { aud: ['app'] }, { exp: NOW - 3600 }, { exp: undefined }, { nonce: 'x' }, { nonce: undefined }, { sub: '' }];
    for (const claims of bad) assert.throws(() => readIdToken(token(claims), 'n', NOW), JSON.stringify(claims));
    assert.throws(() => readIdToken(token({ nonce: undefined }), undefined, NOW));
    for (const junk of [undefined, '', 'a.b.c']) assert.throws(() => readIdToken(junk, 'n', NOW));
});

test('Google only speaks for mailboxes it runs', () => {
    const runs = (claims) => readIdToken(token(claims), 'n', NOW).googleRunsEmail;
    assert.equal(runs({ email: 'a@company.com', hd: 'company.com' }), true);
    assert.equal(runs({ email: 'a@yahoo.com' }), false);
    assert.equal(runs({ email: 'a@gmail.com.evil.test' }), false);
    assert.equal(runs({ email_verified: false }), false);
    assert.equal(readIdToken(token({ email_verified: 'true' }), 'n', NOW).emailVerified, false);
});

test('a refused code does not repeat the client secret', async () => {
    axios.post = async () => { throw Object.assign(new Error('x'), { config: { data: 'hush' }, response: { status: 400, data: { error: 'invalid_grant' } } }); };
    await assert.rejects(googlePerson('code', 'n'), (err) => /400 invalid_grant/.test(err.message) && !/hush/.test(err.message));
});

test('who gets logged in, connected, asked or created', async () => {
    const action = async ({ bySub, byEmail }, googleRunsEmail = true) => (await matchAccount(
        { query: async (sql) => [[/google_sub = \?/.test(sql) ? bySub : byEmail].filter(Boolean)] }, { sub: '1', email: 'a@b.co', googleRunsEmail })).action;
    assert.equal(await action({ bySub: { user_id: 1 } }), 'login');
    assert.equal(await action({}), 'create');
    assert.equal(await action({ byEmail: { user_id: 1, email_verified_at: new Date() } }), 'link');
    assert.equal(await action({ byEmail: { user_id: 1, email_verified_at: null } }), 'ask');
    assert.equal(await action({ byEmail: { user_id: 1, email_verified_at: new Date() } }, false), 'ask');
    assert.equal(await action({ byEmail: { user_id: 1, email_verified_at: new Date(), google_sub: '2' } }), 'other');
});

test('an account already connected is not connected again', async () => {
    assert.equal(await linkGoogle({ query: async () => [{ affectedRows: 0 }] }, 1, '2'), false);
});
