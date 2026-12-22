const test = require('node:test');
const assert = require('node:assert/strict');
const { duplicateDecision, holdUpload, takeUpload } = require('../controllers/duplicateCheck');
const { findItineraryDuplicate, findExpenseDuplicate, findPackingDuplicate } = require('../controllers/importDuplicates');

test('the confirm page choice is read from duplicate_action', () => {
    assert.equal(duplicateDecision({}), null);
    assert.deepEqual(duplicateDecision({ duplicate_action: 'add' }), { type: 'add' });
    assert.deepEqual(duplicateDecision({ duplicate_action: 'update:42' }), { type: 'update', id: 42 });
    assert.equal(duplicateDecision({ duplicate_action: 'update:42; DROP' }), null);
});

test('a held upload comes back only to whoever uploaded it, and only unaltered', () => {
    const as = (id, token) => ({ session: { user: { id } }, body: { upload_token: token } });
    const token = holdUpload(as(1), { key: '17-café.pdf', originalname: 'café.pdf' });
    const other = holdUpload(as(1), { key: '18-b.pdf', originalname: 'b.pdf' });
    assert.deepEqual(takeUpload(as(1, token)), { key: '17-café.pdf', name: 'café.pdf' });
    assert.deepEqual(takeUpload(as(1, other)), { key: '18-b.pdf', name: 'b.pdf' }); // holding one doesn't disturb another
    assert.equal(takeUpload(as(2, token)), null);
    assert.equal(takeUpload({ session: {}, body: { upload_token: token } }), null);

    const forged = Buffer.from(JSON.stringify(['17-secret.pdf', 'x.pdf', 1])).toString('base64url');
    for (const bad of [forged, `${forged}.`, `${forged}.${token.split('.')[1]}`, '17-secret.pdf', '', undefined]) {
        assert.equal(takeUpload(as(1, bad)), null);
    }
    assert.equal(holdUpload(as(1), null), '');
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
