const crypto = require('crypto');
const { endSessions } = require('./passwordReset');
const { keepSettledShares } = require('./tripPayments');

// Deleting an account for good, from the account page. Someone with a password
// types it; someone who only logs in with Google gets a link by email instead.

const LINK_MINUTES = 60;

// The link's token is signed rather than stored: it only works for this account
// at this address, while logged in, and there is no account left to use it on twice.
const tokenKey = crypto.createHmac('sha256', process.env.SESSION_SECRET || crypto.randomBytes(32)).update('delete account').digest();
const sign = (user, expires) => crypto.createHmac('sha256', tokenKey).update(JSON.stringify([user.user_id, user.email, expires])).digest('base64url');

function deletionToken(user, now = Date.now()) {
    const expires = now + LINK_MINUTES * 60 * 1000;
    return `${expires}.${sign(user, expires)}`;
}

function isDeletionToken(token, user, now = Date.now()) {
    const match = typeof token === 'string' && /^(\d{13})\.([\w-]{43})$/.exec(token);
    if (!match || Number(match[1]) <= now) return false;
    return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(user, Number(match[1]))));
}

async function sendDeletionLink({ sendEmail, appUrl }, user) {
    await sendEmail({
        to: user.email,
        subject: 'Delete your Kosmos account',
        text: `Hi ${user.username},

To delete your Kosmos account and your trips for good, open this link in the browser where you're logged in:

${appUrl()}/account/delete?token=${deletionToken(user)}

You'll be asked once more before anything is deleted. The link stops working in ${LINK_MINUTES} minutes.

If you didn't ask for this, you can ignore this email. Nothing has been deleted.`
    });
}

/** What goes with the account: how many trips, and which of them other people are on. */
async function ownedTrips(db, userId) {
    const [trips] = await db.query(
        `SELECT t.trip_id, t.trip_name, (SELECT COUNT(*) FROM trip_users m WHERE m.trip_id = t.trip_id AND m.user_id <> t.user_id) AS others
         FROM trips t WHERE t.user_id = ? ORDER BY t.trip_name`,
        [userId]
    );
    return { count: trips.length, shared: trips.filter((trip) => trip.others > 0) };
}

/**
 * Deletes the account with its trips, own packing items, forwarded emails and
 * links (ON DELETE CASCADE), and logs it out everywhere. What the person added
 * to other people's trips stays there, without their name or email address.
 * Returns the stored files it used, for removeUnusedFiles (storedFiles.js).
 */
async function deleteAccount(db, userId) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const files = [];
        for (const sql of [
            'SELECT b.file_name AS file FROM bookings b JOIN trips t ON t.trip_id = b.trip_id WHERE t.user_id = ?',
            'SELECT e.receipt_file AS file FROM expenses e JOIN trips t ON t.trip_id = e.trip_id WHERE t.user_id = ?',
            'SELECT file_name AS file FROM pending_imports WHERE user_id = ?'
        ]) {
            const [rows] = await conn.query(sql, [userId]);
            files.push(...rows.map((row) => row.file));
        }
        const [others] = await conn.query("SELECT trip_id FROM trip_users WHERE user_id = ? AND role <> 'owner'", [userId]);
        for (const { trip_id } of others) await keepSettledShares(conn, trip_id, userId);
        await conn.query('UPDATE bookings SET added_by = NULL, source_sender = NULL WHERE added_by = ?', [userId]);
        await conn.query('DELETE FROM users WHERE user_id = ?', [userId]);
        await endSessions(conn, userId);
        await conn.commit();
        return files.filter(Boolean);
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = { deletionToken, isDeletionToken, sendDeletionLink, ownedTrips, deleteAccount };
