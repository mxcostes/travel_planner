// Builds the design reference: every page of the app, rendered by the app
// itself from sample data, plus a viewer to browse them and pick elements.
//
//   node scripts/design-reference/build.js --note "Day planner added"
//
// Starts its own throwaway MySQL and its own copy of the server, so it never
// reads .env or touches the real database, R2, Claude or Viator. Output goes
// to the folder in --out (default: <tmp>/kosmos-design-reference). Pages that
// look different from the last build are recorded in history.json.
// Needs MySQL 8 (set MYSQLD if it isn't found) and, for thumbnails, Chrome.
const { spawn, execFileSync, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const here = __dirname;
const root = path.join(here, '..', '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const out = path.resolve(arg('--out') || path.join(os.tmpdir(), 'kosmos-design-reference'));
const groups = require('./pages');
const pages = groups.flatMap(g => g.pages.map(p => ({ as: 'maya', ...p, group: g.group })));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);
const freePort = () => new Promise(resolve => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const MYSQLD = process.env.MYSQLD || ['/usr/local/mysql/bin/mysqld', '/opt/homebrew/opt/mysql/bin/mysqld'].find(p => fs.existsSync(p));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdr-'));
const children = [];

async function startDatabase() {
    if (!MYSQLD) throw new Error('mysqld not found: set MYSQLD to its path');
    const data = path.join(tmp, 'data');
    execFileSync(MYSQLD, ['--no-defaults', '--initialize-insecure', `--datadir=${data}`], { stdio: 'ignore' });
    const port = await freePort();
    children.push(spawn(MYSQLD, ['--no-defaults', `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1',
        `--socket=${path.join(tmp, 's')}`, '--mysqlx=OFF', '--default-time-zone=+00:00'], { stdio: 'ignore' }));
    const mysql = require('mysql2/promise');
    let db;
    for (let i = 0; !db; i++) {
        try { db = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', multipleStatements: true, charset: 'utf8mb4' }); }
        catch (err) { if (i > 60) throw err; await sleep(500); }
    }
    await db.query('CREATE DATABASE kosmos_reference; USE kosmos_reference;');
    await db.query(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
    await require(path.join(root, 'config/ensureSchema')).ensureSchema(db);
    const hash = await require('bcrypt').hash('sample', 4);
    await db.query(fs.readFileSync(path.join(here, 'seed.sql'), 'utf8').split('{{HASH}}').join(hash));
    // The sample rows are like ones saved before origins were kept.
    await require(path.join(root, 'controllers/origins')).backfillOrigins(db);
    await db.end();
    return port;
}

async function startServer(dbPort) {
    const port = await freePort();
    // Run from the temp folder so dotenv finds no .env; every value is a stand-in.
    const server = spawn(process.execPath, ['-r', path.join(here, 'preload.js'), path.join(root, 'server.js')], {
        cwd: tmp,
        env: {
            PATH: process.env.PATH, HOME: tmp, TZ: 'UTC', PORT: port,
            DB_HOST: '127.0.0.1', DB_PORT: dbPort, DB_USER: 'root', DB_PASSWORD: '', DB_NAME: 'kosmos_reference',
            SESSION_SECRET: 'reference', GOOGLE_API_KEY: 'REFERENCE', ANTHROPIC_API_KEY: 'reference',
            R2_ENDPOINT: 'http://127.0.0.1:9', R2_BUCKET: 'b', R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 's',
            EMAIL_IMPORT_DOMAIN: 'import.example.com', CONTACT_EMAIL: 'hello@example.com', VIATOR_API_KEY: 'reference',
            GOOGLE_OAUTH_CLIENT_ID: 'reference', GOOGLE_OAUTH_CLIENT_SECRET: 'reference',
            // Every affiliate placement is switched on, so each one can be seen.
            AMAZON_ASSOCIATES_TAG: 'sample-20',
            ACTIVITIES_AFFILIATE_URL: 'https://www.viator.com/?q={destination}',
            INSURANCE_AFFILIATE_URL: 'https://example.com/insurance',
            CAR_RENTAL_AFFILIATE_URL: 'https://example.com/cars?to={destination}',
            LODGING_AFFILIATE_URL: 'https://example.com/stays?q={destination}',
            TRANSPORT_AFFILIATE_URL: 'https://example.com/travel?to={destination}'
        },
        stdio: ['ignore', fs.openSync(path.join(tmp, 'server.log'), 'w'), fs.openSync(path.join(tmp, 'server.err'), 'w')]
    });
    children.push(server);
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
        try { await fetch(`${base}/robots.txt`); return base; }
        catch (err) {
            if (i > 60 || server.exitCode !== null) throw new Error('Server did not start:\n' + fs.readFileSync(path.join(tmp, 'server.err'), 'utf8'));
            await sleep(250);
        }
    }
}

const cookies = {};
async function signIn(base, name) {
    if (!name) return {};
    if (!cookies[name]) {
        const res = await fetch(`${base}/auth/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: `${name}@example.com`, password: 'sample' }) });
        const cookie = res.headers.get('set-cookie');
        if (!cookie) throw new Error(`Could not sign in as ${name}: ${res.status}`);
        cookies[name] = cookie.split(';')[0];
    }
    return { cookie: cookies[name] };
}

async function render(base, page) {
    const options = { headers: await signIn(base, page.as), redirect: 'manual' };
    if (page.form) Object.assign(options, { method: 'POST', body: new URLSearchParams(page.form) });
    if (page.file) {
        const body = new FormData();
        body.append(page.file.field, new Blob(['sample'], { type: page.file.type }), page.file.name);
        Object.assign(options, { method: 'POST', body });
    }
    const res = await fetch(base + page.url, options);
    const html = await res.text();
    if (res.status !== 200) throw new Error(`${page.id}: ${res.status} ${html.slice(0, 200)}`);
    return html;
}

// Point the page at the reference's own files, and drop what can't load there.
function localise(html, page) {
    const result = html
        .replace(/<script[^>]*maps\.googleapis\.com[^>]*><\/script>\s*/g, '')
        .replace(/<link[^>]*rel="(icon|apple-touch-icon|canonical)"[^>]*>\s*/g, '')
        .replace(/\/trips\/\d+\/budget\/scan-receipt\/file\/[\w.-]+/g, '../img/receipt.svg')
        .replace(/(name="upload_token" value=")[\w.-]+/g, '$1')
        .replace(/https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?[^"]*/g, '../img/map.svg')
        .replace(/(src|href|data-fallback-src)="\/(css|js|images)\/([^"?]+)(\?v=[^"]*)?"/g,
            (m, attr, dir, file) => `${attr}="../${dir === 'images' ? 'img' : dir}/${file}"`)
        .replace(/<html/, `<html data-page="${page.id}"`)
        .replace(/<head>/, '<head>\n    <script src="../data.js"></script>\n    <script src="../frame.js"></script>');
    for (const secret of [/AIza[\w-]{20,}/, /sk-ant-/]) if (secret.test(result)) throw new Error(`${page.id} contains a key`);
    return result;
}

async function screenshot(id, tries = 3) {
    const png = path.join(tmp, `${id}.png`), jpg = path.join(tmp, `${id}.jpg`), profile = path.join(tmp, `chrome-${id}-${tries}`);
    const failed = await new Promise((resolve) => execFile(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
        `--user-data-dir=${profile}`, '--window-size=1280,900', '--virtual-time-budget=6000', `--screenshot=${png}`,
        `file://${out}/pages/${id}.html`], { timeout: 25000, killSignal: 'SIGKILL' }, (err) => resolve(fs.existsSync(png) ? null : err || new Error('no picture'))));
    if (failed) {
        if (tries > 1) return screenshot(id, tries - 1); // Chrome stalls now and then
        throw failed;
    }
    execFileSync('sips', ['-Z', '640', '-s', 'format', 'jpeg', '-s', 'formatOptions', '60', png, '--out', jpg], { stdio: 'ignore' });
    return { hash: sha(fs.readFileSync(png)), uri: 'data:image/jpeg;base64,' + fs.readFileSync(jpg).toString('base64') };
}

function listFiles(dir, prefix = '') {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`) : [prefix + e.name]);
}
function write(file, data) {
    fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    fs.writeFileSync(path.join(out, file), data);
}

async function main() {
    const historyFile = path.join(here, 'history.json');
    const history = fs.existsSync(historyFile) ? JSON.parse(fs.readFileSync(historyFile, 'utf8')) : { files: {}, pages: {}, updates: [] };
    fs.rmSync(path.join(out, 'pages'), { recursive: true, force: true });

    const base = await startServer(await startDatabase());
    const cards = await (await fetch(`${base}/trips/1/activities/cards?destination=Lisbon&count=6`, { headers: await signIn(base, 'maya') })).json();
    const art = (file) => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(here, 'art', file)).toString('base64');
    (cards.products || []).forEach(p => { p.image = art(path.basename(p.image)); });

    const found = {};
    for (const page of pages) {
        const html = localise(await render(base, page), page);
        write(`pages/${page.id}.html`, html);
        found[page.id] = { html: sha(html.replace(/ data-ref="[^"]*"/g, '')) };
    }
    console.log(`Rendered ${pages.length} pages`);

    for (const dir of ['css', 'js']) fs.cpSync(path.join(root, 'public', dir), path.join(out, dir), { recursive: true });
    for (const file of ['kosmos-mark.png', 'kosmos-logo.png', 'map_error.png']) write(`img/${file}`, fs.readFileSync(path.join(root, 'public/images', file)));
    write('img/map.svg', fs.readFileSync(path.join(here, 'art/map.svg')));
    write('img/receipt.svg', fs.readFileSync(path.join(here, 'art/receipt.svg')));
    fs.copyFileSync(path.join(here, 'frame.js'), path.join(out, 'frame.js'));

    // Which page a link leads to: the first page listed for a URL wins.
    const links = {};
    for (const p of pages) {
        if (p.form || p.file) continue;
        const [pathname, query = ''] = p.url.split('?');
        links[p.url] = links[p.url] || p.id;
        links[pathname] = links[pathname] || p.id;
        if (/edit=/.test(query)) links[`${pathname}?edit`] = p.id;
    }
    const data = {
        groups: groups.map(g => ({ name: g.group, pages: g.pages.map(({ id, name, url, view, form, file }) => ({ id, name, url: (form || file ? 'POST ' : '') + url, view: `views/${view}.ejs` })) })),
        urls: Object.fromEntries(pages.map(p => [p.id, p.url])),
        open: Object.fromEntries(pages.filter(p => p.open).map(p => [p.id, p.open])),
        links: { ...links, '/': 'dashboard', '/dashboard': 'dashboard', '/trip_add': 'trip-add', '/trips/trip_add': 'trip-add' },
        gets: [['/trips/\\d+/trip_add$|/trip_add$', 'trip-add'], ['^/email-import/\\d+/review$', 'email-import-review'], ['review-extras$', 'booking-extras']],
        posts: [['^/auth/(login|signup)$', 'dashboard'], ['^/auth/logout$', 'landing'], ['/bookings/extract$', 'booking-review'],
            ['/bookings/add-extracted$', 'booking-extras'], ['^/email-import/\\d+/confirm$', 'bookings'], ['^/email-import', 'email-import'], ['/budget/scan-receipt$', 'receipt-review'],
            ['/itinerary/import$', 'itinerary-import-review'], ['/packing_list/import$', 'packing-import-review'],
            ['^/trips/create$', 'trip'], ['/budget(/|$)', 'budget'], ['/packing_list(/|$)', 'packing'], ['/bookings(/|$)', 'bookings'],
            ['/itinerary(/|$)', 'itinerary'], ['^/trips/\\d+/(edit|unarchive)$', 'trip'], ['^/trips/\\d+/archive$', 'archived'], ['^/trips/\\d+/delete$', 'dashboard']],
        cards
    };
    const writeData = () => write('data.js', 'window.KREF = ' + JSON.stringify(data, null, 1) + ';\n');
    writeData();

    const thumbs = {};
    if (fs.existsSync(CHROME)) {
        const queue = pages.map(p => p.id);
        await Promise.all(Array.from({ length: 5 }, async () => {
            for (let id; (id = queue.shift());) { const s = await screenshot(id); thumbs[id] = s.uri; found[id].look = s.hash; }
        }));
        console.log('Took thumbnails');
    }
    write('thumbs.js', 'window.KREF_THUMBS = ' + JSON.stringify(Object.fromEntries(pages.map(p => [p.id, thumbs[p.id]])), null, 1) + ';\n');

    // What looks different since the last build.
    const added = [], changed = [];
    for (const { id } of pages) {
        const was = history.pages[id];
        if (!was) added.push(id);
        else if (was.html !== found[id].html || (was.look && found[id].look && was.look !== found[id].look)) changed.push(id);
    }
    const removed = Object.keys(history.pages).filter(id => !found[id]);
    const first = history.updates.length === 0;
    if (first || added.length || changed.length || removed.length || arg('--note')) {
        const d = new Date();
        history.updates.unshift({
            date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
            note: arg('--note') || (first ? 'First version' : 'Design update'), added: first ? [] : added, changed
        });
    }
    history.pages = found;
    data.updates = history.updates;
    writeData();
    write('index.html', fs.readFileSync(path.join(here, 'viewer.html'), 'utf8'));

    // Which files to publish again.
    const files = Object.fromEntries(listFiles(out).map(f => [f, sha(fs.readFileSync(path.join(out, f)))]));
    const report = {
        publish: Object.keys(files).filter(f => history.files[f] !== files[f]),
        remove: Object.keys(history.files).filter(f => !files[f])
    };
    history.files = files;
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 1) + '\n');
    console.log(`Output: ${out}`);
    console.log(`Added: ${added.join(', ') || 'none'}\nChanged: ${changed.join(', ') || 'none'}\nRemoved: ${removed.join(', ') || 'none'}`);
    console.log(`Files to publish (${report.publish.length}): ${report.publish.join(' ')}\nFiles to remove: ${report.remove.join(' ') || 'none'}`);
}

main().catch(err => { console.error(err.stack || err); process.exitCode = 1; }).finally(async () => {
    // Wait for MySQL to finish before deleting its folder, or it never exits.
    await Promise.all(children.map(c => c.exitCode !== null ? null : new Promise(resolve => {
        c.once('exit', resolve);
        c.kill();
        setTimeout(() => c.kill('SIGKILL'), 10000).unref();
    })));
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (err) { console.warn(`Left behind: ${tmp}`); }
    process.exit();
});
