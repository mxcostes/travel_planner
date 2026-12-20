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

// A file uploaded with the first submit is already stored. Rather than send
// its storage key back through the browser (where it could be swapped for
// someone else's file), hold it in the session under a random token.
function holdUpload(req, file) {
    if (!file || !file.key) return '';
    const token = crypto.randomBytes(12).toString('hex');
    req.session.heldUploads = { ...(req.session.heldUploads || {}), [token]: { key: file.key, name: file.originalname } };
    return token;
}

/** The file held under `token`, still held: { key, name } or null. */
function heldUpload(req, token) {
    const held = req.session.heldUploads || {};
    return Object.hasOwn(held, token) ? held[token] : null;
}

/** The file for this submit: a fresh upload, or one held from the first submit. */
function takeUpload(req) {
    if (req.file) return { key: req.file.key, name: req.file.originalname };
    const token = req.body && req.body.upload_token;
    const upload = token ? heldUpload(req, token) : null;
    if (upload) delete req.session.heldUploads[token];
    return upload;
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
