const { Readable } = require('stream');
const yazl = require('yazl');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { ymdOf } = require('./lodgingSegments');
const { visibleItemsWhere } = require('./packingAccess');
const { withoutCosts } = require('./costNotes');
const { loadTripPrint } = require('./tripPrint');

// Everything Kosmos holds about someone, as one ZIP: spreadsheets (CSV), a
// page to read for each trip, and their stored files. For trips other people
// own it holds what they can see there, and no more.

const text = (value) => (value == null ? '' : String(value));

/** A CSV cell. Names come from other people too, so none may run as a formula in a spreadsheet. */
function csvCell(value) {
    let cell = text(value);
    // Plain numbers and phone numbers are safe as they are.
    if (/^[=+\-@\t\r]/.test(cell) && !/^[+-]?[\d\s().-]+$/.test(cell)) cell = `'${cell}`;
    return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/** columns: { heading: (row) => value }. The mark at the start tells Excel it's UTF-8. */
function csv(columns, rows) {
    const lines = [Object.keys(columns), ...rows.map((row) => Object.values(columns).map((value) => value(row)))];
    return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** A name that works as a file or folder on any computer. */
function safeName(name, fallback) {
    const safe = text(name).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
        .replace(/^[. ]+/, '').replace(/[. ]+$/, '');
    const parts = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/.exec(safe);
    const short = [...parts[1]].slice(0, 80).join('').trim() + (parts[2] || '');
    // Windows keeps these names for itself.
    return short ? short.replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '$1_') : fallback;
}

/** Hands out paths, adding (2), (3)... to one already taken, whatever its case. */
function uniquePaths() {
    const taken = new Set();
    return (path) => {
        const [, base, ext] = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/.exec(path);
        let free = path;
        for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${base} (${n})${ext || ''}`;
        taken.add(free.toLowerCase());
        return free;
    };
}

const yes = (value) => (value ? 'Yes' : 'No');
const day = (value) => ymdOf(value) || '';
const time = (value) => text(value).slice(0, 5);
// Written in the server's own time, as saved.
const moment = (value) => (value instanceof Date ? `${ymdOf(value)} ${value.toTimeString().slice(0, 5)}` : text(value));

/** What goes in the ZIP: { texts: [{ path, content }], files: [{ path, key }] }. */
async function collectData(db, userId, { forwardingAddress, renderTrip }) {
    const unique = uniquePaths();
    const texts = [], files = [];
    const sheet = (path, columns, rows) => { if (rows.length) texts.push({ path: unique(path), content: csv(columns, rows) }); };
    const [[user]] = await db.query('SELECT username, email, email_verified_at, password_hash IS NOT NULL AS has_password, google_sub, created_at FROM users WHERE user_id = ?', [userId]);
    const [trips] = await db.query(
        `SELECT t.*, m.role, m.hide_expenses, m.archived_at, o.username AS owner FROM trip_users m
         JOIN trips t ON t.trip_id = m.trip_id JOIN users o ON o.user_id = t.user_id
         WHERE m.user_id = ? ORDER BY t.start_date IS NULL, t.start_date, t.trip_id`, [userId]);

    sheet('Account.csv', {
        Username: (u) => u.username, Email: (u) => u.email, 'Email confirmed': (u) => yes(u.email_verified_at),
        'Has a password': (u) => yes(u.has_password), 'Google account ID': (u) => u.google_sub,
        'Address for forwarding bookings': () => forwardingAddress, Joined: (u) => moment(u.created_at)
    }, [user]);

    const all = { trips: [], stops: [], bookings: [], activities: [], expenses: [], payments: [], packing: [], invites: [] };
    const folders = uniquePaths();
    for (const trip of trips) {
        const id = trip.trip_id;
        const costs = trip.role === 'owner' || !trip.hide_expenses;
        const folder = folders(safeName(trip.trip_name, 'Trip'));
        const rows = async (sql, params = [id]) => (await db.query(sql, params))[0].map((row) => ({ ...row, trip: trip.trip_name }));
        const addFile = (key, name, fallback) => {
            const path = unique(`Files/${folder}/${safeName(name, fallback)}`);
            files.push({ path, key });
            return path;
        };

        const people = await rows("SELECT u.username, m.role FROM trip_users m JOIN users u ON u.user_id = m.user_id WHERE m.trip_id = ? ORDER BY m.role <> 'owner', u.username");
        all.trips.push({ ...trip, people: people.map((p) => `${p.username} (${p.role})`).join(', ') });
        all.stops.push(...await rows('SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY arrive_date IS NULL, arrive_date, arrive_day, stop_id'));
        all.activities.push(...await rows('SELECT * FROM itinerary WHERE trip_id = ? ORDER BY activity_date IS NULL, activity_date, day_number, start_time IS NULL, start_time, activity_id'));
        for (const saved of await rows('SELECT * FROM bookings WHERE trip_id = ? ORDER BY start_date, booking_id')) {
            const booking = costs ? saved : { ...withoutCosts(saved), trip: saved.trip };
            all.bookings.push({ ...booking, file: booking.file_name && addFile(booking.file_name, booking.original_name, 'Booking.pdf') });
        }
        if (costs) {
            const spent = await rows('SELECT e.*, u.username AS payer FROM expenses e LEFT JOIN users u ON u.user_id = e.paid_by_user_id WHERE e.trip_id = ? ORDER BY e.expense_date, e.expense_id');
            all.expenses.push(...spent.map((e) => ({ ...e, file: e.receipt_file && addFile(e.receipt_file, e.receipt_original_name, 'Receipt') })));
            all.payments.push(...await rows(
                `SELECT p.*, f.username AS payer, r.username AS receiver FROM trip_payments p
                 LEFT JOIN users f ON f.user_id = p.from_user_id LEFT JOIN users r ON r.user_id = p.to_user_id WHERE p.trip_id = ? ORDER BY p.payment_id`));
        }
        const { sql, params } = visibleItemsWhere(id, userId);
        all.packing.push(...await rows(`SELECT * FROM packing_list WHERE ${sql} ORDER BY item_id`, params));
        // Who has been invited is only the owner's business.
        if (trip.role === 'owner') all.invites.push(...await rows('SELECT email, role, created_at FROM trip_invites WHERE trip_id = ? ORDER BY invite_id'));

        const page = await loadTripPrint(db, id, userId, { costs, packing: true });
        texts.push({ path: unique(`Trips/${folder}.html`), content: await renderTrip(page) });
    }

    const Trip = (row) => row.trip;
    sheet('Trips.csv', {
        Trip: (t) => t.trip_name, Owner: (t) => t.owner, 'Your role': (t) => t.role, People: (t) => t.people, Start: (t) => day(t.start_date), End: (t) => day(t.end_date),
        'Length in days': (t) => t.trip_length, From: (t) => t.start_location, 'Back to': (t) => t.end_location, Archived: (t) => yes(t.archived_at), Created: (t) => moment(t.created_at)
    }, all.trips);
    sheet('Stops.csv', { Trip, Place: (s) => s.place, Arrive: (s) => day(s.arrive_date), Leave: (s) => day(s.leave_date), 'Arrive on day': (s) => s.arrive_day, 'Leave on day': (s) => s.leave_day }, all.stops);
    sheet('Bookings.csv', {
        Trip, Type: (b) => b.accommodation_type, Name: (b) => b.vendor_name, Start: (b) => day(b.start_date), 'Start time': (b) => time(b.start_time), End: (b) => day(b.end_date), 'End time': (b) => time(b.end_time),
        Place: (b) => b.location, From: (b) => b.start_location, To: (b) => b.end_location, 'Flight or train number': (b) => b.travel_number, Confirmation: (b) => b.confirmation_number,
        Phone: (b) => b.phone, Notes: (b) => b.notes, Link: (b) => b.booking_link, File: (b) => b.file, Added: (b) => moment(b.uploaded_at)
    }, all.bookings);
    sheet('Itinerary.csv', {
        Trip, Date: (a) => day(a.activity_date), 'Day number': (a) => a.day_number, Start: (a) => time(a.start_time), End: (a) => time(a.end_time), Duration: (a) => time(a.duration),
        Type: (a) => a.activity_type, Name: (a) => a.activity_name, Place: (a) => a.location, Details: (a) => a.details
    }, all.activities);
    sheet('Expenses.csv', {
        Trip, Date: (e) => day(e.expense_date), Category: (e) => e.category, Description: (e) => e.description, Amount: (e) => e.amount, Currency: (e) => e.currency, 'Paid by': (e) => e.payer, Receipt: (e) => e.file
    }, all.expenses);
    sheet('Payments.csv', { Trip, From: (p) => p.payer, To: (p) => p.receiver, Amount: (p) => p.amount, Currency: (p) => p.currency, Marked: (p) => moment(p.created_at) }, all.payments);
    sheet('Packing lists.csv', { Trip, Item: (i) => i.item_name, Packed: (i) => yes(i.packed), List: (i) => (i.user_id == null ? 'Shared' : 'Yours') }, all.packing);
    sheet('Invites.csv', { Trip, Email: (i) => i.email, Role: (i) => i.role, Sent: (i) => moment(i.created_at) }, all.invites);

    const [imports] = await db.query('SELECT * FROM pending_imports WHERE user_id = ? ORDER BY import_id', [userId]);
    sheet('Forwarded emails.csv', {
        Received: (i) => moment(i.received_at), From: (i) => i.sender_email, Subject: (i) => i.subject, Document: (i) => i.original_name, Status: (i) => i.status,
        'What Kosmos read from it': (i) => (i.extracted_data && typeof i.extracted_data === 'object' ? JSON.stringify(i.extracted_data) : i.extracted_data), File: (i) => i.file
    }, imports.map((row) => {
        if (!row.file_name) return row;
        const path = unique(`Files/Forwarded emails/${safeName(row.original_name, 'Email.pdf')}`);
        // The key says what kind of file it is; the name may only be a subject.
        const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(row.file_name) || [''])[0];
        const named = /\.[A-Za-z0-9]{1,5}$/.test(path) || !ext ? path : unique(`${path}${ext}`);
        files.push({ path: named, key: row.file_name });
        return { ...row, file: named };
    }));
    return { texts, files };
}

const about = (missing) => `This is your data from Kosmos.

The .csv files open in Excel, Numbers or Google Sheets.
The Trips folder has a page to read for each trip. Open it in a browser, or print it.
The Files folder has the documents and receipts stored with your trips, and the ones you forwarded by email.

Trips other people own are included as you see them in Kosmos.
${missing.length ? `\nThese files could not be fetched, and are empty here. Try the download again later, or contact us:\n${missing.map((path) => `- ${path}`).join('\n')}\n` : ''}`.replace(/\n/g, '\r\n');

/**
 * The ZIP as a stream. Stored files are fetched one at a time as the download
 * gets to them, so a big one doesn't fill the server's memory. One that can't
 * be fetched is left empty and named in the last file, rather than breaking
 * the rest.
 */
function zipData({ texts, files }, s3) {
    const zip = new yazl.ZipFile();
    const missing = [];
    texts.forEach(({ path, content }) => zip.addBuffer(Buffer.from(content), path));
    files.forEach(({ path, key }) => zip.addReadStreamLazy(path, { compress: false }, (done) => {
        s3.send(new GetObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }))
            .then(async ({ Body }) => Buffer.from(await Body.transformToByteArray()))
            .catch((err) => {
                console.error(`❌ Could not add ${key} to a data download:`, err.message);
                missing.push(path);
                return Buffer.alloc(0);
            })
            .then((body) => done(null, Readable.from([body], { objectMode: false })));
    }));
    zip.addReadStreamLazy('About this download.txt', (done) => done(null, Readable.from([Buffer.from(about(missing))], { objectMode: false })));
    zip.end();
    return zip;
}

module.exports = { csvCell, csv, safeName, uniquePaths, collectData, zipData };
