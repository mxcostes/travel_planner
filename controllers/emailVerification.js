const { newToken, hashToken, isToken } = require('./linkTokens');

// Confirming that an account's email address is right. Nothing is locked
// until then: the home page shows a reminder, because a mistyped address
// means password reset emails never arrive.

const LINK_DAYS = 7;

// Saves a new confirmation link and returns a function that emails it, so the
// caller can answer without waiting for the email. Earlier links still work.
async function prepareVerification(db, { sendEmail, appUrl }, { userId, username, email }) {
    const token = newToken();
    const tokenHash = hashToken(token);
    await db.query('DELETE FROM email_verifications WHERE user_id = ? AND expires_at <= NOW()', [userId]);
    await db.query(
        `INSERT INTO email_verifications (token_hash, user_id, email, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL ${LINK_DAYS} DAY)`,
        [tokenHash, userId, email]
    );

    return async () => {
        try {
            await sendEmail({
                to: email,
                subject: 'Confirm your email for Kosmos',
                text: `Hi ${username},

Please confirm that this is your email address:

${appUrl()}/auth/verify-email?token=${token}

The link works for ${LINK_DAYS} days. We use this address if you ever need to reset your password.

If you don't have a Kosmos account, someone probably mistyped their address. You can ignore this email.`
            });
        } catch (err) {
            // So the reminder doesn't say a link is on its way.
            await db.query('DELETE FROM email_verifications WHERE token_hash = ?', [tokenHash]);
            throw err;
        }
    };
}

// The address a link confirms, or null if the link is no longer good.
async function findVerification(db, token) {
    if (!isToken(token)) return null;
    const [[row]] = await db.query(
        `SELECT u.user_id, u.email FROM email_verifications v
         JOIN users u ON u.user_id = v.user_id AND u.email = v.email
         WHERE v.token_hash = ? AND v.expires_at > NOW()`,
        [hashToken(token)]
    );
    return row || null;
}

// Returns whether the link was good.
async function verifyEmail(db, token) {
    const found = await findVerification(db, token);
    if (!found) return false;
    // Only while the address is still the one the link was sent to.
    const [result] = await db.query(
        'UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE user_id = ? AND email = ?',
        [found.user_id, found.email]
    );
    if (!result.affectedRows) return false;
    await db.query('DELETE FROM email_verifications WHERE user_id = ?', [found.user_id]);
    return true;
}

// For the reminder: { email, sent } while the address isn't confirmed, null
// once it is. sent is whether a link that still works has been emailed.
async function unconfirmedEmail(db, userId) {
    const [[user]] = await db.query(
        `SELECT email, EXISTS (SELECT 1 FROM email_verifications v WHERE v.user_id = u.user_id AND v.expires_at > NOW()) AS sent
         FROM users u WHERE u.user_id = ? AND u.email_verified_at IS NULL`,
        [userId]
    );
    return user ? { email: user.email, sent: Boolean(user.sent) } : null;
}

// Corrects an address that hasn't been confirmed. Links sent to the old one
// stop working, or whoever owns it could reset the password. Returns false if
// the address was confirmed in the meantime.
async function changeUnconfirmedEmail(db, userId, email) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [result] = await conn.query('UPDATE users SET email = ? WHERE user_id = ? AND email_verified_at IS NULL', [email, userId]);
        if (result.affectedRows) {
            await conn.query('DELETE FROM email_verifications WHERE user_id = ?', [userId]);
            await conn.query('DELETE FROM password_resets WHERE user_id = ?', [userId]);
        }
        await conn.commit();
        return result.affectedRows > 0;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = { prepareVerification, findVerification, verifyEmail, unconfirmedEmail, changeUnconfirmedEmail };
