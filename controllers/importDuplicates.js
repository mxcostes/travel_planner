// Spots when something being imported is already in the trip, so the review
// pages can show the two side by side and let the user keep one instead of
// saving a second copy. The common case is an update: an airline emails a
// schedule change for a flight that's already saved, and the new times should
// replace the old ones.
//
// Everything here is pure (rows in, matches out) so it can be unit tested;
// the routes load the rows.

const { toDay, dayToYmd, cityOf } = require('./tripGaps');

// ---------- small normalizers ----------

function clean(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

function ymd(value) {
    const day = toDay(value);
    return day === null ? '' : dayToYmd(day);
}

// "10:05:00" and "10:05" are the same time.
function hhmm(value) {
    const match = /^(\d{1,2}):(\d{2})/.exec(clean(value));
    return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

function parseJson(value) {
    if (!value) return null;
    if (typeof value === 'object') return value;
    try { return JSON.parse(value); } catch (e) { return null; }
}

// Confirmation codes get written "ABC-123", "abc 123" or "ABC123".
function normalizeConfirmation(value) {
    const code = clean(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return code.length >= 4 ? code : '';
}

// A saved booking's confirmation number lives in the extraction it came from.
function confirmationOf(booking) {
    if (!booking) return '';
    if (booking.confirmation_number) return clean(booking.confirmation_number);
    const extracted = parseJson(booking.extracted_data);
    return clean(extracted && extracted.booking && extracted.booking.confirmation_number);
}

const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'at', 'in', 'on', 'for', 'from', 'by', 'with', 'de', 'la', 'le']);

// Words that say what kind of business it is rather than which one, so
// "UNA Hotels Capotaormina" and "Capotaormina" still line up.
const GENERIC_VENDOR_WORDS = new Set([
    'air', 'airline', 'airlines', 'airways', 'lines', 'hotel', 'hotels', 'resort', 'resorts', 'inn', 'suites',
    'hostel', 'rent', 'rental', 'rentals', 'car', 'cars', 'inc', 'llc', 'ltd', 'co', 'company', 'group',
    'international', 'com', 'booking', 'bookings', 'reservation', 'reservations'
]);

function words(value) {
    return clean(value).toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .split(/[^a-z0-9]+/)
        .filter(w => w && !STOPWORDS.has(w));
}

function vendorWords(value) {
    const all = words(value);
    const specific = all.filter(w => !GENERIC_VENDOR_WORDS.has(w));
    return new Set(specific.length ? specific : all);
}

function vendorsSimilar(a, b) {
    const setA = vendorWords(a);
    const setB = vendorWords(b);
    if (!setA.size || !setB.size) return false;
    const [small, big] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
    return [...small].every(w => big.has(w));
}

// Share of words in common, 0..1.
function nameSimilarity(a, b) {
    const setA = new Set(words(a));
    const setB = new Set(words(b));
    if (!setA.size || !setB.size) return 0;
    let shared = 0;
    setA.forEach(w => { if (setB.has(w)) shared++; });
    return shared / Math.min(setA.size, setB.size);
}

// Flight numbers like "AC 870", "U21234", "LH0402". Only upper-case codes
// count, so ordinary words ("at 9") don't.
function flightNumbers(...texts) {
    const found = new Set();
    const pattern = /\b([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])\s?0*([1-9][0-9]{0,3})\b/g;
    texts.forEach(text => {
        let match;
        const source = clean(text);
        while ((match = pattern.exec(source)) !== null) {
            found.add(match[1] + match[2]);
        }
    });
    return found;
}

// Days between two date ranges; 0 when they overlap. null if either is undated.
function rangeGap(startA, endA, startB, endB) {
    const sA = toDay(startA), sB = toDay(startB);
    if (sA === null || sB === null) return null;
    const eA = toDay(endA) ?? sA;
    const eB = toDay(endB) ?? sB;
    return Math.max(0, Math.max(sA, sB) - Math.min(eA, eB));
}

function same(a, b) {
    return clean(a).toLowerCase() === clean(b).toLowerCase();
}

function diffFields(fields, saved, incoming) {
    return fields.map(({ field, label, format = clean }) => {
        const savedValue = format(saved[field]);
        const incomingValue = format(incoming[field]);
        return { field, label, saved: savedValue, incoming: incomingValue, changed: !same(savedValue, incomingValue) };
    });
}

// ---------- bookings ----------

const BOOKING_FIELDS = [
    { field: 'accommodation_type', label: 'Type' },
    { field: 'vendor_name', label: 'Vendor' },
    { field: 'start_date', label: 'Start date', format: ymd },
    { field: 'end_date', label: 'End date', format: ymd },
    { field: 'start_time', label: 'Start time', format: hhmm },
    { field: 'end_time', label: 'End time', format: hhmm },
    { field: 'travel_number', label: 'Flight / train no.' },
    { field: 'location', label: 'Location' },
    { field: 'start_location', label: 'Start location' },
    { field: 'end_location', label: 'End location' },
    { field: 'booking_link', label: 'Booking link' },
    { field: 'confirmation_number', label: 'Confirmation #', format: normalizeConfirmation },
    { field: 'phone', label: 'Phone' },
    { field: 'notes', label: 'Notes' }
];

// How close two booking dates can be and still be "the same booking, moved".
const BOOKING_DATE_SLACK_DAYS = 3;

function bookingMatch(candidate, existing) {
    const confA = normalizeConfirmation(confirmationOf(candidate));
    const confB = normalizeConfirmation(confirmationOf(existing));
    if (confA && confB) {
        // Both have one: it settles the question either way.
        return confA === confB
            ? { strength: 'strong', reason: `Same confirmation number (${confirmationOf(existing)})` }
            : null;
    }

    if (!same(candidate.accommodation_type, existing.accommodation_type)) return null;
    if (!vendorsSimilar(candidate.vendor_name, existing.vendor_name)) return null;

    const gap = rangeGap(candidate.start_date, candidate.end_date, existing.start_date, existing.end_date);
    if (gap === null || gap > BOOKING_DATE_SLACK_DAYS) return null;
    return {
        strength: 'likely',
        reason: gap === 0
            ? `Same ${clean(existing.accommodation_type).toLowerCase() || 'booking'} with ${clean(existing.vendor_name)} on overlapping dates`
            : `Same ${clean(existing.accommodation_type).toLowerCase() || 'booking'} with ${clean(existing.vendor_name)}, ${gap} day${gap === 1 ? '' : 's'} apart`,
        gap
    };
}

/**
 * Saved bookings that look like the same reservation as `candidate`,
 * best first, each with a field-by-field comparison.
 * @param candidate  extracted booking fields (confirmation_number included)
 * @param existing   rows from `bookings` (extra columns like trip_name pass through)
 */
function findBookingDuplicates(candidate, existing = []) {
    const incoming = { ...candidate, confirmation_number: confirmationOf(candidate) };
    return existing
        .map(row => {
            const match = bookingMatch(candidate, row);
            if (!match) return null;
            const saved = { ...row, confirmation_number: confirmationOf(row) };
            const diff = diffFields(BOOKING_FIELDS, saved, incoming);
            return { booking: row, ...match, diff, identical: diff.every(d => !d.changed || !d.incoming) };
        })
        .filter(Boolean)
        .sort((a, b) => (a.strength === b.strength ? (a.gap || 0) - (b.gap || 0) : a.strength === 'strong' ? -1 : 1));
}

// ---------- itinerary entries ----------

const ITINERARY_FIELDS = [
    { field: 'activity_type', label: 'Type' },
    { field: 'activity_name', label: 'Name' },
    { field: 'activity_date', label: 'Date', format: ymd },
    { field: 'start_time', label: 'Time', format: hhmm },
    { field: 'location', label: 'Location' },
    { field: 'details', label: 'Details' }
];

function itineraryMatch(segment, item) {
    const gap = rangeGap(segment.activity_date, null, item.activity_date, null);

    const shared = [...flightNumbers(segment.activity_name, segment.details)]
        .filter(code => flightNumbers(item.activity_name, item.details).has(code));
    // A schedule change can move a flight across midnight.
    if (shared.length && (gap === null || gap <= 1)) {
        return { strength: 'strong', reason: `Same flight (${shared[0]})` };
    }

    if (gap === 0 && nameSimilarity(segment.activity_name, item.activity_name) >= 0.6) {
        return { strength: 'likely', reason: 'Same name on the same day' };
    }
    return null;
}

// ---------- expenses ----------

const EXPENSE_FIELDS = [
    { field: 'category', label: 'Category' },
    { field: 'description', label: 'Description' },
    { field: 'amount', label: 'Amount', format: v => (clean(v) === '' ? '' : (Math.round(parseFloat(v) * 100) / 100).toFixed(2)) },
    { field: 'currency', label: 'Currency', format: v => clean(v).toUpperCase() || 'USD' },
    { field: 'expense_date', label: 'Date', format: ymd }
];

function expenseMatch(item, expense) {
    const gap = rangeGap(item.expense_date, null, expense.expense_date, null);
    if (gap !== null && gap > 1) return null;

    const sameAmount = Math.abs((parseFloat(item.amount) || 0) - (parseFloat(expense.amount) || 0)) < 0.005
        && same(clean(item.currency) || 'USD', clean(expense.currency) || 'USD');
    const similarName = nameSimilarity(item.description, expense.description) >= 0.6;

    // The same charge filed under another category: same amount, same day,
    // same description.
    if (!same(item.category, expense.category)) {
        return sameAmount && gap === 0 && similarName
            ? { strength: 'likely', reason: `Same amount and description, filed under ${clean(expense.category)}` }
            : null;
    }

    if (sameAmount && (similarName || !clean(item.description) || !clean(expense.description))) {
        return { strength: 'strong', reason: 'Same amount and category' };
    }
    if (similarName) {
        return { strength: 'likely', reason: 'Same description, different amount' };
    }
    return null;
}

// Pairs each incoming item with at most one saved row, and never gives one
// saved row to two incoming items (strong matches are handed out first).
function pairUp(incomingItems, savedRows, matchFn, fields) {
    const candidates = [];
    incomingItems.forEach((item, i) => {
        savedRows.forEach((row, j) => {
            const match = matchFn(item, row);
            if (match) candidates.push({ i, j, match });
        });
    });
    candidates.sort((a, b) => (a.match.strength === b.match.strength ? 0 : a.match.strength === 'strong' ? -1 : 1));

    const result = incomingItems.map(() => null);
    const taken = new Set();
    candidates.forEach(({ i, j, match }) => {
        if (result[i] || taken.has(j)) return;
        taken.add(j);
        const diff = diffFields(fields, savedRows[j], incomingItems[i]);
        result[i] = { row: savedRows[j], ...match, diff, identical: diff.every(d => !d.changed || !d.incoming) };
    });
    return result;
}

/** One entry per segment: null, or { row, strength, reason, diff, identical }. */
function matchItinerary(segments = [], existing = []) {
    return pairUp(segments, existing, itineraryMatch, ITINERARY_FIELDS);
}

function matchExpenses(items = [], existing = []) {
    return pairUp(items, existing, expenseMatch, EXPENSE_FIELDS);
}

// ---------- packing list ----------

function packingKey(name) {
    return words(name).map(w => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)).join(' ');
}

/**
 * Says where each imported item already is (case, punctuation and plurals
 * ignored). `already`: 'mine' or 'group' for the list that has it, 'repeat' for
 * one further up the same import, null for a new one.
 */
function markPackedAlready(items = [], existing = []) {
    const have = new Map();
    // The member's own list goes last, so it wins when both have the item.
    [...existing].sort((a, b) => (a.user_id != null) - (b.user_id != null))
        .forEach(row => have.set(packingKey(row.item_name), row.user_id != null ? 'mine' : 'group'));
    return items.map(item => {
        const key = packingKey(item.item_name);
        // Nothing left to compare, such as a name in another script.
        if (!key) return { ...item, already: null };
        const already = have.get(key) || null;
        if (!already) have.set(key, 'repeat');
        return { ...item, already };
    });
}

// ---------- stops ----------
// A stop is a town and the nights spent there: arrive_date, and leave_date
// (the morning they go; null = open-ended, until the next stop). The same
// town on overlapping or back-to-back dates is one stay entered twice, and
// "keeping one" means combining them into a single stop covering both. A
// different town on the same dates isn't a duplicate: that's how a day gets
// moved somewhere else.

function townKey(place) {
    return words(cityOf(place) || place).join(' ');
}

function sameTown(a, b) {
    const keyA = townKey(a);
    const keyB = townKey(b);
    return !!keyA && keyA === keyB;
}

/** The one stop covering both (earliest arrival; open-ended if either is). */
function combineStops(saved, incoming) {
    const arrivals = [ymd(saved.arrive_date), ymd(incoming.arrive_date)].filter(Boolean).sort();
    const leaves = [ymd(saved.leave_date), ymd(incoming.leave_date)];
    const openEnded = (!leaves[0] && arrivals.length) || (!leaves[1] && arrivals.length);
    return {
        place: clean(saved.place),
        arrive_date: arrivals[0] || null,
        leave_date: openEnded ? null : (leaves.filter(Boolean).sort().pop() || null)
    };
}

const STOP_FIELDS = [
    { field: 'place', label: 'Place' },
    { field: 'arrive_date', label: 'Arrive', format: ymd },
    { field: 'leave_date', label: 'Leave', format: v => ymd(v) || '' }
];

function stopMatch(incoming, saved) {
    if (!sameTown(incoming.place, saved.place)) return null;
    const arriveA = ymd(incoming.arrive_date);
    const arriveB = ymd(saved.arrive_date);
    if (!arriveA || !arriveB) {
        // Undated stops only match each other.
        return !arriveA && !arriveB ? { strength: 'strong', reason: `${clean(saved.place)} is already a stop` } : null;
    }
    // Leave dates are the morning of departure, so a stay ends the night
    // before; an open-ended stay counts as its first night here.
    const endA = ymd(incoming.leave_date) || arriveA;
    const endB = ymd(saved.leave_date) || arriveB;
    const gap = rangeGap(arriveA, endA, arriveB, endB);
    if (gap === null || gap > 0) return null;
    return { strength: 'strong', reason: `Already staying in ${clean(saved.place)} around these dates` };
}

function withCombined(match, incoming) {
    const combined = combineStops(match.row, incoming);
    // "Rome" and "Rome, Italy" are the same town, not a change.
    const diff = match.diff.map(d => (d.field === 'place' ? { ...d, changed: false } : d));
    const unchanged = ymd(combined.arrive_date) === ymd(match.row.arrive_date)
        && ymd(combined.leave_date) === ymd(match.row.leave_date);
    return { ...match, diff, combined, identical: unchanged };
}

/** One entry per incoming stop: null, or { row, reason, diff, combined, identical }. */
function matchStops(stops = [], existing = []) {
    return pairUp(stops, existing, stopMatch, STOP_FIELDS).map((match, i) => (match ? withCombined(match, stops[i]) : null));
}

function findStopDuplicate(stop, existing = []) {
    return matchStops([stop], existing)[0];
}

// ---------- one item typed in by hand ----------

/** Best saved itinerary entry that looks like `item`, or null. */
function findItineraryDuplicate(item, existing = []) {
    return matchItinerary([item], existing)[0];
}

function findExpenseDuplicate(item, existing = []) {
    return matchExpenses([item], existing)[0];
}

/** The saved packing-list row with the same item, or null. */
function findPackingDuplicate(itemName, existing = []) {
    const key = packingKey(itemName);
    if (!key) return null;
    const row = existing.find(r => packingKey(r.item_name) === key);
    if (!row) return null;
    const diff = [{ field: 'item_name', label: 'Item', saved: clean(row.item_name), incoming: clean(itemName), changed: !same(row.item_name, itemName) }];
    return { row, strength: 'strong', reason: 'Already on the packing list', diff, identical: true };
}

module.exports = {
    findBookingDuplicates,
    findItineraryDuplicate,
    findExpenseDuplicate,
    findPackingDuplicate,
    findStopDuplicate,
    matchStops,
    combineStops,
    matchItinerary,
    matchExpenses,
    markPackedAlready,
    confirmationOf,
    // exported for tests
    vendorsSimilar,
    flightNumbers,
    normalizeConfirmation
};
