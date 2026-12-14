// Packing-list items are either shared ("group gear", user_id NULL) or one
// member's own (user_id set). Everyone on the trip sees the shared items; only
// the owner of a personal item sees it.

// SQL condition (and its params) for the items one member can see.
function visibleItemsWhere(tripId, userId) {
    return { sql: "trip_id = ? AND (user_id IS NULL OR user_id = ?)", params: [tripId, userId] };
}

// A member can always change their own items, whatever their role. Shared
// items follow the trip's roles: editors and owners only.
function canChangeItem(item, role, userId) {
    if (!item) return false;
    if (item.user_id != null) return Number(item.user_id) === Number(userId);
    return role === 'owner' || role === 'editor';
}

// The user_id a new item is saved under. On a trip nobody else is on there is
// no "mine vs ours", so items are saved shared: if the trip is shared later,
// they show up as group gear rather than vanishing for the new members.
// On a shared trip new items are personal unless the member asked to share
// them and is allowed to change the shared list.
function ownerForNewItem({ wantShared, role, userId, memberCount }) {
    if (memberCount <= 1) return role === 'viewer' ? userId : null;
    if (wantShared && (role === 'owner' || role === 'editor')) return null;
    return userId;
}

// Split items into the two lists the page shows.
function splitItems(items) {
    return {
        sharedItems: items.filter(item => item.user_id == null),
        myItems: items.filter(item => item.user_id != null)
    };
}

module.exports = { visibleItemsWhere, canChangeItem, ownerForNewItem, splitItems };
