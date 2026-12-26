const test = require('node:test');
const assert = require('node:assert/strict');

const { checkSignup, duplicateField, isEmail, passwordProblem, typed } = require('../controllers/accountFields');

test('a good sign-up form passes, with spaces around the name and email removed', () => {
    const { values, errors } = checkSignup({ username: ' maya ', email: ' maya@example.com ', password: 'long enough' });
    assert.deepEqual(values, { username: 'maya', email: 'maya@example.com' });
    assert.deepEqual(errors, {});
});

test('each field gets its own message', () => {
    const { values, errors } = checkSignup({ username: '   ', email: 'maya@example', password: 'short' });
    assert.deepEqual(Object.keys(errors), ['username', 'email', 'password']);
    assert.equal(values.email, 'maya@example');
});

test('values too long for their column are refused', () => {
    assert.ok(checkSignup({ username: 'x'.repeat(51), email: 'a@b.co', password: 'long enough' }).errors.username);
    assert.equal(isEmail('x'.repeat(96) + '@b.co'), false);
});

test('an email must be a single plain address', () => {
    assert.equal(isEmail('first.last+trip@mail.example.co.uk'), true);
    for (const bad of ['', 'maya', 'a@b', 'a@b.co,c@d.co', 'Maya <a@b.co>', 'a b@c.co', 'a@b.co.']) assert.equal(isEmail(bad), false, bad);
});

test('passwords need 8 characters and must fit what bcrypt reads', () => {
    assert.ok(passwordProblem(undefined));
    assert.ok(passwordProblem(['12345678']));
    assert.ok(passwordProblem('1234567'));
    assert.equal(passwordProblem('12345678'), null);
    assert.equal(passwordProblem('x'.repeat(72)), null);
    assert.ok(passwordProblem('é'.repeat(37))); // 74 bytes
});

test('a list or object sent in place of text counts as empty', () => {
    assert.equal(typed({ email: 1 }), '');
    assert.equal(typed(['a']), '');
});

test('duplicate errors name the field, whatever was typed', () => {
    const field = (sqlMessage) => duplicateField({ sqlMessage });
    assert.equal(field("Duplicate entry 'maya' for key 'users.username'"), 'username');
    assert.equal(field("Duplicate entry 'a@b.co' for key 'email'"), 'email');
    assert.equal(field("Duplicate entry 'for key 'email'' for key 'users.username'"), 'username');
    assert.equal(field("Duplicate entry 'x' for key 'users.forwarding_token'"), null);
});
