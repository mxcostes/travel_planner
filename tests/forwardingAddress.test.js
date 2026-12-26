const test = require('node:test');
const assert = require('node:assert/strict');

const { forwardingAddress } = require('../controllers/forwardingAddress');

const saved = process.env.EMAIL_IMPORT_DOMAIN;
test.afterEach(() => {
    if (saved === undefined) delete process.env.EMAIL_IMPORT_DOMAIN;
    else process.env.EMAIL_IMPORT_DOMAIN = saved;
});

function fakeDb(token) {
    const updates = [];
    return {
        updates,
        query: async (sql, params) => {
            if (/^UPDATE/.test(sql)) updates.push(params);
            return [[{ forwarding_token: token }]];
        }
    };
}

test('uses the saved token', async () => {
    process.env.EMAIL_IMPORT_DOMAIN = 'import.test';
    const db = fakeDb('abc');
    assert.equal(await forwardingAddress(db, 3), 'abc@import.test');
    assert.equal(db.updates.length, 0);
});

test('makes and saves a token for an account without one', async () => {
    process.env.EMAIL_IMPORT_DOMAIN = 'import.test';
    const db = fakeDb(null);
    const address = await forwardingAddress(db, 3);
    assert.deepEqual(db.updates, [[address.split('@')[0], 3]]);
});

test('there is no address when email import is not set up', async () => {
    delete process.env.EMAIL_IMPORT_DOMAIN;
    assert.equal(await forwardingAddress(fakeDb('abc'), 3), null);
});
