// The manual "add" forms (booking, itinerary entry, expense, packing item)
// check for a saved look-alike before inserting. If there is one, the route
// shows views/pages/duplicate_confirm.ejs instead of saving: the two side by
// side, and "update the saved one" / "add anyway" / cancel. That page posts
// the same fields back to the same route with duplicate_action set.
const crypto = require('crypto');

/**
 * What the user chose on the confirm page: null when they haven't been asked
 * yet, else { type: 'add' } or { type: 'update', id }.
 */
function duplicateDecision(body = {}) {
    const action = String(body.duplicate_action || '');
    if (action === 'add') return { type: 'add' };
    const match = /^update:(\d+)$/.exec(action);
    return match ? { type: 'update', id: parseInt(match[1], 10) } : null;
}

// A file uploaded with the first submit, or scanned, is already stored. The
// page that follows carries it as a signed token rather than its bare storage
// key, which could be swapped for someone else's file. The token names who
// uploaded it and only works for them. (Not kept in the session: scans in two
// tabs would overwrite each other's.)
const tokenKey = crypto.createHmac('sha256', process.env.SESSION_SECRET || crypto.randomBytes(32)).update('held upload').digest();
const userIdOf = (req) => (req.session && req.session.user && req.session.user.id) || null;
const signature = (payload) => crypto.createHmac('sha256', tokenKey).update(payload).digest();

function holdUpload(req, file) {
    if (!file || !file.key) return '';
    const payload = Buffer.from(JSON.stringify([file.key, file.originalname, userIdOf(req)])).toString('base64url');
    return `${payload}.${signature(payload).toString('base64url')}`;
}

/** The file `token` stands for, { key, name }, or null when it isn't this user's. */
function heldUpload(req, token) {
    const [payload, signed = ''] = String(token || '').split('.');
    const given = Buffer.from(signed, 'base64url');
    const expected = signature(payload);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    const [key, name, userId] = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return userId === userIdOf(req) ? { key, name } : null;
}

/** The file for this submit: a fresh upload, or one held from the first submit. */
function takeUpload(req) {
    if (req.file) return { key: req.file.key, name: req.file.originalname };
    return heldUpload(req, req.body && req.body.upload_token);
}

const NOT_ECHOED = new Set(['duplicate_action', 'upload_token']);

/**
 * Render the "you may already have this" page.
 * @param opts { trip, noun, match, cancelHref, canUpdate, updateLabel }
 */
function renderDuplicatePrompt(req, res, { trip, noun, match, cancelHref, canUpdate = true, updateLabel = 'Update the saved one' }) {
    const fields = Object.entries(req.body || {})
        .filter(([name, value]) => !NOT_ECHOED.has(name) && (typeof value === 'string' || typeof value === 'number'))
        .map(([name, value]) => ({ name, value: String(value) }));
    res.render('pages/duplicate_confirm', {
        trip,
        user: req.session.user,
        noun,
        match,
        cancelHref,
        canUpdate,
        updateLabel,
        fields,
        uploadToken: holdUpload(req, req.file) || (req.body && req.body.upload_token) || '',
        action: req.originalUrl
    });
}

module.exports = { duplicateDecision, renderDuplicatePrompt, holdUpload, heldUpload, takeUpload };
