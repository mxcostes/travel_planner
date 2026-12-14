const test = require('node:test');
const assert = require('node:assert/strict');

const { canChangeItem, ownerForNewItem, splitItems, visibleItemsWhere } = require('../controllers/packingAccess');

test('members see shared items and only their own personal items', () => {
    const { sql, params } = visibleItemsWhere(7, 3);
    assert.match(sql, /user_id IS NULL OR user_id = \?/);
    assert.deepEqual(params, [7, 3]);
});

test('anyone can change their own item, nobody else can', () => {
    assert.equal(canChangeItem({ user_id: 3 }, 'viewer', 3), true);
    assert.equal(canChangeItem({ user_id: 3 }, 'viewer', '3'), true);
    assert.equal(canChangeItem({ user_id: 3 }, 'owner', 4), false);
});

test('only editors and owners can change shared items', () => {
    assert.equal(canChangeItem({ user_id: null }, 'owner', 1), true);
    assert.equal(canChangeItem({ user_id: null }, 'editor', 1), true);
    assert.equal(canChangeItem({ user_id: null }, 'viewer', 1), false);
    assert.equal(canChangeItem(null, 'owner', 1), false);
});

test('solo trips save items as shared so they survive sharing the trip later', () => {
    assert.equal(ownerForNewItem({ wantShared: false, role: 'owner', userId: 1, memberCount: 1 }), null);
});

test('shared trips save items as personal unless an editor shares them', () => {
    assert.equal(ownerForNewItem({ wantShared: false, role: 'editor', userId: 2, memberCount: 3 }), 2);
    assert.equal(ownerForNewItem({ wantShared: true, role: 'editor', userId: 2, memberCount: 3 }), null);
    assert.equal(ownerForNewItem({ wantShared: true, role: 'viewer', userId: 5, memberCount: 3 }), 5);
});

test('splitItems separates group gear from personal items', () => {
    const { sharedItems, myItems } = splitItems([{ item_id: 1, user_id: null }, { item_id: 2, user_id: 4 }]);
    assert.deepEqual(sharedItems.map(i => i.item_id), [1]);
    assert.deepEqual(myItems.map(i => i.item_id), [2]);
});
