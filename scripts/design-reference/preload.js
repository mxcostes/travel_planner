// Loaded into the app's own server (node -r) by build.js, only while the
// design reference is generated. It freezes the clock so rebuilds only differ
// where the design does, answers the outside services (Claude, Viator, R2)
// with sample data, and tags every element with the template line it came from.
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..', '..');

const RealDate = Date;
const NOW = RealDate.parse('2026-12-18T15:00:00Z');
global.Date = class Date extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(NOW); }
    static now() { return NOW; }
};

// With the clock frozen, a sign-in cookie's end date is soon in the real past
// and browsers drop it. Without one it lasts for the browser's session.
const { ServerResponse } = require('http');
const setHeader = ServerResponse.prototype.setHeader;
ServerResponse.prototype.setHeader = function (name, value) {
    if (/^set-cookie$/i.test(name)) value = [].concat(value).map((c) => c.replace(/; Expires=[^;]*/i, ''));
    return setHeader.call(this, name, value);
};

// <div class="x"> in views/pages/a.ejs line 12 -> <div data-ref="views/pages/a.ejs:12" class="x">
function annotate(source, file) {
    let out = '', line = 1, i = 0;
    const take = (n) => { const s = source.slice(i, i + n); out += s; line += s.split('\n').length - 1; i += n; };
    const through = (end) => { const at = source.indexOf(end, i); take((at < 0 ? source.length : at + end.length) - i); };
    while (i < source.length) {
        if (source.startsWith('<%', i)) { through('%>'); continue; }
        if (source.startsWith('<!--', i)) {
            // Comments may hold EJS that still runs, so copy them unchanged.
            through('-->'); continue;
        }
        const raw = /^<(script|style)\b/i.exec(source.slice(i, i + 8));
        if (raw) { through(`</${raw[1].toLowerCase()}>`); continue; }
        const tag = /^<[a-z][a-z0-9-]*/i.exec(source.slice(i, i + 40));
        if (tag && !/^<(html|head|meta|link|title|base)$/i.test(tag[0])) {
            take(tag[0].length);
            out += ` data-ref="${file}:${line}"`;
            continue;
        }
        take(1);
    }
    return out;
}
const ejs = require('ejs');
ejs.fileLoader = (file) => annotate(fs.readFileSync(file, 'utf8'), path.relative(root, file));

const samples = require('./samples');
const anthropic = require(path.join(root, 'config/anthropic'));
anthropic.messages.create = async (req) => ({
    content: [{ type: 'tool_use', name: req.tool_choice.name, input: JSON.parse(JSON.stringify(samples.ai[req.tool_choice.name])) }]
});
require(path.join(root, 'config/r2')).send = async () => ({});
const viator = require(path.join(root, 'controllers/viator'));
viator.topActivities = async (place, { count = 6 } = {}) => ({
    destination: { name: String(place).split(',')[0], url: 'https://www.viator.com/' },
    products: samples.products.slice(0, parseInt(count, 10) || 6)
});
