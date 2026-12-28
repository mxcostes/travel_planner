const test = require('node:test');
const assert = require('node:assert/strict');
const { computeSettleUp } = require('../controllers/settleUp');

const maya = { user_id: 1, username: 'maya' }, theo = { user_id: 2, username: 'theo' };
const paid = (id, name, amount, currency = 'USD') => ({ paid_by_user_id: id, paid_by_username: name, amount: String(amount), currency });

test('an even split between the people on the trip', () => {
    const { USD } = computeSettleUp([paid(1, 'maya', 100), paid(2, 'theo', 40)], [maya, theo]);
    assert.deepEqual(USD.transactions, [{ from: 'theo', to: 'maya', amount: 30 }]);
    assert.deepEqual(USD.outsiders, []);
});

test('someone who paid and left is owed all of it back', () => {
    const { USD } = computeSettleUp([paid(3, 'robin', 90)], [maya, theo]);
    assert.deepEqual(USD.transactions, [{ from: 'maya', to: 'robin', amount: 45 }, { from: 'theo', to: 'robin', amount: 45 }]);
    assert.deepEqual(USD.outsiders, ['robin']);
    assert.equal(USD.unattributedAmount, 0);
});

test('mixed payers: everyone ends up having paid an equal share', () => {
    const { USD } = computeSettleUp([paid(1, 'maya', 100), paid(3, 'robin', 50), paid(2, 'theo', 10)], [maya, theo]);
    const net = { maya: 100, theo: 10, robin: 50 };
    USD.transactions.forEach(({ from, to, amount }) => { net[from] += amount; net[to] -= amount; });
    assert.deepEqual(net, { maya: 80, theo: 80, robin: 0 });
});

test('one person left on the trip owes whoever paid and went', () => {
    const { EUR } = computeSettleUp([paid(3, 'robin', 60, 'EUR'), paid(1, 'maya', 20, 'EUR')], [maya]);
    assert.deepEqual(EUR.transactions, [{ from: 'maya', to: 'robin', amount: 60 }]);
});

test('an expense with no payer is still flagged, and only in its currency', () => {
    const result = computeSettleUp([paid(null, null, 30), paid(3, 'robin', 10, 'EUR')], [maya, theo]);
    assert.equal(result.USD.unattributedAmount, 30);
    assert.deepEqual(result.USD.outsiders, []);
    assert.equal(result.EUR.unattributedAmount, 0);
});
