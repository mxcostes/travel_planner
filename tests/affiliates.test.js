const test = require('node:test');
const assert = require('node:assert/strict');

const STAY22 = 'https://www.stay22.com/allez/roam?aid=testaid&address={destination}&checkin={checkin}&checkout={checkout}&campaign=trip_gap';

function withEnv(vars, fn) {
    const saved = {};
    for (const k of Object.keys(vars)) { saved[k] = process.env[k]; process.env[k] = vars[k]; }
    try { return fn(require('../config/affiliates')); }
    finally {
        for (const k of Object.keys(vars)) {
            if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
        }
    }
}

test('lodging fills the Stay22 template with an encoded place and dates', () => {
    withEnv({ LODGING_AFFILIATE_URL: STAY22 }, (affiliates) => {
        assert.equal(
            affiliates.lodging('Cefalù, Italy', '2027-03-03', '2027-03-05', '2026-12-13'),
            'https://www.stay22.com/allez/roam?aid=testaid&address=Cefal%C3%B9%2C%20Italy&checkin=2027-03-03&checkout=2027-03-05&campaign=trip_gap'
        );
    });
});

test('lodging skips stays that are over and starts ongoing ones today', () => {
    withEnv({ LODGING_AFFILIATE_URL: STAY22 }, (affiliates) => {
        assert.equal(affiliates.lodging('Palermo, Italy', '2026-12-01', '2026-12-05', '2026-12-13'), null);
        assert.equal(affiliates.lodging('Palermo, Italy', '2026-12-10', '2026-12-13', '2026-12-13'), null);
        assert.match(
            affiliates.lodging('Palermo, Italy', '2026-12-10', '2026-12-16', '2026-12-13'),
            /checkin=2026-12-13&checkout=2026-12-16/
        );
    });
});

test('lodging is off without the env var', () => {
    withEnv({ LODGING_AFFILIATE_URL: '' }, (affiliates) => {
        assert.equal(affiliates.lodging('Palermo, Italy', '2027-03-03', '2027-03-05', '2026-12-13'), null);
    });
});

test('amazonSearch is off without the Associates tag', () => {
    withEnv({ AMAZON_ASSOCIATES_TAG: '' }, (affiliates) => {
        assert.equal(affiliates.amazonEnabled(), false);
        assert.equal(affiliates.amazonSearch('Sunscreen'), null);
    });
});

test('amazonSearch builds a tagged, encoded search link', () => {
    withEnv({ AMAZON_ASSOCIATES_TAG: 'kosmos-20' }, (affiliates) => {
        assert.equal(affiliates.amazonEnabled(), true);
        assert.equal(
            affiliates.amazonSearch('Universal travel adapter & cable'),
            'https://www.amazon.com/s?k=Universal%20travel%20adapter%20%26%20cable&tag=kosmos-20'
        );
    });
});

test('amazonSearch drops quantities and notes from the search', () => {
    withEnv({ AMAZON_ASSOCIATES_TAG: 'kosmos-20' }, (affiliates) => {
        assert.match(affiliates.amazonSearch('3x socks'), /\?k=socks&/);
        assert.match(affiliates.amazonSearch('Socks (5 pairs)'), /\?k=Socks&/);
        assert.match(affiliates.amazonSearch('2 pairs of shorts'), /\?k=shorts&/);
        assert.match(affiliates.amazonSearch('T-shirts x4'), /\?k=T-shirts&/);
        assert.equal(affiliates.amazonSearch('(just in case)'), null);
        assert.equal(affiliates.amazonSearch(''), null);
    });
});

test('amazonSearch skips documents, money and prescriptions', () => {
    withEnv({ AMAZON_ASSOCIATES_TAG: 'kosmos-20' }, (affiliates) => {
        for (const item of ['Passport or ID', 'Visas and entry documents', 'Some local cash',
            'Credit and debit cards', 'Train tickets', 'Printed and digital booking confirmations',
            'Travel insurance details', 'Prescription medication', "Driver's license"]) {
            assert.equal(affiliates.amazonSearch(item), null, item);
        }
        for (const item of ['Money belt', 'Ideal walking shoes', 'Playing cards', 'Motion sickness tablets']) {
            assert.ok(affiliates.amazonSearch(item), item);
        }
    });
});
