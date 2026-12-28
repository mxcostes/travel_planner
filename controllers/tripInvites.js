const { newToken, hashToken, isToken } = require('./linkTokens');

// Invites to a trip for people without a Kosmos account. Whoever opens the
// link can join, under whichever email they sign up with, and that uses the
// invite up. People who already have an account are added straight away
// instead (POST /trips/:trip_id/share).

const INVITE_DAYS = 14;
const ROLES = ['viewer', 'editor'];
const isRole = (role) => ROLES.includes(role);

// Saves an invite and returns its token. Inviting the same address again
// replaces the earlier invite, so only the newest link works.
async function createInvite(db, { tripId, email, role, hideExpenses, invitedBy }) {
    const token = newToken();
    await db.query(
        `INSERT INTO trip_invites (trip_id, email, role, hide_expenses, token_hash, invited_by, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW() + INTERVAL ${INVITE_DAYS} DAY)
         ON DUPLICATE KEY UPDATE role = VALUES(role), hide_expenses = VALUES(hide_expenses),
            token_hash = VALUES(token_hash), invited_by = VALUES(invited_by), expires_at = VALUES(expires_at)`,
        [tripId, email, role, hideExpenses ? 1 : 0, hashToken(token), invitedBy]
    );
    return token;
}

// A new link for an invite already sent. The old link stops working. Returns
// the token and address, or null if the trip has no such invite.
async function renewInvite(db, tripId, inviteId) {
    const [[invite]] = await db.query('SELECT email FROM trip_invites WHERE invite_id = ? AND trip_id = ?', [inviteId, tripId]);
    if (!invite) return null;
    const token = newToken();
    await db.query(
        `UPDATE trip_invites SET token_hash = ?, expires_at = NOW() + INTERVAL ${INVITE_DAYS} DAY WHERE invite_id = ? AND trip_id = ?`,
        [hashToken(token), inviteId, tripId]
    );
    return { token, email: invite.email };
}

async function listInvites(db, tripId) {
    const [rows] = await db.query(
        `SELECT invite_id, email, role, hide_expenses, expires_at <= NOW() AS expired
         FROM trip_invites WHERE trip_id = ? ORDER BY created_at, invite_id`,
        [tripId]
    );
    return rows;
}

// What the invite page shows, or null if the link is no longer good.
async function findInvite(db, token) {
    if (!isToken(token)) return null;
    const [[invite]] = await db.query(
        `SELECT i.trip_id, i.role, t.trip_name, u.username AS inviter,
            DATE_FORMAT(t.start_date, '%b %e, %Y') AS start_date, DATE_FORMAT(t.end_date, '%b %e, %Y') AS end_date
         FROM trip_invites i
         JOIN trips t ON t.trip_id = i.trip_id
         JOIN users u ON u.user_id = i.invited_by
         WHERE i.token_hash = ? AND i.expires_at > NOW()`,
        [hashToken(token)]
    );
    return invite || null;
}

// Puts the user on the trip. Returns the trip's id, or null if the link is no
// longer good. Someone already on the trip keeps the access they have, and the
// invite stays for the person it was meant for.
async function acceptInvite(db, token, userId) {
    if (!isToken(token)) return null;
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        // Locked, so one link used by two people at once lets only one in.
        const [[invite]] = await conn.query(
            'SELECT invite_id, trip_id, role, hide_expenses FROM trip_invites WHERE token_hash = ? AND expires_at > NOW() FOR UPDATE',
            [hashToken(token)]
        );
        if (!invite) {
            await conn.rollback();
            return null;
        }
        const [[member]] = await conn.query('SELECT user_id FROM trip_users WHERE trip_id = ? AND user_id = ?', [invite.trip_id, userId]);
        if (!member) {
            await conn.query(
                'INSERT INTO trip_users (trip_id, user_id, role, hide_expenses) VALUES (?, ?, ?, ?)',
                [invite.trip_id, userId, invite.role, invite.hide_expenses]
            );
            await conn.query('DELETE FROM trip_invites WHERE invite_id = ?', [invite.invite_id]);
        }
        await conn.commit();
        return invite.trip_id;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

// One line, not too long: names are typed by users and end up in an email.
const oneLine = (text, max) => {
    const line = String(text).replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function inviteEmail({ to, inviter, tripName, url }) {
    const who = oneLine(inviter, 50);
    return {
        to,
        subject: `${who} invited you to a trip on Kosmos`,
        text: `Hi,

${who} is planning "${oneLine(tripName, 100)}" on Kosmos and invited you to join. Kosmos keeps a trip's itinerary, bookings and packing list in one place.

Join the trip here. If you don't have an account, you can create one for free:

${url}

The link works once, for ${INVITE_DAYS} days.

If you don't know ${who}, you can ignore this email.`
    };
}

module.exports = { INVITE_DAYS, isRole, createInvite, renewInvite, listInvites, findInvite, acceptInvite, inviteEmail, oneLine };
