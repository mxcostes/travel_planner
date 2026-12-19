// The scheduling behind "Reorder and plan" (public/js/dayPlan.js): what time
// each stop starts for a given order, and the best order for the flexible
// stops. Plain functions with no page or network, so tests/planSchedule.test.js
// can run them in Node.
//
// All times are whole minutes after midnight. A stop is
//   { id, duration, locked, start }
// and only a locked stop's start counts: it never moves. The options are
//   { dayStart, dayEnd, buffer, hasStart, travel(fromId, toId) }
// where travel gives minutes, or null when nobody knows; a null is never
// filled in with a guess. START stands for the day's starting point.
(function (root) {
    var START = 'start';
    // Up to this many flexible stops every order is compared (2^n subsets);
    // above it, repeated local search finds a good order instead.
    var EXACT_MAX = 12;
    var RESTARTS = 40;

    function known(minutes) { return typeof minutes === 'number' && isFinite(minutes) && minutes >= 0; }
    function isLocked(stop) { return !!stop.locked && known(stop.start); }

    function leg(opts, from, to) {
        // With no starting point the first stop simply starts the day.
        if (from === START && !opts.hasStart) return 0;
        var minutes = opts.travel(from, to);
        return known(minutes) ? minutes : null;
    }
    function bufferAfter(opts, from) {
        return from === START && !opts.hasStart ? 0 : opts.buffer;
    }

    /**
     * Times for the stops in exactly the order given. Each row is
     *   { id, start, end, travel, free, leaveBy }
     * with start null when a travel time before it is unknown. Warnings:
     *   late    - the order reaches a locked stop `minutes` after its time
     *   close   - the same, straight after another locked stop
     *   tight   - on time, but `minutes` short of the buffer
     *   overlap - two locked stops run at the same time for `minutes`
     *   dayEnd  - a stop ends `minutes` after the day does
     *   dayStart - a stop counted back (see countBack) starts `minutes` before the day does
     */
    function layout(stops, opts) {
        var counted = countBack(stops, opts);
        var rows = [];
        var warnings = [];
        var overlapping = {};

        var lockedStops = stops.filter(isLocked);
        lockedStops.forEach(function (a, i) {
            lockedStops.slice(i + 1).forEach(function (b) {
                var shared = Math.min(a.start + a.duration, b.start + b.duration) - Math.max(a.start, b.start);
                if (shared > 0) {
                    warnings.push({ type: 'overlap', id: a.id, otherId: b.id, minutes: shared });
                    overlapping[a.id + '>' + b.id] = true;
                }
            });
        });

        var at = opts.dayStart; // when the stop before ends; null once unknown
        var prev = null;
        stops.forEach(function (stop) {
            var from = prev ? prev.id : START;
            var travel = leg(opts, from, stop.id);
            var buffer = bufferAfter(opts, from);
            var arrive = at === null || travel === null ? null : at + travel;
            var row = { id: stop.id, travel: travel, start: null, end: null, free: 0, leaveBy: null };

            if (isLocked(stop)) {
                row.start = stop.start;
                if (arrive !== null) {
                    var spare = stop.start - (arrive + buffer);
                    if (spare >= 0) {
                        row.free = spare;
                    } else if (!prev) {
                        // Nothing comes before it, so just set off earlier.
                        row.leaveBy = stop.start - travel - buffer;
                    } else if (arrive > stop.start) {
                        if (!overlapping[prev.id + '>' + stop.id]) {
                            warnings.push({
                                type: isLocked(prev) && prev.start <= stop.start ? 'close' : 'late',
                                id: stop.id, otherId: prev.id, minutes: arrive - stop.start
                            });
                        }
                    } else {
                        warnings.push({ type: 'tight', id: stop.id, otherId: prev.id, minutes: -spare });
                    }
                }
            } else if (arrive !== null) {
                row.start = stop.id in counted ? counted[stop.id] : arrive + buffer;
                row.free = Math.max(0, row.start - (arrive + buffer));
                if (row.start < arrive + buffer && !prev) row.leaveBy = row.start - travel - buffer;
                if (row.start < opts.dayStart) warnings.push({ type: 'dayStart', id: stop.id, minutes: opts.dayStart - row.start });
            }

            if (row.start !== null) {
                row.end = row.start + stop.duration;
                if (!isLocked(stop) && row.end > opts.dayEnd) {
                    warnings.push({ type: 'dayEnd', id: stop.id, minutes: row.end - opts.dayEnd });
                }
            }
            at = row.end;
            prev = stop;
            rows.push(row);
        });
        return { rows: rows, warnings: warnings };
    }

    /**
     * Start times worked out backwards from the locked stop that follows, by
     * id: the latest that still leave the visit, the travel and the buffer.
     * For stops marked `before`, right up to a locked one: they were put there
     * to come before it. When the day's first locked stop can't be reached on
     * time that way, all that comes before it starts earlier than the day
     * does. The rest follow on from the stop before them.
     */
    function countBack(stops, opts) {
        var starts = {};
        var prev = null; // the locked stop before this run
        var run = [];
        stops.forEach(function (stop) {
            if (!isLocked(stop)) {
                run.push(stop);
                return;
            }
            if (run.length && run[run.length - 1].before) settle(prev, run, stop);
            prev = stop;
            run = [];
        });
        return starts;

        function settle(prev, run, next) {
            var from = prev ? prev.id : START;
            var first = leg(opts, from, run[0].id);
            if (first === null) return;
            var earliest = (prev ? prev.start + prev.duration : opts.dayStart) + first + bufferAfter(opts, from);
            var latest = [];
            for (var i = run.length - 1, at = next.start, to = next.id; i >= 0; i--) {
                var travel = leg(opts, run[i].id, to);
                if (travel === null) return;
                at -= bufferAfter(opts, run[i].id) + travel + run[i].duration;
                to = run[i].id;
                latest[i] = at;
            }
            if (latest[0] < earliest) {
                // Nothing to give after a locked stop, nor before midnight.
                if (prev || latest[0] - first - bufferAfter(opts, from) < 0) return;
                run.forEach(function (stop, i) { starts[stop.id] = latest[i]; });
                return;
            }
            for (var j = run.length - 1; j >= 0 && run[j].before; j--) starts[run[j].id] = latest[j];
        }
    }

    /**
     * Where a stop locked at `start` goes among the rows of a layout: before
     * the first other one that starts later. Counted in the rows as they are,
     * the stop's own included.
     */
    function placeFor(rows, id, start) {
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].id !== id && rows[i].start !== null && rows[i].start > start) return i;
        }
        return rows.length;
    }

    // The stretches of day between locked stops: from one place, free at a
    // time, until the next locked stop (or nothing, at the end of the day).
    function gapsBetween(locked, opts) {
        var gaps = [];
        var from = START;
        var at = opts.dayStart;
        locked.forEach(function (stop) {
            gaps.push({ from: from, at: at, to: stop.id, due: stop.start });
            // A locked stop inside a longer one doesn't end the longer one.
            at = from === START ? stop.start + stop.duration : Math.max(at, stop.start + stop.duration);
            from = stop.id;
        });
        gaps.push({ from: from, at: at, to: null, due: Infinity });
        return gaps;
    }

    // Total travel of a gap filled with this sequence, or Infinity when it
    // doesn't fit or a travel time is unknown.
    function gapCost(gap, sequence, opts) {
        if (!sequence.length) {
            return gap.to === null ? 0 : (leg(opts, gap.from, gap.to) || 0);
        }
        var at = gap.at;
        var cost = 0;
        var from = gap.from;
        for (var i = 0; i < sequence.length; i++) {
            var travel = leg(opts, from, sequence[i].id);
            if (travel === null) return Infinity;
            cost += travel;
            at += travel + bufferAfter(opts, from) + sequence[i].duration;
            if (at > opts.dayEnd) return Infinity;
            from = sequence[i].id;
        }
        if (gap.to !== null) {
            var last = leg(opts, from, gap.to);
            if (last === null || at + last + opts.buffer > gap.due) return Infinity;
            cost += last;
        }
        return cost;
    }

    function bitCount(n) {
        var count = 0;
        while (n) { n &= n - 1; count++; }
        return count;
    }

    // Every order compared, by subset: within a gap the least travel is also
    // the earliest finish, so keeping the cheapest way to visit a subset and
    // end at each stop loses nothing. Then subsets are shared among the gaps.
    function exact(flexible, gaps, opts) {
        var n = flexible.length;
        var size = 1 << n;
        var work = new Array(size).fill(0); // durations and buffers of each subset
        for (var s = 1; s < size; s++) {
            var low = 31 - Math.clz32(s & -s);
            work[s] = work[s & (s - 1)] + flexible[low].duration + opts.buffer;
        }
        var between = flexible.map(function (a) {
            return flexible.map(function (b) { return a === b ? null : leg(opts, a.id, b.id); });
        });

        var best = new Float64Array(size).fill(Infinity); // subset used so far -> travel
        best[0] = 0;
        var history = [];

        gaps.forEach(function (gap) {
            var cost = new Float64Array(size * n).fill(Infinity);
            var parent = new Int8Array(size * n).fill(-1);
            var total = new Float64Array(size).fill(Infinity);
            var lastOf = new Int8Array(size).fill(-1);
            var usable = [0];
            total[0] = gapCost(gap, [], opts);
            var free = opts.buffer - bufferAfter(opts, gap.from); // no buffer before the day's first stop
            var fits = function (subset, travel) { return gap.at + travel + work[subset] - free <= opts.dayEnd; };

            for (var i = 0; i < n; i++) {
                var first = leg(opts, gap.from, flexible[i].id);
                if (first !== null && fits(1 << i, first)) cost[(1 << i) * n + i] = first;
            }
            for (var subset = 1; subset < size; subset++) {
                for (var last = 0; last < n; last++) {
                    var here = cost[subset * n + last];
                    if (here === Infinity) continue;
                    var out = gap.to === null ? 0 : leg(opts, flexible[last].id, gap.to);
                    var inTime = gap.to === null ||
                        (out !== null && gap.at + here + work[subset] - free + out + opts.buffer <= gap.due);
                    if (inTime && here + out < total[subset]) {
                        total[subset] = here + out;
                        lastOf[subset] = last;
                    }
                    for (var next = 0; next < n; next++) {
                        if (subset & (1 << next) || between[last][next] === null) continue;
                        var bigger = subset | (1 << next);
                        var travel = here + between[last][next];
                        if (travel < cost[bigger * n + next] && fits(bigger, travel)) {
                            cost[bigger * n + next] = travel;
                            parent[bigger * n + next] = last;
                        }
                    }
                }
                if (total[subset] < Infinity) usable.push(subset);
            }

            var after = new Float64Array(size).fill(Infinity);
            var chosen = new Int32Array(size);
            for (var used = 0; used < size; used++) {
                if (best[used] === Infinity) continue;
                for (var u = 0; u < usable.length; u++) {
                    var add = usable[u];
                    if (used & add) continue;
                    var sum = best[used] + total[add];
                    if (sum < after[used | add]) {
                        after[used | add] = sum;
                        chosen[used | add] = add;
                    }
                }
            }
            best = after;
            history.push({ chosen: chosen, parent: parent, lastOf: lastOf });
        });

        var pick = 0;
        for (var c = 1; c < size; c++) {
            if (best[c] === Infinity) continue;
            var more = bitCount(c) - bitCount(pick);
            if (more > 0 || (more === 0 && best[c] < best[pick])) pick = c;
        }

        var sequences = [];
        for (var g = gaps.length - 1; g >= 0; g--) {
            var taken = history[g].chosen[pick];
            var sequence = [];
            var left = taken;
            var tail = history[g].lastOf[taken];
            while (left) {
                sequence.unshift(flexible[tail]);
                var before = history[g].parent[left * n + tail];
                left &= ~(1 << tail);
                tail = before;
            }
            sequences.unshift(sequence);
            pick &= ~taken;
        }
        return sequences;
    }

    // Small repeatable random numbers, so the same day gives the same order.
    function randomFrom(seed) {
        return function () {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }

    function search(flexible, gaps, opts) {
        var random = randomFrom(7);
        var best = null;
        // Travel times are asked for over and over; keep them at hand.
        var saved = {};
        var quick = Object.assign({}, opts, {
            travel: function (from, to) {
                var key = from + '>' + to;
                if (!(key in saved)) saved[key] = opts.travel(from, to);
                return saved[key];
            }
        });

        function insertCheapest(state, stop) {
            var top = { delta: Infinity };
            gaps.forEach(function (gap, g) {
                for (var i = 0; i <= state.seqs[g].length; i++) {
                    var trial = state.seqs[g].slice();
                    trial.splice(i, 0, stop);
                    var cost = gapCost(gap, trial, quick);
                    if (cost - state.costs[g] < top.delta) top = { delta: cost - state.costs[g], g: g, seq: trial, cost: cost };
                }
            });
            if (top.delta === Infinity) return false;
            state.seqs[top.g] = top.seq;
            state.costs[top.g] = top.cost;
            return true;
        }
        function copy(state) { return { seqs: state.seqs.slice(), costs: state.costs.slice(), out: state.out.slice() }; }
        function travelOf(state) { return state.costs.reduce(function (a, b) { return a + b; }, 0); }
        function better(a, b) {
            return a.out.length < b.out.length || (a.out.length === b.out.length && travelOf(a) < travelOf(b) - 1e-9);
        }
        function without(state, g, i) {
            var next = copy(state);
            next.seqs[g] = state.seqs[g].filter(function (_, k) { return k !== i; });
            next.costs[g] = gapCost(gaps[g], next.seqs[g], quick);
            return next.costs[g] === Infinity ? null : next;
        }
        function fillIn(state) {
            state.out = state.out.filter(function (stop) { return !insertCheapest(state, stop); });
            return state;
        }
        function improve(state) {
            for (var changed = true; changed;) {
                changed = false;
                fillIn(state);
                for (var g = 0; g < gaps.length; g++) {
                    // Reverse a run within the gap.
                    for (var a = 0; a < state.seqs[g].length - 1; a++) {
                        for (var b = a + 1; b < state.seqs[g].length; b++) {
                            var seq = state.seqs[g];
                            var turned = seq.slice(0, a).concat(seq.slice(a, b + 1).reverse(), seq.slice(b + 1));
                            var cost = gapCost(gaps[g], turned, quick);
                            if (cost < state.costs[g] - 1e-9) {
                                state.seqs[g] = turned;
                                state.costs[g] = cost;
                                changed = true;
                            }
                        }
                    }
                    // Take one out, try those left out in its place, put it back where it's cheapest.
                    for (var i = 0; i < state.seqs[g].length; i++) {
                        var stop = state.seqs[g][i];
                        var rest = without(state, g, i);
                        if (!rest) continue;
                        var moved = copy(rest);
                        moved.out.push(stop);
                        fillIn(moved);
                        if (better(moved, state)) { state = moved; changed = true; break; }
                    }
                }
            }
            return state;
        }

        for (var run = 0; run < RESTARTS; run++) {
            var order = flexible.slice();
            if (run === 0) order.sort(function (a, b) { return a.duration - b.duration; });
            else for (var i = order.length - 1; i > 0; i--) {
                var j = Math.floor(random() * (i + 1));
                var held = order[i]; order[i] = order[j]; order[j] = held;
            }
            var state = {
                seqs: gaps.map(function () { return []; }),
                costs: gaps.map(function (gap) { return gapCost(gap, [], quick); }),
                out: order
            };
            state = improve(state);
            if (!best || better(state, best)) best = state;
        }
        return best.seqs;
    }

    /**
     * Locked stops stay put; flexible ones go in the gaps: as many as fit,
     * then the least travel. Returns { order: [id], unfit: [{ id, reason }] }
     * where reason is 'travel' (no known way to it) or 'time'.
     */
    function autoOrder(stops, opts) {
        var locked = stops.filter(isLocked).sort(function (a, b) { return a.start - b.start; });
        var flexible = stops.filter(function (s) { return !isLocked(s); });
        var gaps = gapsBetween(locked, opts);
        var sequences = flexible.length <= EXACT_MAX ? exact(flexible, gaps, opts) : search(flexible, gaps, opts);

        var order = [];
        var placed = {};
        sequences.forEach(function (sequence, g) {
            sequence.forEach(function (stop) { order.push(stop.id); placed[stop.id] = true; });
            if (locked[g]) order.push(locked[g].id);
        });
        var unfit = flexible.filter(function (s) { return !placed[s.id]; }).map(function (stop) {
            var reachable = gaps.some(function (gap) {
                return leg(opts, gap.from, stop.id) !== null && (gap.to === null || leg(opts, stop.id, gap.to) !== null);
            });
            return { id: stop.id, reason: reachable ? 'time' : 'travel' };
        });
        return { order: order, unfit: unfit };
    }

    /** 'HH:MM' -> minutes, or null. */
    function toMinutes(text) {
        var m = /^(\d{1,2}):(\d{2})/.exec(String(text || ''));
        return m && m[1] < 24 && m[2] < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
    }
    /** Minutes -> 'HH:MM', or null outside the day (nothing after midnight). */
    function toTime(minutes) {
        if (!known(minutes) || minutes >= 1440) return null;
        return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(Math.round(minutes % 60)).padStart(2, '0');
    }

    var api = {
        START: START, EXACT_MAX: EXACT_MAX, layout: layout, placeFor: placeFor, autoOrder: autoOrder,
        toMinutes: toMinutes, toTime: toTime, searchOrder: search, gapsBetween: gapsBetween, gapCost: gapCost
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.PlanSchedule = api;
})(this);
