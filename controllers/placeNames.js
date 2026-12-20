// Tells when two differently written places are the same town, so a trip's
// list of places has each one once: "Lisbon, Portugal" (a stop), "Lisbon
// (LIS)" (a flight), "Lisboa, Portugal" (a street address).

const { cityOf, searchLabel } = require('./tripGaps');
const { airportCity, isAirport } = require('./airports');

// Local names that address lookups give for towns people write in English.
const ENGLISH = {
    lisboa: 'lisbon', roma: 'rome', firenze: 'florence', venezia: 'venice', milano: 'milan', napoli: 'naples',
    torino: 'turin', genova: 'genoa', siracusa: 'syracuse', padova: 'padua', sevilla: 'seville',
    munchen: 'munich', koln: 'cologne', nurnberg: 'nuremberg', wien: 'vienna', praha: 'prague', warszawa: 'warsaw',
    kobenhavn: 'copenhagen', goteborg: 'gothenburg', bruxelles: 'brussels', brussel: 'brussels', brugge: 'bruges',
    antwerpen: 'antwerp', 'den haag': 'the hague', geneve: 'geneva', luzern: 'lucerne', athina: 'athens',
    bucuresti: 'bucharest', beograd: 'belgrade', marrakesh: 'marrakech',
    'ciudad de mexico': 'mexico city', 'new york city': 'new york', nyc: 'new york'
};

// Towns that are also a state, province or country, so "Buffalo, New York"
// and "Gatineau, Quebec" say which region, not which town.
const ALSO_REGIONS = new Set(['new york', 'washington', 'quebec', 'mexico', 'panama', 'guatemala', 'luxembourg', 'singapore',
    'monaco', 'salzburg', 'sao paulo', 'rio de janeiro']);

const AIRPORT = /\s*\([A-Z]{3}\b[^)]*\)|\s+(international\s+|intl\.?\s+)?airport\b/gi;

// "Lisbon (LIS)", "Lisbon Airport" -> "Lisbon". A place that is nothing but
// the words taken out is left alone.
function withoutAirport(text) {
    return String(text).replace(AIRPORT, '').trim() || String(text).trim();
}

function plain(name) {
    const text = withoutAirport(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/['’.]/g, '').replace(/[\s-]+/g, ' ').trim();
    return ENGLISH[text] || text;
}

// Airlines name an airport after two towns, or a state and a town:
// "Sarasota/Bradenton", "NJ/New York". The towns in it, main one first.
function slashTowns(name) {
    return String(name).split('/').map((part) => part.trim()).filter((part) => part && !/^[A-Z]{2}$/.test(part));
}

/** The town a place is in, in a form that is equal for the same town. */
function townKey(place) {
    const airport = airportCity(place);
    if (airport) return plain(airport.city);
    const city = cityOf(place) || String(place);
    return plain(slashTowns(city)[0] || city);
}

/** A place's name to show and search with: "Lisbon (LIS)" -> "Lisbon", "JAX" -> "Jacksonville, USA". */
function townLabel(place) {
    const airport = airportCity(place);
    if (airport) return airport.city === airport.country ? airport.city : `${airport.city}, ${airport.country}`;
    const [city, ...rest] = withoutAirport(searchLabel(place) || '').split(', ');
    return [slashTowns(city)[0] || city, ...rest].join(', ').replace(/, US$/, ', USA') || null;
}

/**
 * Pure: one entry per town, in the order given.
 * `known` marks places the traveller is sure about (stops and stays); others
 * (flights, activities) may name a spot in one of those towns: "London
 * Heathrow (LHR)", "Belém Tower, Lisbon".
 * Each town is shown by its first known name, else its first; one that says
 * the country wins over one that doesn't.
 * @param places [{ place, known }]
 * -> ['Lisbon, Portugal', ...]
 */
function distinctTowns(places = []) {
    const knownTowns = new Set(places.filter((p) => p.known).map((p) => townKey(p.place)));
    const keyFor = ({ place, known }) => {
        const key = townKey(place);
        if (known || knownTowns.has(key)) return key;
        const other = slashTowns(cityOf(place) || '').map(plain).find((town) => knownTowns.has(town));
        if (other) return other;
        const parts = String(place).split(',').map((part) => plain(part)).filter(Boolean);
        const last = parts[parts.length - 1];
        if (parts.length === 2 && knownTowns.has(last) && !ALSO_REGIONS.has(last)) return last;
        if (isAirport(place)) {
            const town = [...knownTowns].find((name) => key.startsWith(`${name} `));
            if (town) return town;
        }
        return key;
    };

    const towns = new Map();
    for (const entry of places) {
        const name = townLabel(entry.place);
        if (!name) continue;
        const key = keyFor(entry);
        const score = (entry.known ? 2 : 0) + (name.includes(',') ? 1 : 0);
        const best = towns.get(key);
        if (!best) towns.set(key, { name, score });
        else if (score > best.score) Object.assign(best, { name, score });
    }
    return [...towns.values()].map((town) => town.name);
}

module.exports = { townKey, townLabel, distinctTowns };
