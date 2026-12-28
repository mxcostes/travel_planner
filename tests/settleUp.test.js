const test = require('node:test');
const assert = require('node:assert/strict');
const { computeSettleUp } = require('../controllers/settleUp');

const maya = { user_id: 1, username: 'maya' }, theo = { user_id: 2, username: 'theo' };
const paid = (id, name, amount, currency = 'USD') => ({ paid_by_user_id: id, paid_by_username: name, amount: String(amount), currency });

const flows = ({ transactions }) => transactions.map(({ from, to, amount }) => ({ from, to, amount: Math.round(amount * 100) / 100 }));
const sent = (from, to, amount) => ({ from_user_id: from, to_user_id: to, amount: String(amount), currency: 'USD' });

test('an even split between the people on the trip', () => {
    const { USD } = computeSettleUp([paid(1, 'maya', 100), paid(2, 'theo', 40)], [maya, theo]);
    assert.deepEqual(flows(USD), [{ from: 'theo', to: 'maya', amount: 30 }]);
    assert.deepEqual(USD.outsiders, []);
});

test('someone who paid and left is owed all of it back', () => {
    const { USD } = computeSettleUp([paid(3, 'robin', 90)], [maya, theo]);
    assert.deepEqual(flows(USD), [{ from: 'maya', to: 'robin', amount: 45 }, { from: 'theo', to: 'robin', amount: 45 }]);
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
    assert.deepEqual(flows(EUR), [{ from: 'maya', to: 'robin', amount: 60 }]);
});

test('an expense with no payer is still flagged, and only in its currency', () => {
    const result = computeSettleUp([paid(null, null, 30), paid(3, 'robin', 10, 'EUR')], [maya, theo]);
    assert.equal(result.USD.unattributedAmount, 30);
    assert.deepEqual(result.USD.outsiders, []);
    assert.equal(result.EUR.unattributedAmount, 0);
});

const robin = { user_id: 3, username: 'robin' };

test('a payment reduces what is owed, and a full one clears it', () => {
    const spent = [paid(1, 'maya', 100)];
    assert.deepEqual(flows(computeSettleUp(spent, [maya, theo], { payments: [sent(2, 1, 20)] }).USD), [{ from: 'theo', to: 'maya', amount: 30 }]);
    assert.deepEqual(flows(computeSettleUp(spent, [maya, theo], { payments: [sent(2, 1, 50)] }).USD), []);
});

test('payments rounded to a cent settle a split that does not divide', () => {
    const { USD } = computeSettleUp([paid(1, 'maya', 100)], [maya, theo, robin], { payments: [sent(2, 1, 33.33), sent(3, 1, 33.33)] });
    assert.deepEqual(flows(USD), []);
});

test('someone who left all square stays so, and later costs are not theirs', () => {
    const more = { payments: [sent(2, 1, 30)], keptShares: [{ user_id: 2, username: 'theo', currency: 'USD', amount: '30.0000' }] };
    assert.deepEqual(flows(computeSettleUp([paid(1, 'maya', 90)], [maya, robin], more).USD), [{ from: 'robin', to: 'maya', amount: 30 }]);
    const { USD } = computeSettleUp([paid(1, 'maya', 90), paid(1, 'maya', 20)], [maya, robin], more);
    assert.deepEqual(flows(USD), [{ from: 'robin', to: 'maya', amount: 40 }]);
    assert.deepEqual(USD.outsiders, []);
});

test('a kept share is ignored once they are back in the split', () => {
    const more = { keptShares: [{ user_id: 2, username: 'theo', currency: 'USD', amount: '30' }] };
    assert.deepEqual(flows(computeSettleUp([paid(1, 'maya', 90)], [maya, theo], more).USD), [{ from: 'theo', to: 'maya', amount: 45 }]);
});

test('a payment from a deleted account still counts for who got it', () => {
    const more = { payments: [sent(null, 1, 30)], keptShares: [{ user_id: null, username: null, currency: 'USD', amount: '30' }] };
    assert.deepEqual(flows(computeSettleUp([paid(1, 'maya', 90)], [maya, robin], more).USD), [{ from: 'robin', to: 'maya', amount: 30 }]);
});

test('a cent left over from rounding is not a debt', () => {
    const more = { payments: [sent(2, 1, 33.33), sent(3, 1, 33.33)], keptShares: [{ user_id: 2, username: 'theo', currency: 'USD', amount: '33.33' }] };
    assert.deepEqual(flows(computeSettleUp([paid(1, 'maya', 100)], [maya, robin], more).USD), []);
});
