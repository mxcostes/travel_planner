const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/db');
const { appUrl } = require('../config/mailer');
const { loginLimiter, signupLimiter } = require('../middleware/rateLimits');
const { typed, isEmail, usernameProblem, duplicateField } = require('../controllers/accountFields');
const { newToken } = require('../controllers/linkTokens');
const { startSession, afterLogin, afterSignup } = require('../controllers/signIn');
const { googleReady, googleUrl, googlePerson, matchAccount, linkGoogle } = require('../controllers/googleAuth');

const PENDING_MINUTES = 15;
const failed = (res, problem = 'google') => res.redirect(`/auth/login?problem=${problem}`);

router.use('/google', (req, res, next) => {
    if (!googleReady()) return res.redirect('/auth/login');
    res.set('Cache-Control', 'no-store');
    next();
});

router.get('/google', (req, res) => {
    // Google sends people back to APP_URL, where a session started on another
    // address of the site (www, or Railway's own) doesn't exist. Move first.
    if (req.get('host') !== new URL(appUrl()).host && !req.query.moved) {
        return res.redirect(`${appUrl()}/auth/google?moved=1`);
    }
    req.session.google = { state: newToken(), nonce: newToken() };
    res.redirect(googleUrl(req.session.google));
});

router.get('/google/callback', async (req, res) => {
    const attempt = req.session.google;
    delete req.session.google; // each attempt can come back once
    // state shows that this browser asked for this sign-in.
    if (!attempt || typeof req.query.state !== 'string' || req.query.state !== attempt.state) return failed(res);
    if (req.query.error === 'access_denied') return res.redirect('/auth/login'); // they pressed Cancel
    if (typeof req.query.code !== 'string') return failed(res);

    try {
        const person = await googlePerson(req.query.code, attempt.nonce);
        if (!person.emailVerified || !isEmail(person.email)) return failed(res, 'google-email');

        const { action, user } = await matchAccount(db, person);
        if (action === 'other') return failed(res, 'google-other');
        if (action === 'login' || (action === 'link' && await linkGoogle(db, user.user_id, person.sub))) {
            await startSession(req, { id: user.user_id, username: user.username });
            return res.redirect(afterLogin(req));
        }
        req.session.googlePerson = { sub: person.sub, email: person.email, name: person.name, until: Date.now() + PENDING_MINUTES * 60 * 1000 };
        res.redirect(action === 'create' ? '/auth/google/new' : '/auth/google/connect');
    } catch (err) {
        console.error('❌ Google sign-in failed:', err.message);
        failed(res);
    }
});

// Both pages below continue a sign-in Google has already vouched for.
function needsPerson(req, res, next) {
    const person = req.session.googlePerson;
    if (!person || person.until < Date.now()) return failed(res, 'google-late');
    res.locals.person = person;
    next();
}

// A new account: only a username is missing.
router.get('/google/new', needsPerson, (req, res) => {
    const { name, email } = res.locals.person;
    res.render('auth/google_new', { username: (typed(name) || email.split('@')[0]).slice(0, 50) });
});

function checkUsername(req, res, next) {
    const username = typed(req.body.username);
    const problem = usernameProblem(username);
    if (problem) return res.render('auth/google_new', { username, problem });
    next();
}

router.post('/google/new', needsPerson, checkUsername, signupLimiter, async (req, res) => {
    const username = typed(req.body.username);
    const { sub, email } = res.locals.person;
    try {
        // No password: they can add one with "Forgot password?".
        const [result] = await db.query(
            'INSERT INTO users (username, email, password_hash, forwarding_token, google_sub, email_verified_at) VALUES (?, ?, NULL, ?, ?, NOW())',
            [username, email, crypto.randomBytes(9).toString('base64url'), sub]
        );
        await startSession(req, { id: result.insertId, username });
        res.redirect(await afterSignup(req));
    } catch (err) {
        const taken = err.code === 'ER_DUP_ENTRY' && duplicateField(err);
        if (taken === 'username') return res.render('auth/google_new', { username, problem: 'That username is taken. Try another.' });
        console.error('❌ Could not create an account from Google:', err);
        failed(res); // e.g. the form was sent twice: signing in again now finds the account
    }
});

// The email has an account already: its password shows that it is theirs.
router.get('/google/connect', needsPerson, (req, res) => res.render('auth/google_connect'));

router.post('/google/connect', needsPerson, loginLimiter, async (req, res) => {
    const { sub, email } = res.locals.person;
    const { password } = req.body;
    try {
        const [[user]] = await db.query('SELECT user_id, username, password_hash FROM users WHERE email = ? AND google_sub IS NULL', [email]);
        if (!user) return res.redirect('/auth/google');
        if (typeof password !== 'string' || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
            return res.render('auth/google_connect', { problem: "That password isn't right." });
        }
        await linkGoogle(db, user.user_id, sub);
        await startSession(req, { id: user.user_id, username: user.username });
        res.redirect(afterLogin(req));
    } catch (err) {
        console.error('❌ Could not connect an account to Google:', err);
        res.render('auth/google_connect', { problem: 'Something went wrong. Please try again.' });
    }
});

module.exports = router;
