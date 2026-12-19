// Travel times from Google's Distance Matrix, for the itinerary's "Estimate
// Travel Time" box (estimate) and "Reorder and plan" (lookUp). Runs on the
// server only, so the key never reaches the page or the logs.

const axios = require('axios');

const URL = 'https://maps.googleapis.com/maps/api/distancematrix/json';
const MODES = ['driving', 'walking'];
const MAX_DESTINATIONS = 25;   // Google's limit for one request
const PARALLEL = 5;
const CACHE_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 5000;
// Google bills per pair, and one request can ask for hundreds, so the
// per-request rate limit alone doesn't bound the cost.
const HOUR = 60 * 60 * 1000;
const PAIRS_PER_HOUR = 3000;

const cache = new Map();  // "mode|from|to" -> { value, at }
const spent = new Map();  // user id -> { pairs, since }

// GOOGLE_API_KEY is restricted by HTTP referrer for the client-side Maps
// JS/Places Autocomplete embedded in page source - that restriction makes
// Google reject it for this server-to-server call, which never carries a
// Referer header. This needs its own key with no referrer restriction.
const apiKey = () => process.env.GOOGLE_SERVER_API_KEY || process.env.GOOGLE_API_KEY;

async function matrix(origin, destinations, mode, get = axios.get) {
    const { data } = await get(URL, {
        params: { origins: origin, destinations: destinations.join('|'), mode, key: apiKey() },
        timeout: 10000
    });
    return data;
}

/** One trip between two typed places: { text } as Google words it, or { error }. */
async function estimate(start, end, mode, get) {
    // A "|" would ask for several places at once.
    const data = await matrix(String(start).replace(/\|/g, ' '), [String(end).replace(/\|/g, ' ')], mode, get);
    const element = data.status === 'OK' && data.rows[0]?.elements[0];
    if (element && element.status === 'OK') return { text: element.duration.text };
    return { error: (element && element.status) || data.status || 'UNKNOWN' };
}

/** How to name a saved place to Google: its place id, else its point, else its text. Null with none. */
function placeOf({ place_id, lat, lng, location } = {}) {
    if (place_id) return `place_id:${place_id}`;
    if (lat != null && lng != null) return `${Number(lat)},${Number(lng)}`;
    const text = String(location || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    return text || null;
}

function cached(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_MS) {
        cache.delete(key);
        return null;
    }
    return hit.value;
}
function remember(key, value) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { value, at: Date.now() });
}

// Counts pairs against the user's hour; false (and nothing counted) when over.
function spend(user, pairs) {
    const now = Date.now();
    let record = spent.get(user);
    if (!record || now - record.since > HOUR) {
        record = { pairs: 0, since: now };
        spent.set(user, record);
    }
    if (record.pairs + pairs > PAIRS_PER_HOUR) return false;
    record.pairs += pairs;
    return true;
}

/**
 * pairs: [[fromKey, toKey]]; places: key -> placeOf() text or null.
 * -> { "from>to": { minutes } | { error } }, error being 'no_location',
 * 'no_route', 'limit' or 'failed'. One request per starting place, each
 * asking for all the places wanted from it.
 */
async function lookUp(pairs, places, mode, { user = null, get } = {}) {
    const times = {};
    const wanted = new Map(); // origin -> Map(destination -> ["from>to"])
    for (const [from, to] of pairs) {
        const name = `${from}>${to}`;
        const origin = places[from];
        const destination = places[to];
        if (!origin || !destination) { times[name] = { error: 'no_location' }; continue; }
        if (origin === destination) { times[name] = { minutes: 0 }; continue; }
        const hit = cached(`${mode}|${origin}|${destination}`);
        if (hit) { times[name] = hit; continue; }
        if (!wanted.has(origin)) wanted.set(origin, new Map());
        const from_ = wanted.get(origin);
        from_.set(destination, [...(from_.get(destination) || []), name]);
    }

    const requests = [];
    for (const [origin, destinations] of wanted) {
        const list = [...destinations.keys()];
        for (let i = 0; i < list.length; i += MAX_DESTINATIONS) {
            requests.push({ origin, list: list.slice(i, i + MAX_DESTINATIONS), names: destinations });
        }
    }

    const fill = (request, destination, value) => request.names.get(destination).forEach((name) => { times[name] = value; });
    const total = requests.reduce((sum, r) => sum + r.list.length, 0);
    if (total && user !== null && !spend(user, total)) {
        requests.forEach((r) => r.list.forEach((d) => fill(r, d, { error: 'limit' })));
        return times;
    }

    const run = async (request) => {
        let elements = [];
        try {
            const data = await matrix(request.origin, request.list, mode, get);
            if (data.status === 'OK') elements = data.rows[0]?.elements || [];
            else console.error('❌ Travel times refused by Google:', data.status);
        } catch (err) {
            // Not the whole error: it carries the request, and so the key.
            console.error('❌ Travel time request failed:', err.message);
        }
        request.list.forEach((destination, i) => {
            const element = elements[i];
            let value = { error: 'failed' };
            if (element && element.status === 'OK') value = { minutes: Math.ceil(element.duration.value / 60) };
            else if (element && ['ZERO_RESULTS', 'NOT_FOUND', 'MAX_ROUTE_LENGTH_EXCEEDED'].includes(element.status)) value = { error: 'no_route' };
            if (value.error !== 'failed') remember(`${mode}|${request.origin}|${destination}`, value);
            fill(request, destination, value);
        });
    };
    const queue = requests.slice();
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
        while (queue.length) await run(queue.shift());
    }));
    return times;
}

function clearCache() { cache.clear(); spent.clear(); }

module.exports = { MODES, PAIRS_PER_HOUR, estimate, lookUp, placeOf, clearCache };
