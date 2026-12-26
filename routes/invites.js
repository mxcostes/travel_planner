const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { findInvite, acceptInvite } = require('../controllers/tripInvites');
const { isToken } = require('../controllers/linkTokens');

// The page an invite link opens. Opening it joins nothing: mail scanners open
// links too, and the person may be logged in as someone else.
router.get('/invite', async (req, res) => {
    res.set('Cache-Control', 'no-store'); // the page holds the link's token
    res.set('X-Robots-Tag', 'noindex');
    const user = req.session.user;
    const { token } = req.query;
    try {
        const invite = await findInvite(db, token);
        // Kept while they log in or sign up, which then brings them back here
        // (routes/auth.js). Logged in, it isn't needed any more.
        if (invite && !user) req.session.invite = token;
        else if (req.session.invite) delete req.session.invite;

        if (invite && user) {
            const [[member]] = await db.query('SELECT user_id FROM trip_users WHERE trip_id = ? AND user_id = ?', [invite.trip_id, user.id]);
            if (member) return res.redirect(`/trips/${invite.trip_id}`);
        }
        res.render('public/invite', { invite, token: invite ? token : null, loggedIn: Boolean(user) });
    } catch (err) {
        console.error('❌ Failed to open an invite:', err);
        res.status(500).send('Something went wrong. Please try the link again.');
    }
});

router.post('/invite', async (req, res) => {
    const { token } = req.body;
    if (!req.session.user) return res.redirect(isToken(token) ? `/invite?token=${token}` : '/auth/login');
    try {
        const tripId = await acceptInvite(db, token, req.session.user.id);
        if (!tripId) return res.render('public/invite', { invite: null, token: null, loggedIn: true });
        res.redirect(`/trips/${tripId}`);
    } catch (err) {
        console.error('❌ Failed to accept an invite:', err);
        res.status(500).send('Something went wrong. Please try the link again.');
    }
});

module.exports = router;
