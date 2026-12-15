const test = require('node:test');
const assert = require('node:assert/strict');
const { pickDestination, matchInTaxonomy, buildTaxonomy, normalize, toCard, topActivities, CATEGORIES, categoryId } = require('../controllers/viator');

const italy = { id: 57, name: 'Italy' };
const taormina = { id: 4237, name: 'Taormina' };

// A slice of Viator's real destination tree (ids and lookupIds as the API gives them).
const tax = buildTaxonomy([
    { destinationId: 6, name: 'Europe', type: 'REGION', lookupId: '6' },
    { destinationId: 8, name: 'North America', type: 'REGION', lookupId: '8' },
    { destinationId: 57, name: 'Italy', type: 'COUNTRY', lookupId: '6.57' },
    { destinationId: 77, name: 'USA', type: 'COUNTRY', lookupId: '8.77' },
    { destinationId: 205, name: 'Sicily', type: 'REGION', lookupId: '6.57.205' },
    { destinationId: 51, name: 'France', type: 'COUNTRY', lookupId: '6.51' },
    { destinationId: 5636, name: 'Île-de-France', type: 'REGION', lookupId: '6.51.5636' },
    { destinationId: 479, name: 'Paris', type: 'CITY', lookupId: '6.51.5636.479' },
    { destinationId: 4815, name: 'Palermo', type: 'CITY', lookupId: '6.57.205.4815' },
    { destinationId: 4237, name: 'Taormina', type: 'CITY', lookupId: '6.57.205.4237' },
    { destinationId: 26110, name: 'Cefalù', type: 'CITY', lookupId: '6.57.205.26110' },
    { destinationId: 508, name: 'Naples', type: 'CITY', lookupId: '6.57.508' },
    { destinationId: 276, name: 'Florida', type: 'STATE', lookupId: '8.77.276' },
    { destinationId: 22381, name: 'Naples', type: 'CITY', lookupId: '8.77.276.22381' },
    { destinationId: 5560, name: 'New York', type: 'STATE', lookupId: '8.77.5560' },
    { destinationId: 687, name: 'New York City', type: 'CITY', lookupId: '8.77.5560.687' }
]);
const idOf = (location) => matchInTaxonomy(tax, location)?.destinationId ?? null;

test('normalize ignores accents and punctuation', () => {
    assert.equal(normalize('Cefalù'), 'cefalu');
    assert.equal(normalize('  St. Moritz '), 'st moritz');
});

test('matchInTaxonomy finds the town from a full street address', () => {
    assert.equal(idOf('Via Roma 1, 98039 Taormina ME, Italy'), 4237);
    assert.equal(idOf('Cefalu'), 26110);
    assert.equal(idOf('Cefalu, Italy'), 26110);
});

test('matchInTaxonomy reads Google\'s "town, province, country" format', () => {
    assert.equal(idOf('Cefalù, Province of Palermo, Italy'), 26110);
    assert.equal(idOf('Taormina, Metropolitan City of Messina, Italy'), 4237);
    // The region is in the tree too, but the city wins.
    assert.equal(idOf('Paris, Île-de-France, France'), 479);
    assert.equal(idOf('Palermo, Province of Palermo, Italy'), 4815);
});

test('matchInTaxonomy uses the country to pick between same-named towns', () => {
    assert.equal(idOf('Naples, Italy'), 508);
    assert.equal(idOf('5th Ave S, Naples, FL 34102, USA'), 22381);
    assert.equal(idOf('Naples, FL, United States'), 22381);
    // No country: the older (lower id) destination wins.
    assert.equal(idOf('Naples'), 508);
});

test('matchInTaxonomy maps common names to Viator\'s and refuses a wrong country', () => {
    assert.equal(idOf('New York, NY, USA'), 687);
    assert.equal(idOf('NYC'), 687);
    assert.equal(idOf('Taormina, USA'), null);
    assert.equal(idOf('Atlantis'), null);
    assert.equal(matchInTaxonomy(null, 'Taormina'), null);
});

test('pickDestination prefers the town over the country Viator lists first', () => {
    assert.equal(pickDestination([italy, taormina], 'Via Roma 1, 98039 Taormina ME, Italy'), taormina);
    assert.equal(pickDestination([italy, taormina], 'Taormina, Italy'), taormina);
});

test('pickDestination falls back to a non-country result, then the first', () => {
    const sicily = { id: 205, name: 'Sicily' };
    assert.equal(pickDestination([italy, sicily], 'Cefalu, Italy'), sicily);
    assert.equal(pickDestination([italy], 'Italy'), italy);
    assert.equal(pickDestination([], 'Nowhere'), null);
    assert.equal(pickDestination(undefined, 'Nowhere'), null);
});

test('pickDestination never answers a town with only its country', () => {
    assert.equal(pickDestination([italy], 'Cefalu, Italy'), null);
    // No country in the query: the destination tree says Italy is one.
    assert.equal(pickDestination([italy], 'Somewhere', tax), null);
});

test('toCard keeps only what the card shows and picks a landscape image', () => {
    const card = toCard({
        productCode: 'X1',
        title: 'Etna tour',
        productUrl: 'https://www.viator.com/tours/x?pid=P1&mcid=42383',
        images: [{ isCover: true, variants: [
            { width: 100, height: 100, url: 'sq.jpg' },
            { width: 480, height: 320, url: 'wide.jpg' },
            { width: 720, height: 480, url: 'big.jpg' }
        ] }],
        reviews: { combinedAverageRating: 4.8, totalReviews: 1341 },
        duration: { fixedDurationInMinutes: 540 },
        pricing: { summary: { fromPrice: 116.51 }, currency: 'EUR' },
        flags: ['FREE_CANCELLATION']
    }, 'USD');
    assert.deepEqual(card, {
        code: 'X1',
        title: 'Etna tour',
        url: 'https://www.viator.com/tours/x?pid=P1&mcid=42383',
        image: 'wide.jpg',
        rating: 4.8,
        reviewCount: 1341,
        price: 116.51,
        currency: 'EUR',
        durationMinutes: 540,
        freeCancellation: true
    });
});

test('toCard drops products without a link or title and tolerates missing fields', () => {
    assert.equal(toCard({ title: 'No link' }, 'USD'), null);
    const bare = toCard({ title: 'Bare', productUrl: 'https://www.viator.com/t' }, 'USD');
    assert.equal(bare.image, null);
    assert.equal(bare.rating, null);
    assert.equal(bare.price, null);
    assert.equal(bare.currency, 'USD');
    assert.equal(bare.freeCancellation, false);
});

test('topActivities returns null without an API key', async () => {
    const saved = process.env.VIATOR_API_KEY;
    delete process.env.VIATOR_API_KEY;
    try {
        assert.equal(await topActivities('Paris, France'), null);
    } finally {
        if (saved !== undefined) process.env.VIATOR_API_KEY = saved;
    }
});

test('categoryId accepts only the listed Viator categories', () => {
    assert.equal(categoryId('21911'), 21911); // Food & Drink
    assert.equal(categoryId(21910), 21910);
    assert.equal(categoryId(''), null);
    assert.equal(categoryId(undefined), null);
    assert.equal(categoryId('12345'), null); // a real-looking tag that isn't offered
    // Only the parsed number is ever used, so trailing junk can't reach Viator.
    assert.equal(categoryId('21911; DROP'), 21911);
    assert.equal(categoryId('abc'), null);
});

test('CATEGORIES have unique ids and labels', () => {
    assert.equal(new Set(CATEGORIES.map(c => c.id)).size, CATEGORIES.length);
    assert.ok(CATEGORIES.every(c => Number.isInteger(c.id) && c.label));
});
