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

module.exports = {
    amazonSearch(itemName) {
        const tag = process.env.AMAZON_ASSOCIATES_TAG;
        if (!tag || !itemName) return null;
        return `https://www.amazon.com/s?k=${encodeURIComponent(itemName)}&tag=${encodeURIComponent(tag)}`;
    },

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

    // Hotels/stays for a lodging gap.
    lodging(destination, checkin, checkout) {
        return fromTemplate(process.env.LODGING_AFFILIATE_URL, { destination, checkin, checkout });
    },

    // Flights/trains/buses for a transport gap.
    transport(origin, destination, date) {
        return fromTemplate(process.env.TRANSPORT_AFFILIATE_URL, { origin, destination, date });
    }
};
