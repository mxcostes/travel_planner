// A short fingerprint of everything under public/css and public/js, added to
// their URLs as ?v=... (see app.locals.assetVersion in server.js).
//
// Cloudflare tells browsers to keep static files for hours, so without this
// a deploy serves new pages alongside the stylesheet and scripts the browser
// saved before it. The fingerprint changes whenever any of those files does,
// which makes the browser fetch them again; unchanged files keep their URL
// and stay cached.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ASSET_DIRS = ['css', 'js'].map(dir => path.join(__dirname, '..', 'public', dir));

function listFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? listFiles(full) : [full];
    });
}

function computeAssetVersion(dirs = ASSET_DIRS) {
    const hash = crypto.createHash('sha256');
    for (const file of dirs.flatMap(listFiles).sort()) {
        hash.update(path.relative(path.join(__dirname, '..'), file));
        hash.update(fs.readFileSync(file));
    }
    return hash.digest('hex').slice(0, 10);
}

module.exports = { computeAssetVersion };
