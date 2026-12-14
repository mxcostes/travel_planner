require('dotenv').config();

// Each builder returns null when its env var is unset, so views can skip
// rendering the placement entirely instead of emitting an untagged link.
//
// Templates are full partner URLs with placeholders, e.g.
//   LODGING_AFFILIATE_URL=https://partner.example/hotels?q={destination}&in={checkin}&out={checkout}&aid=123
//   TRANSPORT_AFFILIATE_URL=https://partner.example/trips?from={origin}&to={destination}&date={date}&aid=123
// Dates are YYYY-MM-DD. A placeholder the template doesn't use is ignored.
function fromTemplate(template, vars) {
    if (!template) return null;
    if (typeof vars !== 'object' || vars === null) vars = { destination: vars };
    return template.replace(/\{(\w+)\}/g, (match, key) =>
        key in vars ? encodeURIComponent(vars[key] || '') : match
    );
}

// Server-local date as YYYY-MM-DD (UTC on Railway); a day either side
// doesn't matter for "is this stay already over".
function todayString() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Packing items you can't (or shouldn't) buy on Amazon: documents, money,
// bookings, prescriptions. These get no shop link.
const NOT_SHOPPABLE = [
    /\bpassports?\b/i,
    /\bvisas?\b/i,
    /\bID\b/,
    /\bdriver'?s?\s+licen[cs]e\b/i,
    /\bcash\b/i,
    /\b(credit|debit|bank)(\s+(and|or|&)\s+(credit|debit|bank))?\s+cards?\b/i,
    /\btickets?\b/i,
    /\bboarding\s+pass(es)?\b/i,
    /\bconfirmations?\b/i,
    /\bitinerar(y|ies)\b/i,
    /\binsurance\b/i,
    /\bprescriptions?\b/i,
    /\bentry\s+documents?\b/i
];

// "3x socks", "Socks (5 pairs)", "2 pairs of shorts" -> what to search for.
function shoppingQuery(itemName) {
    return String(itemName || '')
        .replace(/\([^)]*\)/g, ' ')                  // parenthetical notes
        .replace(/^\s*\d+\s*[x×]?\s+/i, '')          // leading "3x " / "3 "
        .replace(/\s+[x×]\s*\d+\s*$/i, '')           // trailing " x3"
        .replace(/^(pairs?|sets?|packs?)\s+of\s+/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

module.exports = {
    // Whether Amazon shop links are on at all (for the disclosure line).
    amazonEnabled() {
        return Boolean(process.env.AMAZON_ASSOCIATES_TAG);
    },

    // Tagged Amazon search for a packing item, or null when the tag is unset
    // or the item isn't something you'd buy. Only for web pages: Amazon
    // Associates links must not go in emails.
    amazonSearch(itemName) {
        const tag = process.env.AMAZON_ASSOCIATES_TAG;
        if (!tag) return null;
        if (NOT_SHOPPABLE.some((re) => re.test(String(itemName || '')))) return null;
        const query = shoppingQuery(itemName);
        if (!query) return null;
        return `https://www.amazon.com/s?k=${encodeURIComponent(query)}&tag=${encodeURIComponent(tag)}`;
    },

    shoppingQuery,

    activities(destination) {
        return fromTemplate(process.env.ACTIVITIES_AFFILIATE_URL, destination);
    },

    // Whether views should ask /trips/:id/activities/cards for Viator
    // activity cards (controllers/viator.js). The plain link above stays as
    // the fallback when the API has nothing or is down.
    activityCardsEnabled() {
        return Boolean(process.env.VIATOR_API_KEY);
    },

    insurance(destination) {
        return fromTemplate(process.env.INSURANCE_AFFILIATE_URL, destination);
    },

    carRental(destination) {
        return fromTemplate(process.env.CAR_RENTAL_AFFILIATE_URL, destination);
    },

    // Hotels/stays for a lodging gap. Booking sites (Stay22 included) reject
    // past dates, so a gap that has already ended gets no link, and one
    // that's under way starts its search today. `today` is YYYY-MM-DD,
    // overridable for tests.
    lodging(destination, checkin, checkout, today = todayString()) {
        if (checkout && checkout <= today) return null;
        if (checkin && checkin < today) checkin = today;
        return fromTemplate(process.env.LODGING_AFFILIATE_URL, { destination, checkin, checkout });
    },

    // Flights/trains/buses for a transport gap.
    transport(origin, destination, date) {
        return fromTemplate(process.env.TRANSPORT_AFFILIATE_URL, { origin, destination, date });
    }
};
