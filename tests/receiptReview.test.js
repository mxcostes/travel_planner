const test = require('node:test');
const assert = require('node:assert/strict');
const { receiptExpense } = require('../controllers/receiptReview');
const { holdUpload, heldUpload, takeUpload } = require('../controllers/duplicateCheck');

test('a receipt read in full has nothing missing', () => {
    assert.deepEqual(receiptExpense({ category: 'Food', amount: '27.80', currency: 'eur', description: ' Lunch ', expense_date: '2027-03-14' }), {
        expense: { category: 'Food', amount: 27.8, currency: 'EUR', description: 'Lunch', expense_date: '2027-03-14' }, missing: []
    });
});

test('what the receipt did not show is left blank and named', () => {
    const { expense, missing } = receiptExpense({ category: 'Snacks', amount: 'unclear', currency: null, expense_date: 'March' });
    assert.deepEqual(expense, { category: '', amount: null, currency: 'USD', description: '', expense_date: '' });
    assert.deepEqual(missing, ['category', 'amount', 'currency', 'date']);
    assert.deepEqual(receiptExpense({ category: 'Food', amount: 0, currency: 'USD', expense_date: '2027-13-45' }).missing, ['date']);
});

test('a held receipt can be looked at until it is taken, only with its own token', () => {
    const req = { session: {}, body: {} };
    const token = holdUpload(req, { key: 'k1', originalname: 'r.jpg' });
    assert.deepEqual(heldUpload(req, token), { key: 'k1', name: 'r.jpg' });
    assert.equal(heldUpload(req, 'other'), null);
    assert.equal(heldUpload(req, 'constructor'), null);
    assert.equal(heldUpload({ session: {} }, token), null);
    req.body.upload_token = token;
    assert.equal(takeUpload(req).key, 'k1');
    assert.equal(heldUpload(req, token), null);
});
