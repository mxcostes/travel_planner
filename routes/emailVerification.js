const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { emailLimiter } = require('../middleware/rateLimits');
const { typed, isEmail, duplicateField } = require('../controllers/accountFields');
const { prepareVerification, findVerification, verifyEmail, unconfirmedEmail, changeUnconfirmedEmail } = require('../controllers/emailVerification');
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

// The rest is for someone logged in whose address isn't confirmed yet.
async function needsUnconfirmed(req, res, next) {
    if (!req.session.user) return res.redirect('/auth/login');
    try {
        res.locals.unconfirmed = canSendEmail() ? await unconfirmedEmail(db, req.session.user.id) : null;
        if (!res.locals.unconfirmed) return res.redirect('/');
        next();
    } catch (err) {
        console.error('❌ Failed to check an email address:', err);
        res.status(500).send('Something went wrong. Please try again.');
    }
}

// Emails a link and says on the home page how that went.
async function sendAndGoHome(req, res, email) {
    const { id: userId, username } = req.session.user;
    let result = 'sent';
    try {
        const send = await prepareVerification(db, { sendEmail, appUrl }, { userId, username, email });
        await send();
    } catch (err) {
        console.error('❌ Could not send a confirmation email:', err.message);
        result = 'failed';
    }
    res.redirect(`/?confirm=${result}`);
}

router.post('/verify-email/send', needsUnconfirmed, emailLimiter, (req, res) => sendAndGoHome(req, res, res.locals.unconfirmed.email));

router.get('/change-email', needsUnconfirmed, (req, res) => {
    res.render('auth/change_email', { values: { email: res.locals.unconfirmed.email } });
});

router.post('/change-email', needsUnconfirmed, emailLimiter, async (req, res) => {
    const email = typed(req.body.email);
    const { password } = req.body;
    const fail = (errors) => res.render('auth/change_email', { values: { email }, errors });
    if (!isEmail(email)) return fail({ email: 'Enter a valid email address, like name@example.com.' });

    try {
        // Asked for because the address is what resets the password.
        const [[user]] = await db.query('SELECT password_hash FROM users WHERE user_id = ?', [req.session.user.id]);
        if (typeof password !== 'string' || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
            return fail({ password: "That password isn't right." });
        }
        if (!(await changeUnconfirmedEmail(db, req.session.user.id, email))) return res.redirect('/');
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY' && duplicateField(err) === 'email') return fail({ email: 'That email already has an account.' });
        console.error('❌ Failed to change an email address:', err);
        return res.status(500).send('Your email was not changed. Please try again.');
    }
    await sendAndGoHome(req, res, email);
});

module.exports = router;
