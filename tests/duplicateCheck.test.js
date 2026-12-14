const test = require('node:test');
const assert = require('node:assert/strict');
const { duplicateDecision, takeUpload } = require('../controllers/duplicateCheck');
const { findItineraryDuplicate, findExpenseDuplicate, findPackingDuplicate } = require('../controllers/importDuplicates');

test('the confirm page choice is read from duplicate_action', () => {
    assert.equal(duplicateDecision({}), null);
    assert.deepEqual(duplicateDecision({ duplicate_action: 'add' }), { type: 'add' });
    assert.deepEqual(duplicateDecision({ duplicate_action: 'update:42' }), { type: 'update', id: 42 });
    assert.equal(duplicateDecision({ duplicate_action: 'update:42; DROP' }), null);
});

test('a held upload is only handed back once, and only for its own token', () => {
    const req = { session: { heldUploads: { abc: { key: 'k1', name: 'r.pdf' } } }, body: { upload_token: 'nope' } };
    assert.equal(takeUpload(req), null);
    req.body.upload_token = 'abc';
    assert.deepEqual(takeUpload(req), { key: 'k1', name: 'r.pdf' });
    assert.equal(takeUpload(req), null);
    assert.deepEqual(takeUpload({ file: { key: 'k2', originalname: 'x.pdf' }, body: {}, session: {} }), { key: 'k2', name: 'x.pdf' });
});

test('hand-typed items find their saved look-alikes', () => {
    const activity = findItineraryDuplicate(
        { activity_name: 'Vatican Museums tour', activity_date: '2027-03-06', start_time: '10:00' },
        [{ activity_id: 5, activity_name: 'Vatican museums', activity_date: '2027-03-06', start_time: '09:00:00' }]
    );
    assert.equal(activity.row.activity_id, 5);

    const expense = findExpenseDuplicate(
        { category: 'Food', amount: '48.50', currency: 'EUR', description: 'Dinner', expense_date: '2027-03-06' },
        [{ expense_id: 2, category: 'Food', amount: '48.50', currency: 'EUR', description: 'Dinner at Roscioli', expense_date: '2027-03-06' }]
    );
    assert.equal(expense.row.expense_id, 2);

    assert.equal(findPackingDuplicate('Sunglasses', [{ item_id: 1, item_name: 'sunglasses' }]).row.item_id, 1);
    assert.equal(findPackingDuplicate('Hat', [{ item_id: 1, item_name: 'sunglasses' }]), null);
});
