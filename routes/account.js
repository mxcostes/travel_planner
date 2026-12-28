const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream');
const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { emailLimiter, dataDownloadLimiter } = require('../middleware/rateLimits');
const { typed, usernameProblem, passwordProblem, duplicateField } = require('../controllers/accountFields');
const { unconfirmedEmail } = require('../controllers/emailVerification');
const { sendResetLink, changePassword } = require('../controllers/passwordReset');
const { isDeletionToken, sendDeletionLink, ownedTrips, deleteAccount } = require('../controllers/accountDeletion');
const { collectData, zipData } = require('../controllers/dataExport');
const { forwardingAddress } = require('../controllers/forwardingAddress');
const { removeUnusedFiles } = require('../controllers/storedFiles');
const { appUrl, canSendEmail, sendEmail } = require('../config/mailer');
const s3 = require('../config/r2');

// The account page: username, email, password, downloading your data and
// deleting the account. Changing the email address has its own page
// (routes/emailVerification.js).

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

// Everything we hold about someone, as a ZIP. A POST, so that nothing that
// only follows links sets it off.
router.get('/data', (req, res) => res.redirect('/account'));

const printCss = () => fs.promises.readFile(path.join(__dirname, '../public/css/print.css'), 'utf8');

router.post('/data', dataDownloadLimiter, async (req, res) => {
    const { account } = req;
    try {
        const css = await printCss();
        const renderTrip = (page) => new Promise((resolve, reject) => {
            res.app.render('pages/trip_print', { ...page, canSeeCosts: false, standalone: css }, (err, html) => (err ? reject(err) : resolve(html)));
        });
        const data = await collectData(db, account.user_id, { forwardingAddress: await forwardingAddress(db, account.user_id), renderTrip });
        res.attachment(`kosmos-data-${new Date().toISOString().slice(0, 10)}.zip`);
        const zip = zipData(data, s3);
        // Cutting the download off is the only way left to say it went wrong.
        zip.on('error', (err) => { console.error('❌ Data download failed:', err); res.destroy(); });
        pipeline(zip.outputStream, res, (err) => {
            if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('❌ Data download failed:', err.message);
        });
    } catch (err) {
        failed(res, err);
    }
});

// Deleting the account. The page says what goes with it, then asks for the
// password, or for the link we email someone who has none.
async function showDelete(req, res, locals = {}) {
    const { account } = req;
    const { token } = locals;
    res.render('pages/delete_account', {
        email: account.email,
        hasPassword: Boolean(account.password_hash),
        trips: await ownedTrips(db, account.user_id),
        emailWorks: canSendEmail(),
        errors: {},
        sent: false,
        ...locals,
        // Only a link that still works is passed on to the form.
        token: isDeletionToken(token, account) ? token : null,
        badLink: Boolean(token) && !isDeletionToken(token, account)
    });
}

router.get('/delete', (req, res) => showDelete(req, res, { token: req.query.token }).catch(err => failed(res, err)));
router.get('/delete/link', (req, res) => res.redirect('/account/delete'));

router.post('/delete/link', emailLimiter, async (req, res) => {
    if (req.account.password_hash || !canSendEmail()) return res.redirect('/account/delete');
    try {
        await sendDeletionLink({ sendEmail, appUrl }, req.account);
        await showDelete(req, res, { sent: true });
    } catch (err) {
        console.error('❌ Could not send a link to delete an account:', err.message);
        showDelete(req, res, { errors: { link: "We couldn't send the link. Please try again later." } }).catch(e => failed(res, e));
    }
});

router.post('/delete', emailLimiter, async (req, res) => {
    const { account } = req;
    const { password, token } = req.body;
    try {
        if (account.password_hash) {
            if (typeof password !== 'string' || !(await bcrypt.compare(password, account.password_hash))) {
                return await showDelete(req, res, { errors: { password: "That password isn't right." } });
            }
        } else if (!isDeletionToken(token, account)) {
            return await showDelete(req, res, { token: token || 'missing' });
        }

        const files = await deleteAccount(db, account.user_id);
        console.log(`🗑 Account ${account.user_id} deleted.`);
        req.session.destroy(() => {
            res.clearCookie('kosmos_sid');
            res.redirect('/auth/login?notice=deleted');
        });
        await removeUnusedFiles({ db, s3 }, files);
        // In case it wasn't them. Only to a confirmed address: otherwise it
        // may belong to a stranger.
        if (account.email_verified_at && canSendEmail()) {
            await sendEmail({
                to: account.email,
                subject: 'Your Kosmos account was deleted',
                text: `Hi ${account.username},

Your Kosmos account and your trips have been deleted, as asked on your account page.

If that wasn't you, contact us: ${appUrl()}/contact`
            }).catch(err => console.error('❌ Could not confirm a deleted account by email:', err.message));
        }
    } catch (err) {
        console.error('❌ Failed to delete an account:', err);
        if (!res.headersSent) res.status(500).send('Your account was not deleted. Please try again.');
    }
});

module.exports = router;
