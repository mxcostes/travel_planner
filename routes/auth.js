const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/db');
const { loginLimiter, signupLimiter, forgotPasswordLimiter } = require('../middleware/rateLimits');
const { typed, isEmail, passwordProblem, checkSignup, duplicateField } = require('../controllers/accountFields');
const { sendResetLink, isLinkValid, resetPassword } = require('../controllers/passwordReset');
const { startSession, afterLogin, afterSignup } = require('../controllers/signIn');
const { googleReady } = require('../controllers/googleAuth');
const { prepareVerification } = require('../controllers/emailVerification');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');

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
        res.redirect(await afterSignup(req));
    } catch (err) {
        // The account exists, so don't show the sign-up form again.
        console.error(err);
        res.redirect('/auth/login?notice=created');
    }
});

const LOGIN_NOTICES = {
    deleted: 'Your account and your trips have been deleted.',
    created: 'Your account is ready. Log in to get started.',
    reset: 'Your password has been changed. Log in with the new one.'
};

const LOGIN_PROBLEMS = {
    'google': "Google sign-in didn't work. Please try again.",
    'google-late': 'That took too long. Please continue with Google again.',
    'google-email': "Google hasn't confirmed your email address, so we can't use it. Sign up with your email instead.",
    'google-other': 'The Kosmos account with that email is connected to a different Google account. Use that one, or log in with your password.'
};
const pick = (messages, key) => (Object.hasOwn(messages, key) ? messages[key] : null);

// Render Login Page
router.get('/login', (req, res) => {
    res.render('auth/login', { notice: pick(LOGIN_NOTICES, req.query.notice), error: pick(LOGIN_PROBLEMS, req.query.problem) });
});

// Handle Login
router.post('/login', loginLimiter, async (req, res) => {
    const email = typed(req.body.email);
    const { password } = req.body;
    const fail = (error) => res.render('auth/login', { error, values: { email } });
    // The same for everyone, so it doesn't say which emails have accounts.
    const wrong = googleReady() ? 'Invalid email or password. If you signed up with Google, continue with Google instead.' : 'Invalid email or password.';

    if (!email || typeof password !== 'string' || !password) {
        return fail("All fields are required.");
    }

    try {
        const sql = "SELECT * FROM users WHERE email = ?";
        const [results] = await db.query(sql, [email]);

        if (results.length === 0) {
            return fail(wrong);
        }

        const user = results[0];

        // No password at all: they signed up with Google.
        const match = Boolean(user.password_hash) && await bcrypt.compare(password, user.password_hash);
        if (!match) {
            return fail(wrong);
        }

        await startSession(req, { id: user.user_id, username: user.username });
        res.redirect(afterLogin(req));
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