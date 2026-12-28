const { newToken, hashToken, isToken } = require('./linkTokens');

// Password reset links (see linkTokens.js for how the token is kept).

const LINK_MINUTES = 60;
const MAX_LINKS = 3; // unexpired links per account, so nobody's inbox is flooded

// Emails a reset link if the address has an account. The caller answers the
// same way whether or not it does.
async function sendResetLink(db, { sendEmail, appUrl }, email) {
    const [[user]] = await db.query('SELECT user_id, username, email FROM users WHERE email = ?', [email]);
    if (!user) return false;

    await db.query('DELETE FROM password_resets WHERE user_id = ? AND expires_at <= NOW()', [user.user_id]);
    const [[open]] = await db.query('SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?', [user.user_id]);
    if (open.n >= MAX_LINKS) return false;

    const token = newToken();
    const tokenHash = hashToken(token);
    await db.query(
        `INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ${LINK_MINUTES} MINUTE)`,
        [tokenHash, user.user_id]
    );

    try {
        await sendEmail({
            // The saved address, not the typed one: the database treats some
            // different addresses (jose@ and josé@) as equal.
            to: user.email,
            subject: 'Reset your Kosmos password',
            text: `Hi ${user.username},

Use this link to choose a new Kosmos password:

${appUrl()}/auth/reset-password?token=${token}

It works once, and stops working in ${LINK_MINUTES} minutes.

If you didn't ask for this, you can ignore this email. Your password hasn't changed.`
        });
    } catch (err) {
        // A link that never arrived shouldn't count towards the limit.
        await db.query('DELETE FROM password_resets WHERE token_hash = ?', [tokenHash]);
        throw err;
    }
    return true;
}

async function isLinkValid(db, token) {
    if (!isToken(token)) return false;
    const [rows] = await db.query('SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > NOW()', [hashToken(token)]);
    return rows.length > 0;
}

// Logs an account out everywhere, except in the session to keep (if any).
// This is express-mysql-session's table; data is the session as JSON text.
const endSessions = (conn, userId, keep = '') => conn.query(
    "DELETE FROM sessions WHERE IF(JSON_VALID(data), JSON_EXTRACT(data, '$.user.id'), NULL) = ? AND session_id <> ?",
    [userId, keep]
);

// Saves the new password, uses up every link the account has, and logs it out
// everywhere. Returns false if the link is no longer good.
async function resetPassword(db, token, passwordHash) {
    if (!isToken(token)) return false;
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        // Locked, so the same link sent twice at once only works once.
        const [[link]] = await conn.query(
            'SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > NOW() FOR UPDATE',
            [hashToken(token)]
        );
        if (!link) {
            await conn.rollback();
            return false;
        }
        // Using an emailed link also shows that the address is theirs.
        await conn.query(
            'UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE user_id = ?',
            [passwordHash, link.user_id]
        );
        await conn.query('DELETE FROM password_resets WHERE user_id = ?', [link.user_id]);
        await endSessions(conn, link.user_id);
        await conn.commit();
        return true;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

// A new password from the account page, where the old one was just checked.
// Reset links stop working and other devices are logged out.
async function changePassword(db, { userId, passwordHash, sessionId }) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query('UPDATE users SET password_hash = ? WHERE user_id = ?', [passwordHash, userId]);
        await conn.query('DELETE FROM password_resets WHERE user_id = ?', [userId]);
        await endSessions(conn, userId, sessionId);
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = { sendResetLink, isLinkValid, resetPassword, changePassword, endSessions };
