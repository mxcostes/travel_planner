const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { emailLimiter } = require('../middleware/rateLimits');
const { typed, usernameProblem, passwordProblem, duplicateField } = require('../controllers/accountFields');
const { unconfirmedEmail } = require('../controllers/emailVerification');
const { sendResetLink, changePassword } = require('../controllers/passwordReset');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');

// The account page: username, email and password. Changing the email address
// has its own page (routes/emailVerification.js).

router.use(async (req, res, next) => {
    if (!req.session.user || !req.session.user.id) return res.redirect('/auth/login');
    res.set('Cache-Control', 'no-store');
    try {
        const [[account]] = await db.query(
            'SELECT user_id, username, email, email_verified_at, password_hash, google_sub FROM users WHERE user_id = ?',
            [req.session.user.id]
        );
        if (!account) return res.redirect('/auth/login');
        req.account = account;
        next();
    } catch (err) {
        failed(res, err);
    }
});

function failed(res, err) {
    console.error('❌ Account page failed:', err);
    res.status(500).send('Something went wrong. Please try again.');
}

const SAVED = ['username', 'email', 'password', 'password-link'];

async function show(req, res, { errors = {}, username } = {}) {
    const { account } = req;
    res.render('pages/account', {
        account: {
            email: account.email,
            confirmed: Boolean(account.email_verified_at),
            hasPassword: Boolean(account.password_hash),
            google: Boolean(account.google_sub)
        },
        username: username === undefined ? account.username : username,
        errors,
        saved: SAVED.includes(req.query.saved) ? req.query.saved : null,
        emailWorks: canSendEmail(),
        unconfirmed: canSendEmail() ? await unconfirmedEmail(db, account.user_id) : null,
        confirmResult: req.query.confirm
    });
}

router.get('/', (req, res) => show(req, res).catch(err => failed(res, err)));

// A failed form is shown again at its own address, so reloading that goes back.
router.get(['/username', '/password', '/password-link'], (req, res) => res.redirect('/account'));

router.post('/username', async (req, res) => {
    const username = typed(req.body.username);
    try {
        const problem = usernameProblem(username);
        if (problem) return await show(req, res, { username, errors: { username: problem } });
        await db.query('UPDATE users SET username = ? WHERE user_id = ?', [username, req.account.user_id]);
        req.session.user.username = username;
        res.redirect('/account?saved=username');
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY' && duplicateField(err) === 'username') {
            return show(req, res, { username, errors: { username: 'That username is taken. Try another.' } }).catch(e => failed(res, e));
        }
        failed(res, err);
    }
});

router.post('/password', emailLimiter, async (req, res) => {
    const { currentPassword, password } = req.body;
    const { account } = req;
    if (!account.password_hash) return res.redirect('/account'); // they set one by email instead
    try {
        const errors = {};
        if (typeof currentPassword !== 'string' || !(await bcrypt.compare(currentPassword, account.password_hash))) {
            errors.currentPassword = "That password isn't right.";
        }
        const problem = passwordProblem(password);
        if (problem) errors.password = problem;
        if (Object.keys(errors).length) return await show(req, res, { errors });

        await changePassword(db, { userId: account.user_id, passwordHash: await bcrypt.hash(password, 10), sessionId: req.sessionID });
        res.redirect('/account?saved=password');
    } catch (err) {
        failed(res, err);
    }
});

// Someone who signed up with Google has no password to type, so adding one
// goes through their email, like a forgotten password.
router.post('/password-link', emailLimiter, async (req, res) => {
    if (req.account.password_hash || !canSendEmail()) return res.redirect('/account');
    try {
        // False means recent links are still unused, so one is in their inbox.
        await sendResetLink(db, { sendEmail, appUrl }, req.account.email);
        res.redirect('/account?saved=password-link');
    } catch (err) {
        console.error('❌ Could not send a link to add a password:', err.message);
        show(req, res, { errors: { passwordLink: "We couldn't send the link. Please try again later." } }).catch(e => failed(res, e));
    }
});

module.exports = router;
