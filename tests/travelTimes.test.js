const test = require('node:test');
const assert = require('node:assert/strict');
const tt = require('../controllers/travelTimes');

// Stands in for Google: `answer(origin, destination)` gives an element.
function google(answer) {
    const calls = [];
    const get = async (url, { params }) => {
        calls.push(params);
        const elements = params.destinations.split('|').map((d) => answer(params.origins, d));
        return { data: { status: 'OK', rows: [{ elements }] } };
    };
    return { get, calls };
}
const ok = (seconds) => ({ status: 'OK', duration: { value: seconds, text: `${seconds} s` } });
const places = { start: 'Hotel', 1: 'A', 2: 'B', 3: null };

test.beforeEach(() => tt.clearCache());

test('one request per origin, and the second time none', async () => {
    const g = google(() => ok(601));
    const pairs = [['start', 1], ['start', 2], [1, 2], [2, 1]];
    const times = await tt.lookUp(pairs, places, 'driving', g);
    assert.equal(g.calls.length, 3);
    assert.deepEqual(times['start>1'], { minutes: 11 }, 'rounded up');
    assert.deepEqual(await tt.lookUp(pairs, places, 'driving', g), times);
    assert.equal(g.calls.length, 3);
    await tt.lookUp([['start', 1]], places, 'walking', g);
    assert.equal(g.calls.length, 4, 'another mode is another answer');
});

test('no location, no route and a failed request are errors, never numbers', async () => {
    const none = google(() => ({ status: 'ZERO_RESULTS' }));
    assert.deepEqual(await tt.lookUp([[1, 3], [1, 2]], places, 'driving', none),
        { '1>3': { error: 'no_location' }, '1>2': { error: 'no_route' } });

    tt.clearCache();
    const log = console.error;
    console.error = () => {};
    try {
        const down = { get: async () => { throw new Error('timeout'); } };
        assert.deepEqual(await tt.lookUp([[1, 2]], places, 'driving', down), { '1>2': { error: 'failed' } });
    } finally { console.error = log; }
    // A failure isn't remembered.
    assert.deepEqual(await tt.lookUp([[1, 2]], places, 'driving', google(() => ok(60))), { '1>2': { minutes: 1 } });
});

test('a user can only look up so many pairs an hour', async () => {
    const many = {};
    const pairs = [];
    for (let i = 1; i <= tt.PAIRS_PER_HOUR + 1; i++) { many[i] = `P${i}`; pairs.push(['start', i]); }
    many.start = 'Hotel';
    const g = google(() => ok(60));
    const times = await tt.lookUp(pairs, many, 'driving', { get: g.get, user: 1 });
    assert.equal(g.calls.length, 0);
    assert.deepEqual(times['start>1'], { error: 'limit' });
    assert.deepEqual((await tt.lookUp(pairs.slice(0, 1), many, 'driving', { get: g.get, user: 1 }))['start>1'], { minutes: 1 });
});

test('placeOf prefers the place id, then the point, then the text', () => {
    assert.equal(tt.placeOf({ place_id: 'abc', lat: 1, lng: 2, location: 'X' }), 'place_id:abc');
    assert.equal(tt.placeOf({ lat: '35.1', lng: '139.2', location: 'X' }), '35.1,139.2');
    assert.equal(tt.placeOf({ lat: null, lng: null, location: ' Shibuya | Sky ' }), 'Shibuya Sky');
    assert.equal(tt.placeOf({ location: ' ' }), null);
});

test('estimate gives Google\'s wording, or why not', async () => {
    assert.deepEqual(await tt.estimate('A', 'B', 'driving', google(() => ok(60)).get), { text: '60 s' });
    assert.deepEqual(await tt.estimate('A', 'B', 'driving', google(() => ({ status: 'NOT_FOUND' })).get), { error: 'NOT_FOUND' });
});
