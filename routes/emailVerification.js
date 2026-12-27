const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { emailLimiter } = require('../middleware/rateLimits');
const { typed, isEmail, duplicateField } = require('../controllers/accountFields');
const { prepareVerification, findVerification, verifyEmail, unconfirmedEmail, changeEmail } = require('../controllers/emailVerification');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');

// The page a confirmation link opens. It takes a button press, because some
// mail scanners open every link, which would confirm a stranger's address.
// Works logged out: the email may be opened on another device.
router.get('/verify-email', async (req, res) => {
    res.set('Cache-Control', 'no-store'); // the page holds the link's token
    try {
        const found = await findVerification(db, req.query.token);
        res.render('auth/verify_email', { email: found && found.email, token: found && req.query.token });
    } catch (err) {
        console.error('❌ Failed to open a confirmation link:', err);
        res.status(500).send('Something went wrong. Please try the link again.');
    }
});

router.post('/verify-email', async (req, res) => {
    try {
        res.render('auth/verify_email', { confirmed: await verifyEmail(db, req.body.token) });
    } catch (err) {
        console.error('❌ Failed to confirm an email:', err);
        res.status(500).send('Something went wrong. Please try the link again.');
    }
});

// The rest is for someone logged in.
function needsLogin(req, res, next) {
    if (!req.session.user) return res.redirect('/auth/login');
    next();
}

// Emails a link and says on the given page (home or account) how that went.
async function sendAndShow(req, res, email, page) {
    const { id: userId, username } = req.session.user;
    let result = 'sent';
    try {
        const send = await prepareVerification(db, { sendEmail, appUrl }, { userId, username, email });
        await send();
    } catch (err) {
        console.error('❌ Could not send a confirmation email:', err.message);
        result = 'failed';
    }
    res.redirect(`${page}?confirm=${result}`);
}

router.post('/verify-email/send', needsLogin, emailLimiter, async (req, res) => {
    const page = req.body.from === 'account' ? '/account' : '/';
    try {
        const unconfirmed = canSendEmail() ? await unconfirmedEmail(db, req.session.user.id) : null;
        if (!unconfirmed) return res.redirect(page);
        await sendAndShow(req, res, unconfirmed.email, page);
    } catch (err) {
        console.error('❌ Failed to check an email address:', err);
        res.status(500).send('Something went wrong. Please try again.');
    }
});

// Changing the address asks for the password, because the address is what
// resets it. Someone who only uses Google sets a password first.
async function loadAccount(req, res, next) {
    try {
        const [[account]] = await db.query('SELECT email, email_verified_at, password_hash FROM users WHERE user_id = ?', [req.session.user.id]);
        if (!account) return res.redirect('/auth/login');
        if (!account.password_hash) return res.redirect('/account');
        res.locals.account = account;
        next();
    } catch (err) {
        console.error('❌ Failed to load an account:', err);
        res.status(500).send('Something went wrong. Please try again.');
    }
}

router.get('/change-email', needsLogin, loadAccount, (req, res) => {
    res.render('auth/change_email', { values: { email: res.locals.account.email }, sendsLink: canSendEmail() });
});

router.post('/change-email', needsLogin, emailLimiter, loadAccount, async (req, res) => {
    const { account } = res.locals;
    const email = typed(req.body.email);
    const { password } = req.body;
    const fail = (errors) => res.render('auth/change_email', { values: { email }, errors, sendsLink: canSendEmail() });
    if (!isEmail(email)) return fail({ email: 'Enter a valid email address, like name@example.com.' });
    if (account.email_verified_at && email === account.email) return fail({ email: 'That is already your email address.' });

    try {
        if (typeof password !== 'string' || !(await bcrypt.compare(password, account.password_hash))) {
            return fail({ password: "That password isn't right." });
        }
        await changeEmail(db, req.session.user.id, email);
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY' && duplicateField(err) === 'email') return fail({ email: 'That email already has an account.' });
        console.error('❌ Failed to change an email address:', err);
        return res.status(500).send('Your email was not changed. Please try again.');
    }
    if (!canSendEmail()) return res.redirect('/account?saved=email');

    // Tell the old address, in case it wasn't them. Only if it was confirmed:
    // otherwise it may belong to a stranger.
    if (account.email_verified_at) {
        sendEmail({
            to: account.email,
            subject: 'Your Kosmos email address was changed',
            text: `Hi ${req.session.user.username},

The email address on your Kosmos account was changed to ${email}.

If that was you, there is nothing to do. If it wasn't, contact us: ${appUrl()}/contact`
        }).catch(err => console.error('❌ Could not tell the old address about an email change:', err.message));
    }
    await sendAndShow(req, res, email, '/account');
});

module.exports = router;
