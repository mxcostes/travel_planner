const axios = require('axios');
const { appUrl } = require('../config/mailer');

// Sign in with Google (OpenID Connect, server flow):
// https://developers.google.com/identity/openid-connect/openid-connect
// Needs GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, with
// <APP_URL>/auth/google/callback as an authorized redirect URI.
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const CLOCK_SKEW = 60; // seconds

const googleReady = () => Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET && appUrl());
const redirectUri = () => `${appUrl()}/auth/google/callback`;

// Where to send the browser. state and nonce are random, kept in the session.
function googleUrl({ state, nonce }) {
    return `${AUTH_URL}?${new URLSearchParams({
        client_id: process.env.GOOGLE_OAUTH_CLIENT_ID,
        redirect_uri: redirectUri(),
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account',
        state, nonce
    })}`;
}

// The person an ID token describes. Throws unless the token is Google's, for
// this app and for this attempt. The signature isn't checked, which Google
// allows for a token that came straight from its token endpoint over HTTPS:
// never pass one that arrived any other way.
function readIdToken(idToken, nonce, now = Date.now() / 1000) {
    const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1] || '', 'base64url').toString('utf8'));
    if (!ISSUERS.includes(claims.iss)) throw new Error('ID token has the wrong issuer');
    if (claims.aud !== process.env.GOOGLE_OAUTH_CLIENT_ID) throw new Error('ID token is for another app');
    if (!(claims.exp + CLOCK_SKEW > now)) throw new Error('ID token has expired');
    if (!nonce || claims.nonce !== nonce) throw new Error('ID token is for another attempt');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('ID token names nobody');

    const email = typeof claims.email === 'string' ? claims.email : '';
    const verified = claims.email_verified === true && Boolean(email);
    return {
        sub: claims.sub,
        email,
        name: typeof claims.name === 'string' ? claims.name : '',
        emailVerified: verified,
        // Google runs this mailbox, so it knows who owns it today. For other
        // addresses it only knows that the person had it at some point.
        googleRunsEmail: verified && (/@gmail\.com$/i.test(email) || Boolean(claims.hd))
    };
}

async function googlePerson(code, nonce) {
    let data;
    try {
        ({ data } = await axios.post(TOKEN_URL, new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_OAUTH_CLIENT_ID,
            client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
            redirect_uri: redirectUri(),
            grant_type: 'authorization_code'
        }), { timeout: 15000 }));
    } catch (err) {
        // axios errors carry the whole request, client secret included.
        const reason = err.response ? `${err.response.status} ${(err.response.data || {}).error || ''}` : err.code || 'no response';
        throw new Error(`Google refused the sign-in code: ${reason}`);
    }
    return readIdToken(data.id_token, nonce);
}

// What to do with someone Google vouches for:
//   login   they have used Google here before
//   link    their email has an account, safe to connect to Google
//   ask     their email has an account, but ask for its password first: the
//           address was never confirmed, so somebody else may have registered
//           it, or Google can't say who owns the address today
//   other   their email's account is connected to a different Google account
//   create  no account yet
async function matchAccount(db, person) {
    const [[known]] = await db.query('SELECT user_id, username FROM users WHERE google_sub = ?', [person.sub]);
    if (known) return { action: 'login', user: known };
    const [[user]] = await db.query('SELECT user_id, username, google_sub, email_verified_at FROM users WHERE email = ?', [person.email]);
    if (!user) return { action: 'create' };
    if (user.google_sub) return { action: 'other' };
    return { action: user.email_verified_at && person.googleRunsEmail ? 'link' : 'ask', user };
}

// Connects an account to Google. Returns false if it was connected already.
async function linkGoogle(db, userId, sub) {
    const [result] = await db.query(
        'UPDATE users SET google_sub = ?, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE user_id = ? AND google_sub IS NULL',
        [sub, userId]
    );
    return result.affectedRows > 0;
}

module.exports = { googleReady, googleUrl, googlePerson, readIdToken, matchAccount, linkGoogle };
