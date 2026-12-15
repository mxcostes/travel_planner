const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanConfirmation } = require('../controllers/bookingSave');

test('cleanConfirmation trims, caps at 100 characters, and blanks to null', () => {
    assert.equal(cleanConfirmation('  AB3-X9Q '), 'AB3-X9Q');
    assert.equal(cleanConfirmation(''), null);
    assert.equal(cleanConfirmation('   '), null);
    assert.equal(cleanConfirmation(undefined), null);
    assert.equal(cleanConfirmation('x'.repeat(150)).length, 100);
});
