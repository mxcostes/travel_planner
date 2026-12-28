const rateLimit = require('express-rate-limit');

// All limits are kept in memory, so they reset when the server restarts and
// are per-instance. That's fine for a single Railway instance; move to a
// shared store (e.g. Redis) if the app ever runs on more than one.
// req.ip is the real client address because server.js sets `trust proxy`.

const { typed } = require('../controllers/accountFields');

const MINUTE = 60 * 1000;

// Failed logins per IP. Successful logins don't count, so a household
// sharing an IP isn't locked out by one person mistyping. A failed login
// re-renders the form with a 200, so "successful" has to mean the redirect
// that only a correct password gets.
const loginLimiter = rateLimit({
    windowMs: 15 * MINUTE,
    limit: 10,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.statusCode === 302,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next, options) => {
        res.status(options.statusCode).render('auth/login', {
            error: "Too many failed attempts. Please wait 15 minutes and try again.",
            values: { email: typed(req.body.email) }
        });
    }
});

// New accounts per IP. Runs after the form's fields are checked, so typos
// don't use up the allowance.
const signupLimiter = rateLimit({
    windowMs: 60 * MINUTE,
    limit: 5,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next, options) => {
        res.status(options.statusCode).render('auth/signup', {
            error: "Too many sign-ups from this network. Please try again in an hour.",
            values: { username: typed(req.body.username), email: typed(req.body.email) }
        });
    }
});

// Password reset emails asked for per IP. Each account also has its own cap,
// in controllers/passwordReset.js.
const forgotPasswordLimiter = rateLimit({
    windowMs: 60 * MINUTE,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next, options) => {
        res.status(options.statusCode).render('auth/forgot_password', {
            error: "Too many reset requests from this network. Please try again in an hour."
        });
    }
});

// Routes that call an outside API (Claude extraction, Google Distance Matrix,
// Viator).
// Keyed by user, not IP: every route this is used on sits behind the trip
// access guard, so there is always a logged-in user.
function paidApiLimiter({ windowMs, limit, message }) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) => `user:${req.session.user.id}`,
        handler: (req, res, next, options) => {
            if (req.accepts(['html', 'json']) === 'json') {
                return res.status(options.statusCode).json({ error: message });
            }
            res.status(options.statusCode).send(message);
        }
    });
}

// Document/receipt/plan extraction with Claude: shared budget across all of
// a user's trips.
const aiLimiter = paidApiLimiter({
    windowMs: 60 * MINUTE,
    limit: 30,
    message: "You've hit the limit for document scans and imports. Please try again in an hour."
});

// Drive-time estimates are cheap and fired from the itinerary form, so allow more.
const mapsLimiter = paidApiLimiter({
    windowMs: 60 * MINUTE,
    limit: 120,
    message: "Too many drive-time estimates. Please try again later."
});

// Viator activity cards. Free to us, but Viator rate-limits partner keys, and
// a busy activities page fires one request per destination. Most hits come
// from controllers/viator.js's cache, so this only stops a runaway client.
const activityCardsLimiter = paidApiLimiter({
    windowMs: 60 * MINUTE,
    limit: 200,
    message: "Too many activity lookups. Please try again later."
});

// Sharing a trip can email someone who never asked to hear from us, so keep
// one account from sending many.
const shareLimiter = paidApiLimiter({
    windowMs: 24 * 60 * MINUTE,
    limit: 20,
    message: "You've shared trips many times today. Please try again tomorrow."
});

// Confirmation emails, and changes to the email address or password. Those
// changes ask for the current password, so this also limits guessing it.
const emailLimiter = paidApiLimiter({
    windowMs: 60 * MINUTE,
    limit: 10,
    message: "Too many tries. Please wait an hour and try again."
});

// Each one reads all of someone's trips and stored files.
const dataDownloadLimiter = paidApiLimiter({
    windowMs: 60 * MINUTE,
    limit: 5,
    message: "You've downloaded your data several times. Please wait an hour and try again."
});

module.exports = { loginLimiter, signupLimiter, forgotPasswordLimiter, aiLimiter, mapsLimiter, activityCardsLimiter, shareLimiter, emailLimiter, dataDownloadLimiter };
