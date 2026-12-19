const test = require('node:test');
const assert = require('node:assert/strict');
const ps = require('../public/js/planSchedule');

const at = ps.toMinutes;
// Travel from a table: symmetric unless both directions are given.
const table = (times) => (from, to) => times[`${from}>${to}`] ?? times[`${to}>${from}`] ?? null;
const opts = (over = {}) => ({ dayStart: at('09:00'), dayEnd: at('21:00'), buffer: 10, hasStart: true, travel: () => 20, ...over });
const flex = (id, duration = 60) => ({ id, duration, locked: false, start: null });
const lock = (id, start, duration = 60) => ({ id, duration, locked: true, start: at(start) });
const times = (result) => result.rows.map((r) => ps.toTime(r.start));

// The day from the request: Shibuya Sky is booked, the other two are not.
const tokyo = table({ 'start>goto': 22, 'start>meiji': 12, 'start>sky': 15, 'goto>meiji': 25, 'goto>sky': 24, 'meiji>sky': 9 });
const sky = lock('sky', '17:00');

test('next start is the previous end plus travel plus the buffer', () => {
    const r = ps.layout([flex('a'), flex('b', 30), flex('c')], opts());
    assert.deepEqual(times(r), ['09:30', '11:00', '12:00']);
    assert.deepEqual(r.warnings, []);
});

test('without a starting point the first stop starts the day', () => {
    assert.deepEqual(times(ps.layout([flex('a'), flex('b')], opts({ hasStart: false }))), ['09:00', '10:30']);
});

test('an early locked stop keeps its time and the gap is free time', () => {
    const r = ps.layout([flex('goto'), sky], opts({ travel: tokyo }));
    assert.equal(ps.toTime(r.rows[1].start), '17:00');
    // Gotokuji 9:32-10:32, 24 min travel and 10 buffer: ready at 11:06.
    assert.equal(r.rows[1].free, at('17:00') - at('11:06'));
});

test('a late order is kept, the lock does not move, and it says by how much', () => {
    const r = ps.layout([flex('goto', 300), flex('meiji', 120), sky], opts({ travel: tokyo }));
    assert.deepEqual(r.rows.map((x) => x.id), ['goto', 'meiji', 'sky']);
    assert.equal(ps.toTime(r.rows[2].start), '17:00');
    // 9:32-14:32, 15:07-17:07, then 9 min travel: 17:16.
    assert.deepEqual(r.warnings, [{ type: 'late', id: 'sky', otherId: 'meiji', minutes: 16 }]);
});

test('arriving on time but inside the buffer is tight, not late', () => {
    const r = ps.layout([flex('a', 65), lock('b', '11:00')], opts());
    assert.deepEqual(r.warnings, [{ type: 'tight', id: 'b', otherId: 'a', minutes: 5 }]);
});

test('a first locked stop before the day starts says when to leave', () => {
    const r = ps.layout([lock('a', '08:00'), flex('b')], opts());
    assert.deepEqual(r.warnings, []);
    assert.equal(ps.toTime(r.rows[0].leaveBy), '07:30');
    assert.equal(ps.toTime(r.rows[1].start), '09:30');
});

test('locked stops that overlap or are too close are warned about', () => {
    const overlap = ps.layout([lock('a', '10:00', 90), lock('b', '11:00')], opts());
    assert.deepEqual(overlap.warnings, [{ type: 'overlap', id: 'a', otherId: 'b', minutes: 30 }]);
    const close = ps.layout([lock('a', '10:00'), lock('b', '11:05')], opts());
    assert.deepEqual(close.warnings, [{ type: 'close', id: 'b', otherId: 'a', minutes: 15 }]);
});

test('an unknown travel time leaves later times blank until a locked stop', () => {
    const travel = table({ 'start>a': 20, 'b>c': 5, 'c>d': 10 });
    const r = ps.layout([flex('a'), flex('b'), lock('c', '15:00'), flex('d')], opts({ travel }));
    assert.deepEqual(times(r), ['09:30', null, '15:00', '16:20']);
});

test('ending after the day does is a warning in a manual order', () => {
    const r = ps.layout([lock('a', '19:00'), flex('b')], opts());
    assert.deepEqual(r.warnings, [{ type: 'dayEnd', id: 'b', minutes: 30 }]);
});

test('auto order keeps Shibuya Sky at 17:00 and times both flexible stops around it', () => {
    const stops = [sky, flex('goto'), flex('meiji')];
    // 12 + 9 + 24 = 45 min of travel; both stops before it would take 56 or 61.
    const result = ps.autoOrder(stops, opts({ travel: tokyo }));
    assert.deepEqual(result, { order: ['meiji', 'sky', 'goto'], unfit: [] });
    const r = ps.layout(result.order.map((id) => stops.find((s) => s.id === id)), opts({ travel: tokyo }));
    assert.deepEqual(times(r), ['09:22', '17:00', '18:34']);
    assert.deepEqual(r.warnings, []);
    // With the day ending before there's time for one afterwards, both go first.
    assert.deepEqual(ps.autoOrder(stops, opts({ travel: tokyo, dayEnd: at('18:30') })).order, ['goto', 'meiji', 'sky']);
});

test('auto order beats always going to the nearest stop next', () => {
    // On a line: start 0, a +1, b -2, c +5. Nearest first: 1+3+7 = 11; b first: 2+3+4 = 9.
    const where = { start: 0, a: 10, b: -20, c: 50 };
    const travel = (f, t) => Math.abs(where[f] - where[t]);
    assert.deepEqual(ps.autoOrder([flex('a'), flex('b'), flex('c')], opts({ travel })).order, ['b', 'a', 'c']);
});

test('fitting more stops comes before less travel', () => {
    // Room for the long stop alone, or both short ones.
    const travel = () => 5;
    const r = ps.autoOrder([flex('long', 160), flex('x', 60), flex('y', 60)], opts({ travel, dayEnd: at('12:00') }));
    assert.deepEqual([...r.order].sort(), ['x', 'y']);
    assert.deepEqual(r.unfit, [{ id: 'long', reason: 'time' }]);
});

test('a stop nobody knows the way to is listed, not dropped or guessed', () => {
    const travel = table({ 'start>a': 10 });
    assert.deepEqual(ps.autoOrder([flex('a'), flex('b')], opts({ travel })), { order: ['a'], unfit: [{ id: 'b', reason: 'travel' }] });
});

test('days with no stops or one stop', () => {
    assert.deepEqual(ps.layout([], opts()), { rows: [], warnings: [] });
    assert.deepEqual(ps.autoOrder([], opts()), { order: [], unfit: [] });
    assert.deepEqual(ps.autoOrder([flex('a')], opts()).order, ['a']);
    assert.deepEqual(ps.autoOrder([sky], opts()).order, ['sky']);
});

test('a stop locked at a typed time goes before the first one that starts later', () => {
    const { rows } = ps.layout([flex('a'), flex('b'), lock('c', '17:00'), flex('d')], opts()); // 9:30, 11:00, 17:00, 18:30
    assert.equal(ps.placeFor(rows, 'a', at('19:00')), 4);
    assert.equal(ps.placeFor(rows, 'a', at('12:00')), 2);
    assert.equal(ps.placeFor(rows, 'd', at('10:00')), 1);
    assert.equal(ps.placeFor(rows, 'b', at('11:30')), 2, 'its own old time is not counted');
    // Times nobody knows yet are passed over.
    const blank = ps.layout([flex('a'), lock('b', '15:00')], opts({ travel: () => null })).rows;
    assert.equal(ps.placeFor(blank, 'x', at('14:00')), 1);
});

function randomDay(seed, flexCount, locks) {
    let s = seed;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
    const pos = { start: [0, 0] };
    const stops = [];
    for (let i = 0; i < flexCount; i++) { stops.push(flex(`f${i}`, 20 + Math.floor(rnd() * 70))); pos[`f${i}`] = [rnd() * 40, rnd() * 40]; }
    locks.forEach((t, i) => { stops.push(lock(`l${i}`, t, 45)); pos[`l${i}`] = [rnd() * 40, rnd() * 40]; });
    return { stops, travel: (a, b) => Math.round(Math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1])) };
}
const score = (order, stops, o) => {
    const byId = Object.fromEntries(stops.map((s) => [s.id, s]));
    let from = 'start';
    return order.reduce((sum, id) => { const t = o.travel(from, id); from = byId[id].id; return sum + t; }, 0);
};
const sound = (r, stops, o) => {
    const rows = ps.layout(r.order.map((id) => stops.find((s) => s.id === id)), o);
    assert.deepEqual(rows.warnings, []);
    assert.equal(r.order.length + r.unfit.length, stops.length);
};

test('matches trying every possible order, with gaps and stops that do not fit', () => {
    const permute = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => permute([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p])));
    for (let seed = 1; seed <= 25; seed++) {
        const { stops, travel } = randomDay(seed * 7919, 5, ['11:00', '14:00']);
        const o = opts({ travel, dayEnd: at('16:30') });
        const result = ps.autoOrder(stops, o);
        sound(result, stops, o);
        let best = { count: -1, travel: Infinity };
        for (let mask = 0; mask < 32; mask++) {
            const chosen = stops.filter((s, i) => s.locked || mask & (1 << i));
            for (const order of permute(chosen)) {
                if (order.findIndex((s) => s.id === 'l0') > order.findIndex((s) => s.id === 'l1')) continue;
                if (ps.layout(order, o).warnings.length) continue;
                const t = score(order.map((s) => s.id), stops, o);
                if (order.length > best.count || (order.length === best.count && t < best.travel)) best = { count: order.length, travel: t };
            }
        }
        assert.equal(result.order.length, best.count, `seed ${seed} count`);
        assert.equal(score(result.order, stops, o), best.travel, `seed ${seed} travel`);
    }
});

test('12 flexible stops compared in full, and 25 searched, both quickly', () => {
    for (const [count, limit] of [[12, 3000], [25, 5000]]) {
        const { stops, travel } = randomDay(count, count, ['12:00', '17:00']);
        const o = opts({ travel });
        const began = Date.now();
        const result = ps.autoOrder(stops, o);
        assert.ok(Date.now() - began < limit, `${count} stops took ${Date.now() - began} ms`);
        sound(result, stops, o);
    }
});

test('the search used for long days stays close to the exact answer', () => {
    for (let seed = 1; seed <= 8; seed++) {
        const { stops, travel } = randomDay(seed * 104729, 9, ['13:00']);
        const o = opts({ travel });
        const exact = ps.autoOrder(stops, o);
        const flexible = stops.filter((s) => !s.locked);
        const gaps = ps.gapsBetween(stops.filter((s) => s.locked), o);
        const seqs = ps.searchOrder(flexible, gaps, o);
        const placed = seqs.flat().length + 1;
        const cost = seqs.reduce((sum, seq, g) => sum + ps.gapCost(gaps[g], seq, o), 0);
        assert.equal(placed, exact.order.length, `seed ${seed}`);
        assert.ok(cost <= score(exact.order, stops, o) * 1.1, `seed ${seed}`);
    }
});

const before = (id, duration = 60) => ({ ...flex(id, duration), before: true });

test('a stop put before a locked one is counted back from it', () => {
    // 20 min travel and a 10 min buffer: done by 12:30, so it starts at 11:30.
    const r = ps.layout([before('a'), lock('b', '13:00')], opts());
    assert.deepEqual(times(r), ['11:30', '13:00']);
    assert.equal(r.rows[0].free, at('11:30') - at('09:30'));
    assert.equal(r.rows[1].free, 0);
    assert.deepEqual(r.warnings, []);
});

test('a stop put before a locked 9:00 starts ahead of the day', () => {
    const r = ps.layout([before('a', 30), lock('b', '09:00')], opts());
    assert.deepEqual(times(r), ['08:00', '09:00']);
    assert.equal(ps.toTime(r.rows[0].leaveBy), '07:30');
    assert.deepEqual(r.warnings, [{ type: 'dayStart', id: 'a', minutes: 60 }]);
});

test('several put before a locked one are counted back in a row', () => {
    const r = ps.layout([before('a', 30), before('b', 30), lock('c', '09:00')], opts());
    assert.deepEqual(times(r), ['07:00', '08:00', '09:00']);
});

test('stops not put there by hand still follow on from the day start', () => {
    const r = ps.layout([flex('a', 30), before('b', 30), lock('c', '13:00')], opts());
    assert.deepEqual(times(r), ['09:30', '12:00', '13:00']);
    assert.deepEqual(times(ps.layout([flex('a'), lock('b', '13:00')], opts())), ['09:30', '13:00']);
});

test('no room after a locked stop: it follows on, and the next is late', () => {
    const r = ps.layout([lock('a', '09:00'), before('b', 90), lock('c', '11:00')], opts());
    assert.equal(ps.toTime(r.rows[1].start), '10:30');
    assert.equal(r.warnings[0].type, 'late');
});

test('counting back needs the travel, and stops at midnight', () => {
    const partly = (from, to) => (to === 'b' ? null : 20);
    assert.deepEqual(times(ps.layout([before('a'), lock('b', '09:00')], opts({ travel: partly }))), ['09:30', '09:00']);
    assert.equal(ps.toTime(ps.layout([before('a', 180), lock('b', '02:00')], opts()).rows[0].start), '09:30');
});

test('toTime has nothing past midnight', () => {
    assert.equal(ps.toTime(1439), '23:59');
    assert.equal(ps.toTime(1440), null);
    assert.equal(ps.toMinutes('17:00:00'), 1020);
    assert.equal(ps.toMinutes(''), null);
});
