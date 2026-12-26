const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');

const KEYS = ['NODE_ENV', 'APP_URL', 'RAILWAY_PUBLIC_DOMAIN', 'MAILGUN_API_KEY', 'MAILGUN_DOMAIN', 'MAILGUN_API_URL', 'MAIL_FROM', 'PORT'];
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
const post = axios.post;
function setEnv(values) {
    KEYS.forEach(k => { delete process.env[k]; });
    Object.assign(process.env, values);
}
test.afterEach(() => {
    setEnv(Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== undefined)));
    axios.post = post;
});

test('production sends only once Mailgun and the site address are set', () => {
    setEnv({ NODE_ENV: 'production', MAILGUN_API_KEY: 'k', MAILGUN_DOMAIN: 'mg.test' });
    assert.equal(canSendEmail(), false);
    process.env.APP_URL = 'https://kosmos.test/';
    assert.equal(canSendEmail(), true);
    assert.equal(appUrl(), 'https://kosmos.test');
    delete process.env.MAILGUN_API_KEY;
    assert.equal(canSendEmail(), false);
});

test('Mailgun gets the message, with tracking off', async () => {
    setEnv({ MAILGUN_API_KEY: 'k', MAILGUN_DOMAIN: 'mg.test' });
    let call;
    axios.post = async (url, body, options) => { call = { url, body, options }; };
    await sendEmail({ to: 'a@b.co', subject: 'Hi', text: 'Hello' });
    assert.equal(call.url, 'https://api.mailgun.net/v3/mg.test/messages');
    assert.equal(call.body.get('to'), 'a@b.co');
    assert.equal(call.body.get('from'), 'Kosmos <no-reply@mg.test>');
    assert.equal(call.body.get('o:tracking'), 'no');
    assert.deepEqual(call.options.auth, { username: 'api', password: 'k' });
});

test('a failure does not repeat the API key or the email', async () => {
    setEnv({ MAILGUN_API_KEY: 'secret-key', MAILGUN_DOMAIN: 'mg.test' });
    axios.post = async () => { throw Object.assign(new Error('x'), { config: { auth: 'secret-key' }, response: { status: 401, data: 'Forbidden' } }); };
    await assert.rejects(sendEmail({ to: 'a@b.co', subject: 'Hi', text: 'private link' }), (err) => {
        assert.match(err.message, /401/);
        assert.ok(!/secret-key|private link/.test(err.message + JSON.stringify(err)));
        return true;
    });
});
