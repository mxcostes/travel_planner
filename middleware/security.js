const helmet = require('helmet');

const isProduction = process.env.NODE_ENV === 'production';

// Security headers. The Content-Security-Policy lists where the pages load
// things from: Bootstrap and icons from jsDelivr, and Google Maps/Places
// (which pulls scripts, tiles and fonts from several Google hosts, per
// Google's own CSP guidance). Images are allowed from any HTTPS host because
// activity cards and map tiles come from third-party CDNs.
//
// Scripts may only come from files: no inline <script> blocks and no
// onclick=""-style handlers, so markup injected into a page can't run code.
// Page scripts live in public/js and get server values from data-
// attributes. jsDelivr is limited to the pinned Bootstrap release, because
// the whole host serves any npm package. 'unsafe-eval' is only for Google
// Maps, which still needs it; it can't run injected markup.
const GOOGLE_MAPS = [
    'https://*.googleapis.com',
    'https://*.gstatic.com',
    'https://*.google.com',
    'https://*.ggpht.com',
    'https://*.googleusercontent.com'
];

const securityHeaders = helmet({
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-eval'", 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/', 'blob:', ...GOOGLE_MAPS],
            scriptSrcAttr: ["'none'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'data:', 'https://cdn.jsdelivr.net', 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            connectSrc: ["'self'", 'data:', 'blob:', 'https://cdn.jsdelivr.net', ...GOOGLE_MAPS],
            frameSrc: ["'self'", 'https://*.google.com'],
            workerSrc: ["'self'", 'blob:'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'self'"],
            // Over plain http (local dev) this would rewrite the page's own
            // assets to https and break them.
            upgradeInsecureRequests: isProduction ? [] : null
        }
    },
    // helmet's default is no-referrer. Keep the browser default instead so
    // partner sites (Viator, booking links) still see which site sent the
    // visitor, without the full URL with trip ids.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
});

// CSRF protection. The session cookie is SameSite=Lax, and on top of that any
// state-changing request whose Origin (or, failing that, Referer) names
// another site is refused. Browsers always send Origin on cross-site POSTs,
// so a forged form on another site can't get through. Requests with neither
// header come from non-browser clients, which don't carry the user's cookie,
// so they're let through. The Mailgun webhook is server-to-server and checked
// by its own signature.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameOriginWrites(req, res, next) {
    if (SAFE_METHODS.has(req.method) || req.path.startsWith('/webhooks/')) {
        return next();
    }

    const source = req.get('origin') || req.get('referer');
    if (!source) {
        return next();
    }

    let sourceHost = null;
    try {
        sourceHost = new URL(source).host; // Origin "null" throws, and is refused
    } catch (err) {
        sourceHost = null;
    }

    const allowedHosts = [req.get('host'), req.get('x-forwarded-host')].filter(Boolean);
    if (sourceHost && allowedHosts.includes(sourceHost)) {
        return next();
    }

    console.warn(`⚠️ Blocked cross-site ${req.method} ${req.originalUrl} from ${source}`);
    res.status(403).send('This request came from another site and was blocked.');
}

module.exports = { securityHeaders, sameOriginWrites };
