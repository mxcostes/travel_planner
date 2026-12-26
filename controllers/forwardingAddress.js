const crypto = require('crypto');

// The address a user forwards booking emails to. Accounts from before email
// import have no token yet, so one is made the first time it is needed.
async function forwardingToken(db, userId) {
    const [[user]] = await db.query('SELECT forwarding_token FROM users WHERE user_id = ?', [userId]);
    if (user.forwarding_token) return user.forwarding_token;
    const token = crypto.randomBytes(9).toString('base64url');
    await db.query('UPDATE users SET forwarding_token = ? WHERE user_id = ?', [token, userId]);
    return token;
}

// null when this copy of the app doesn't receive email.
async function forwardingAddress(db, userId) {
    const domain = process.env.EMAIL_IMPORT_DOMAIN;
    return domain ? `${await forwardingToken(db, userId)}@${domain}` : null;
}

module.exports = { forwardingToken, forwardingAddress };
