const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const db = require('../config/db');
const { loginLimiter, signupLimiter } = require('../middleware/rateLimits');

// Render Sign Up Page
router.get('/signup', (req, res) => {
    res.render('auth/signup', {error: null});
});

// Handle Sign Up Form Submission
router.post('/signup', signupLimiter, async (req, res) => {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
        return res.render('auth/signup', { error: "All fields are required." });
    }

    try {
        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);
        const forwardingToken = crypto.randomBytes(9).toString('base64url');

        // Insert user into the database
        const sql = "INSERT INTO users (username, email, password_hash, forwarding_token) VALUES (?, ?, ?, ?)";
        await db.query(sql, [username, email, hashedPassword, forwardingToken]);
        res.redirect('/auth/login');
    } catch (error) {
        console.error(error);
        if (error.code === 'ER_DUP_ENTRY') {
            return res.render('auth/signup', { error: "That username or email is already registered." });
        }
        res.render('auth/signup', { error: "An error occurred. Please try again." });
    }
});

// Render Login Page
router.get('/login', (req, res) => {
    res.render('auth/login', {error: null});
});

// Handle Login
router.post('/login', loginLimiter, async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.render('auth/login', { error: "All fields are required." });
    }

    try {
        const sql = "SELECT * FROM users WHERE email = ?";
        const [results] = await db.query(sql, [email]);

        if (results.length === 0) {
            return res.render('auth/login', { error: "Invalid email or password." });
        }

        const user = results[0];

        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) {
            return res.render('auth/login', { error: "Invalid email or password." });
        }

        // Start a fresh session on login, so a session id planted before
        // login (session fixation) can't be used to ride this one.
        req.session.regenerate((regenErr) => {
            if (regenErr) {
                console.error(regenErr);
                return res.render('auth/login', { error: "Login failed. Try again." });
            }
            req.session.user = { id: user.user_id, username: user.username };
            req.session.save(() => res.redirect('/'));
        });
    } catch (err) {
        console.error(err);
        res.render('auth/login', { error: "Login failed. Try again." });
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