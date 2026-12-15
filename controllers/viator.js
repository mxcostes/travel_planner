// Viator Partner API (v2): turns a trip location into a handful of bookable
// activities for display as cards. Viator is the merchant of record - every
// card links to viator.com, and the productUrl / destination url the API
// returns already carry our pid/mcid, so clicks are attributed without us
// rebuilding the tracking link.
//
// Everything returns null (never throws) when the key is unset or Viator is
// down, so callers fall back to the plain ACTIVITIES_AFFILIATE_URL link.

const axios = require('axios');
const { cityOf, searchLabel } = require('./tripGaps');
require('dotenv').config();

const BASE_URL = process.env.VIATOR_API_BASE || 'https://api.viator.com/partner';
const TIMEOUT_MS = 8000;
const HOUR = 60 * 60 * 1000;
const DESTINATION_TTL = 7 * 24 * HOUR; // destination ids basically never change
const PRODUCTS_TTL = 6 * HOUR;         // prices/availability do
const MISS_TTL = 1 * HOUR;             // remember "no match" briefly so typos don't hammer the API
const MAX_CACHE_ENTRIES = 2000;

// key -> { value, expires }. In-memory and per-instance, like the rate limits.
const cache = new Map();
// key -> Promise, so ten people opening the same trip make one API call.
const inFlight = new Map();

function isConfigured() {
    return Boolean(process.env.VIATOR_API_KEY);
}

async function cached(key, ttlFor, load) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    if (inFlight.has(key)) return inFlight.get(key);

    const promise = (async () => {
        try {
            const value = await load();
            if (cache.size >= MAX_CACHE_ENTRIES) {
                // Map keeps insertion order: drop the oldest entry.
                cache.delete(cache.keys().next().value);
            }
            cache.set(key, { value, expires: Date.now() + ttlFor(value) });
            return value;
        } finally {
            inFlight.delete(key);
        }
    })();
    inFlight.set(key, promise);
    return promise;
}

function request(method, path, data) {
    return axios({
        method,
        url: BASE_URL + path,
        data,
        timeout: TIMEOUT_MS,
        headers: {
            'exp-api-key': process.env.VIATOR_API_KEY,
            'Accept': 'application/json;version=2.0',
            'Accept-Language': 'en-US',
            'Content-Type': 'application/json'
        }
    }).then(res => res.data);
}

// Accent- and case-insensitive key, so "Cefalu" finds Viator's "Cefalù"
// (Viator's own free-text search treats them as different words).
function normalize(name) {
    return String(name || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// How people write a place vs. what Viator calls it.
const NAME_ALIASES = {
    'united states': 'usa', 'united states of america': 'usa', 'us': 'usa', 'u s a': 'usa', 'u s': 'usa',
    'uk': 'united kingdom', 'great britain': 'united kingdom', 'england': 'united kingdom',
    'scotland': 'united kingdom', 'wales': 'united kingdom', 'northern ireland': 'united kingdom',
    'new york': 'new york city', 'nyc': 'new york city', 'ny': 'new york city',
    'uae': 'united arab emirates'
};
const alias = (key) => NAME_ALIASES[key] || key;

// Prefer real towns over regions/islands that share a name, then the lower
// id: Viator numbered its big destinations first (Naples, Italy is 508;
// Naples, Florida is 22381).
const TYPE_RANK = { CITY: 0, TOWN: 1, VILLAGE: 2, NEIGHBORHOOD: 3 };
const rankOf = (d) => [TYPE_RANK[d.type] ?? 9, d.destinationId];
function compareDestinations(a, b) {
    const [ta, ia] = rankOf(a);
    const [tb, ib] = rankOf(b);
    return ta - tb || ia - ib;
}

// The full destination tree (~3.4k entries, ~1 MB). Viator allows this
// endpoint about once per 10 seconds, so it's loaded once and kept for a
// week; after a failure we wait a minute before trying again and use
// free-text search meanwhile.
let taxonomy = null;
let taxonomyExpires = 0;
let taxonomyRetryAt = 0;
let taxonomyLoading = null;

function buildTaxonomy(destinations) {
    const byId = new Map();
    const byName = new Map();
    for (const d of destinations || []) {
        if (!d || !d.destinationId || !d.name) continue;
        byId.set(d.destinationId, d);
        const key = normalize(d.name);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(d);
    }
    return { byId, byName };
}

async function getTaxonomy() {
    if (taxonomy && taxonomyExpires > Date.now()) return taxonomy;
    if (Date.now() < taxonomyRetryAt) return taxonomy; // possibly stale, possibly null
    if (taxonomyLoading) return taxonomyLoading;

    taxonomyLoading = request('get', '/destinations')
        .then(data => {
            taxonomy = buildTaxonomy(data?.destinations);
            taxonomyExpires = Date.now() + DESTINATION_TTL;
            return taxonomy;
        })
        .catch(err => {
            console.error('⚠️ Viator destination list failed:', err.response?.status || err.message);
            taxonomyRetryAt = Date.now() + 60 * 1000;
            return taxonomy;
        })
        .finally(() => { taxonomyLoading = null; });
    return taxonomyLoading;
}

// Names of a destination and everything above it ("6.57.205.4237" ->
// Europe, Italy, Sicily, Taormina), for checking it sits in the right country.
function ancestorNames(tax, destination) {
    return String(destination.lookupId || '').split('.')
        .map(id => tax.byId.get(Number(id)))
        .filter(Boolean)
        .map(d => normalize(d.name));
}

function placeParts(location) {
    const segments = String(location).split(',').map(s => s.trim()).filter(Boolean);
    const city = cityOf(location);
    const country = segments.length >= 2 ? segments[segments.length - 1] : null;
    return {
        city: city ? alias(normalize(city)) : null,
        // A "TX 78701"-style last part isn't a country.
        country: country && !/\d/.test(country) ? alias(normalize(country)) : null
    };
}

// Every part of the address that might be the town, best guess first.
// cityOf picks the part just before the country, which is right for street
// addresses but not for Google's city format ("Cefalù, Province of Palermo,
// Italy"), so the other parts are tried too.
function townCandidates(location) {
    const segments = String(location).split(',').map(s => s.trim()).filter(Boolean);
    const { city } = placeParts(location);
    const others = segments.slice(0, segments.length >= 2 ? -1 : undefined)
        .map(seg => cityOf(seg))
        .filter(Boolean)
        .map(seg => alias(normalize(seg)));
    return [...new Set([city, ...others].filter(Boolean))];
}

// Look the town up in the destination tree. With a country in the address,
// only a destination inside that country counts. Across the address parts,
// a real town beats a region ("Paris, Île-de-France, France" is Paris), and
// otherwise the earlier guess wins.
function matchInTaxonomy(tax, location) {
    if (!tax) return null;
    const { country } = placeParts(location);

    let best = null;
    townCandidates(location).forEach((name, order) => {
        let candidates = (tax.byName.get(name) || []).filter(d => d.type !== 'COUNTRY' || name === country);
        if (country && country !== name) {
            candidates = candidates.filter(d => ancestorNames(tax, d).includes(country));
        }
        candidates.forEach(d => {
            const rank = TYPE_RANK[d.type] ?? 9;
            if (!best || rank < best.rank || (rank === best.rank && order < best.order)
                || (rank === best.rank && order === best.order && d.destinationId < best.d.destinationId)) {
                best = { d, rank, order };
            }
        });
    });
    return best ? best.d : null;
}

// Free-text fallback for places the tree doesn't name the same way. Viator
// returns the country alongside the town (Italy first), and a search for a
// town must never come back as a whole country: a country result only counts
// if the country itself was asked for. `tax`, when loaded, says which results
// are countries even if the address didn't name one.
function pickDestination(results, location, tax) {
    if (!Array.isArray(results) || results.length === 0) return null;
    const { city, country } = placeParts(location);

    const exact = results.find(r => alias(normalize(r.name)) === city);
    if (exact) return exact;
    const isCountry = (r) => {
        const name = alias(normalize(r.name));
        return name === country || tax?.byId.get(Number(r.id))?.type === 'COUNTRY';
    };
    return results.find(r => !isCountry(r)) || null;
}

// "Via Roma 1, 98039 Taormina ME, Italy" -> { id: '4237', name: 'Taormina', url }
async function findDestination(location) {
    if (!isConfigured() || !location) return null;
    const term = searchLabel(location);
    if (!term) return null;

    // A miss is only trusted for an hour if the destination tree was there
    // to check; otherwise (e.g. Viator rate-limited the tree) try again soon.
    const entry = await cached(`dest:${normalize(term)}`, (v) => {
        if (v.destination) return DESTINATION_TTL;
        return v.checkedTree ? MISS_TTL : 60 * 1000;
    }, async () => {
        const tax = await getTaxonomy();
        const match = matchInTaxonomy(tax, location);
        if (match) {
            return {
                checkedTree: true,
                destination: { id: String(match.destinationId), name: match.name, url: match.destinationUrl }
            };
        }

        const data = await request('post', '/search/freetext', {
            searchTerm: term,
            searchTypes: [{ searchType: 'DESTINATIONS', pagination: { start: 1, count: 5 } }],
            currency: 'USD'
        });
        const picked = pickDestination(data?.destinations?.results, location, tax);
        return {
            checkedTree: Boolean(tax),
            destination: picked ? { id: String(picked.id), name: picked.name, url: picked.url } : null
        };
    });
    return entry.destination;
}

function coverImage(product) {
    const images = product.images || [];
    const cover = images.find(i => i.isCover) || images[0];
    if (!cover || !Array.isArray(cover.variants)) return null;
    // Prefer a ~480px-wide landscape crop; fall back to the largest available.
    const variants = [...cover.variants].sort((a, b) => a.width - b.width);
    const fit = variants.find(v => v.width >= 400 && v.width > v.height);
    return (fit || variants[variants.length - 1] || {}).url || null;
}

function durationMinutes(duration) {
    if (!duration) return null;
    return duration.fixedDurationInMinutes
        || duration.variableDurationFromMinutes
        || null;
}

// Shape a raw product into only what the card shows. Keeps the API's own
// field names out of the views so a Viator change touches one file.
function toCard(product, currency) {
    if (!product || !product.productUrl || !product.title) return null;
    const reviews = product.reviews || {};
    return {
        code: product.productCode,
        title: product.title,
        url: product.productUrl,
        image: coverImage(product),
        rating: typeof reviews.combinedAverageRating === 'number' ? reviews.combinedAverageRating : null,
        reviewCount: reviews.totalReviews || 0,
        price: product.pricing?.summary?.fromPrice ?? null,
        currency: product.pricing?.currency || currency,
        durationMinutes: durationMinutes(product.duration),
        freeCancellation: (product.flags || []).includes('FREE_CANCELLATION')
    };
}

// Viator's top-level activity categories, as on its own "Filter" panel.
// They're tags in Viator's taxonomy (GET /products/tags); filtering on one
// also returns products tagged with its sub-categories. Ids are Viator's and
// stable. Viator ANDs multiple tags together, so the page offers one at a
// time. "Unique Experiences" (21074) is left out: the API returns nothing
// for it anywhere.
const CATEGORIES = [
    { id: 21910, label: 'Art & Culture' },
    { id: 21915, label: 'Classes & Workshops' },
    { id: 21911, label: 'Food & Drink' },
    { id: 22083, label: 'Likely To Sell Out' },
    { id: 21909, label: 'Outdoor Activities' },
    { id: 21916, label: 'Seasonal & Special Occasions' },
    { id: 21912, label: 'Tickets & Passes' },
    { id: 21913, label: 'Tours, Sightseeing & Cruises' },
    { id: 21914, label: 'Travel & Transportation Services' }
];
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.id));

// A category id from a request, or null for "all" / anything not on the list.
function categoryId(value) {
    const id = parseInt(value, 10);
    return CATEGORY_IDS.has(id) ? id : null;
}

// Top activities for a location: { destination, products } once the place
// is known (products may be empty, e.g. no Food & Drink in a small town), or
// null if Viator isn't set up / reachable / doesn't know the place. `count`
// is capped so a crafted request can't pull a huge page; `tag` must be one
// of CATEGORIES.
async function topActivities(location, { count = 6, currency = 'USD', tag = null } = {}) {
    if (!isConfigured() || !location) return null;
    const size = Math.min(Math.max(parseInt(count, 10) || 6, 1), 12);
    const category = categoryId(tag);

    try {
        const destination = await findDestination(location);
        if (!destination) return null;

        const key = `products:${destination.id}:${currency}:${size}:${category || 'all'}`;
        const products = await cached(key, () => PRODUCTS_TTL, async () => {
            const filtering = {
                destination: destination.id,
                rating: { from: 4, to: 5 }
            };
            if (category) filtering.tags = [category];
            const data = await request('post', '/products/search', {
                filtering,
                // DEFAULT is Viator's "featured" order - well-reviewed and
                // popular, without the "highest rating" sort's bias toward
                // pricey private tours with a handful of reviews.
                sorting: { sort: 'DEFAULT' },
                pagination: { start: 1, count: size },
                currency
            });
            return (data?.products || []).map(p => toCard(p, currency)).filter(Boolean);
        });

        return { destination, products };
    } catch (err) {
        console.error('⚠️ Viator lookup failed:', err.response?.status || '', err.response?.data?.message || err.message);
        return null;
    }
}

module.exports = { isConfigured, findDestination, topActivities, CATEGORIES, categoryId, pickDestination, matchInTaxonomy, buildTaxonomy, normalize, toCard, _cache: cache };
