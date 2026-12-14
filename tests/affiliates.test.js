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
