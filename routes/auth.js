const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/db');
const { loginLimiter, signupLimiter, forgotPasswordLimiter } = require('../middleware/rateLimits');
const { typed, isEmail, passwordProblem, checkSignup, duplicateField } = require('../controllers/accountFields');
const { sendResetLink, isLinkValid, resetPassword } = require('../controllers/passwordReset');
const { acceptInvite } = require('../controllers/tripInvites');
const { prepareVerification } = require('../controllers/emailVerification');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');

// Start a fresh session on login, so a session id planted before login
// (session fixation) can't be used to ride this one. Only a trip invite they
// opened first is carried over (routes/invites.js).
function startSession(req, user) {
    const { invite } = req.session;
    return new Promise((resolve, reject) => {
        req.session.regenerate((regenErr) => {
            if (regenErr) return reject(regenErr);
            req.session.user = { id: user.id, username: user.username };
            if (invite) req.session.invite = invite;
            req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
        });
    });
}

// Someone signing up from an invite is put on that trip straight away. If that
// fails they still have their account, and the link still works.
async function joinInvitedTrip(req) {
    const { invite } = req.session;
    if (!invite) return null;
    delete req.session.invite;
    try {
        return await acceptInvite(db, invite, req.session.user.id);
    } catch (err) {
        console.error('❌ Could not join the invited trip:', err);
        return null;
    }
}

// Render Sign Up Page
router.get('/signup', (req, res) => {
    res.render('auth/signup');
});

// Check the form before the limiter, so only real attempts count towards it.
function checkSignupForm(req, res, next) {
    const { values, errors } = checkSignup(req.body);
    if (Object.keys(errors).length) {
        return res.render('auth/signup', { values, errors });
    }
    res.locals.signup = values;
    next();
}

// Handle Sign Up Form Submission
router.post('/signup', checkSignupForm, signupLimiter, async (req, res) => {
    const values = res.locals.signup;
    let userId;

    try {
        // Hash password
        const hashedPassword = await bcrypt.hash(req.body.password, 10);
        const forwardingToken = crypto.randomBytes(9).toString('base64url');

        // Insert user into the database
        const sql = "INSERT INTO users (username, email, password_hash, forwarding_token) VALUES (?, ?, ?, ?)";
        const [result] = await db.query(sql, [values.username, values.email, hashedPassword, forwardingToken]);
        userId = result.insertId;
    } catch (error) {
        const taken = error.code === 'ER_DUP_ENTRY' && duplicateField(error);
        if (taken === 'username') {
            return res.render('auth/signup', { values, errors: { username: 'That username is taken. Try another.' } });
        }
        if (taken === 'email') {
            return res.render('auth/signup', { values, errors: { email: 'That email already has an account.' }, emailTaken: true });
        }
        console.error(error);
        return res.render('auth/signup', { values, error: "An error occurred. Please try again." });
    }

    if (canSendEmail()) {
        // The account works without this, and the home page offers to send
        // it again, so a problem here is only logged.
        try {
            const send = await prepareVerification(db, { sendEmail, appUrl }, { userId, ...values });
            send().catch(err => console.error('❌ Could not send a confirmation email:', err.message));
        } catch (err) {
            console.error('❌ Could not prepare a confirmation email:', err.message);
        }
    }

    try {
        await startSession(req, { id: userId, username: values.username });
        const tripId = await joinInvitedTrip(req);
        res.redirect(tripId ? `/trips/${tripId}` : '/');
    } catch (err) {
        // The account exists, so don't show the sign-up form again.
        console.error(err);
        res.redirect('/auth/login?notice=created');
    }
});

const LOGIN_NOTICES = {
    created: 'Your account is ready. Log in to get started.',
    reset: 'Your password has been changed. Log in with the new one.'
};

// Render Login Page
router.get('/login', (req, res) => {
    res.render('auth/login', { notice: Object.hasOwn(LOGIN_NOTICES, req.query.notice) ? LOGIN_NOTICES[req.query.notice] : null });
});

// Handle Login
router.post('/login', loginLimiter, async (req, res) => {
    const email = typed(req.body.email);
    const { password } = req.body;
    const fail = (error) => res.render('auth/login', { error, values: { email } });

    if (!email || typeof password !== 'string' || !password) {
        return fail("All fields are required.");
    }

    try {
        const sql = "SELECT * FROM users WHERE email = ?";
        const [results] = await db.query(sql, [email]);

        if (results.length === 0) {
            return fail("Invalid email or password.");
        }

        const user = results[0];

        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) {
            return fail("Invalid email or password.");
        }

        await startSession(req, { id: user.user_id, username: user.username });
        // Back to the invite rather than straight onto the trip: on a shared
        // computer it may have been opened by someone else.
        res.redirect(req.session.invite ? `/invite?token=${req.session.invite}` : '/');
    } catch (err) {
        console.error(err);
        fail("Login failed. Try again.");
    }
});

// Ask for a password reset link
router.get('/forgot-password', (req, res) => {
    res.render('auth/forgot_password', { unavailable: !canSendEmail() });
});

router.post('/forgot-password', forgotPasswordLimiter, (req, res) => {
    if (!canSendEmail()) {
        return res.render('auth/forgot_password', { unavailable: true });
    }
    const email = typed(req.body.email);
    if (!isEmail(email)) {
        return res.render('auth/forgot_password', { error: 'Enter a valid email address, like name@example.com.', values: { email } });
    }

    // Answered before looking the address up, so neither the page nor how long
    // it takes says whether that email has an account.
    res.render('auth/forgot_password', { sentTo: email });
    sendResetLink(db, { sendEmail, appUrl }, email)
        .catch(err => console.error('❌ Could not send a password reset email:', err.message));
});

// Choose a new password. Opening the link doesn't use it up: some mail
// scanners open every link in an email before the person does.
router.use('/reset-password', (req, res, next) => {
    res.set('Cache-Control', 'no-store'); // the page holds the link's token
    next();
});

router.get('/reset-password', async (req, res) => {
    try {
        const { token } = req.query;
        res.render('auth/reset_password', { token: (await isLinkValid(db, token)) ? token : null });
    } catch (err) {
        console.error(err);
        res.status(500).send('Something went wrong. Please try the link again.');
    }
});

router.post('/reset-password', async (req, res) => {
    const { token, password } = req.body;
    try {
        if (!(await isLinkValid(db, token))) {
            return res.render('auth/reset_password', { token: null });
        }
        const problem = passwordProblem(password);
        if (problem) {
            return res.render('auth/reset_password', { token, errors: { password: problem } });
        }
        if (!(await resetPassword(db, token, await bcrypt.hash(password, 10)))) {
            return res.render('auth/reset_password', { token: null });
        }
        res.redirect('/auth/login?notice=reset');
    } catch (err) {
        console.error(err);
        res.render('auth/reset_password', { token: typeof token === 'string' ? token : null, error: 'Your password was not changed. Please try again.' });
    }
});

// Handle Logout. POST only, so another site can't log users out with an
// <img src="/auth/logout">; GET just shows where to go.
router.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('kosmos_sid');
        res.redirect('/auth/login');
    });
});

router.get('/logout', (req, res) => {
    res.redirect(req.session.user ? '/' : '/auth/login');
});

module.exports = router;