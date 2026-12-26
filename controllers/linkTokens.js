const crypto = require('crypto');

// Random tokens for links sent by email (password resets, trip invites). The
// link holds the token; the database holds only its hash, so a leaked table
// can't be used to open anything.
const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const isToken = (token) => typeof token === 'string' && /^[\w-]{43}$/.test(token);

module.exports = { newToken, hashToken, isToken };
