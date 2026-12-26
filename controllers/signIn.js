const db = require('../config/db');
const { acceptInvite } = require('./tripInvites');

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

// Where to go after logging in. Back to an opened invite rather than straight
// onto the trip: on a shared computer someone else may have opened it.
const afterLogin = (req) => (req.session.invite ? `/invite?token=${req.session.invite}` : '/');

// Where to go after signing up. Someone who came from an invite is put on that
// trip straight away. If that fails they still have their account, and the
// link still works.
async function afterSignup(req) {
    const { invite } = req.session;
    if (!invite) return '/';
    delete req.session.invite;
    try {
        const tripId = await acceptInvite(db, invite, req.session.user.id);
        return tripId ? `/trips/${tripId}` : '/';
    } catch (err) {
        console.error('❌ Could not join the invited trip:', err);
        return '/';
    }
}

module.exports = { startSession, afterLogin, afterSignup };
