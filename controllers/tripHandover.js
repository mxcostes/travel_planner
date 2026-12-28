const { oneLine } = require('./tripInvites');

// Making someone else on a trip its owner. trips.user_id and the 'owner' role
// in trip_users always name the same person: deleting an account deletes the
// trips it has in trips.user_id.

/**
 * Hands the trip over; the old owner stays on as an editor. Returns whether it
 * happened: not when `from` no longer owns the trip or `to` isn't on it.
 */
async function handOver(db, { tripId, from, to }) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        // Locked, so two handovers at once can't leave two owners.
        const [[trip]] = await conn.query('SELECT user_id FROM trips WHERE trip_id = ? FOR UPDATE', [tripId]);
        const [[member]] = await conn.query("SELECT user_id FROM trip_users WHERE trip_id = ? AND user_id = ? AND role <> 'owner' FOR UPDATE", [tripId, to]);
        if (!trip || trip.user_id !== from || !member) {
            await conn.rollback();
            return false;
        }
        await conn.query('UPDATE trips SET user_id = ? WHERE trip_id = ?', [member.user_id, tripId]);
        await conn.query("UPDATE trip_users SET role = 'editor', hide_expenses = 0 WHERE trip_id = ? AND user_id = ?", [tripId, from]);
        // Back on their own lists if they had archived it: it's theirs to look after now.
        await conn.query("UPDATE trip_users SET role = 'owner', hide_expenses = 0, archived_at = NULL WHERE trip_id = ? AND user_id = ?", [tripId, member.user_id]);
        // Or open invites would go when the old owner's account does.
        await conn.query('UPDATE trip_invites SET invited_by = ? WHERE trip_id = ?', [member.user_id, tripId]);
        await conn.commit();
        return true;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

function handoverEmail({ to, username, from, tripName, url }) {
    const who = oneLine(from, 50);
    return {
        to,
        subject: `${who} made you the owner of a trip on Kosmos`,
        text: `Hi ${username},

${who} made you the owner of "${oneLine(tripName, 100)}". You can now share it, change who can edit it, hand it over or delete it. ${who} can still edit it, unless you remove them.

${url}

If you delete the trip or your account, it's deleted for everyone on it.`
    };
}

module.exports = { handOver, handoverEmail };
