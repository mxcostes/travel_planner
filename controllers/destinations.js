// Works out where a trip actually goes, so affiliate links and Viator cards
// search the right place instead of the trip's start/end locations (a round
// trip's end_location is home; a multi-city trip has more than one place).
//
// Evidence, strongest first:
//   1. trip_stops the user entered (place + arrive/leave dates)
//   2. Lodging bookings (where they sleep, by night)
//   3. Transportation bookings (where they arrive)
//   4. Itinerary activity locations (where they spend the day)
// 1 and 2 always count. 3 and 4 skip the start location's town (likely
// home). The trip's end_location is only a last resort, and never when it is
// the same place as start_location.

const { samePlace, toDay, dayToYmd } = require('./tripGaps');
const { townKey, townLabel, distinctTowns } = require('./placeNames');
const { isAirport } = require('./airports');
const schedule = require('./tripSchedule');
const { lodgingPlace } = require('./lodgingSegments');

// A place worth using: not blank, and not the "undefined"/"null" a broken
// autocomplete widget can leave behind.
const isRealPlace = (place) => Boolean(place) && !/^\s*(undefined|null)?\s*$/i.test(String(place));

function isType(row, type) {
    return String(row.accommodation_type || '').trim().toLowerCase() === type;
}

/**
 * Pure: builds everything the lookups below need from rows already loaded.
 * @param trip       row from `trips`
 * @param stops      rows from `trip_stops` (place, arrive_date, leave_date, stop_id)
 * @param bookings   rows from `bookings`
 * @param itinerary  rows from `itinerary` (activity_date, location)
 */
function buildTripPlan(trip, { stops = [], bookings = [], itinerary = [] } = {}) {
    const home = (trip && trip.start_location) || null;
    const isHome = (place) => Boolean(home && place && (samePlace(place, home) || townKey(place) === townKey(home)));
    const tripEnd = toDay(trip && trip.end_date);

    // Stops in visiting order: dated ones by arrival, undated ones after, in
    // the order they were added.
    //
    // A stop with no leave date is part of the trip's base route: it lasts
    // until the next open-ended stop arrives (or the trip ends). A stop with
    // both dates is a fixed stay laid over that route - a side trip, or a
    // one-day change made from the itinerary - and wins for its own nights
    // (see stopOnNight).
    const orderedStops = stops
        .filter(s => s && isRealPlace(s.place))
        .map(s => ({ place: String(s.place).trim(), start: toDay(s.arrive_date), end: toDay(s.leave_date), id: s.stop_id || 0 }))
        .sort((a, b) => (a.start === null) - (b.start === null) || (a.start ?? 0) - (b.start ?? 0) || a.id - b.id);
    const stopSegments = orderedStops
        .filter(s => s.start !== null)
        .map((s, i, dated) => {
            if (s.end !== null && s.end > s.start) {
                return { place: s.place, start: s.start, end: s.end, id: s.id, openEnded: false };
            }
            const next = dated.slice(i + 1).find(n => n.start > s.start && (n.end === null || n.end <= n.start));
            const end = next ? next.start : (tripEnd !== null && tripEnd > s.start ? tripEnd : s.start + 1);
            return { place: s.place, start: s.start, end, id: s.id, openEnded: true };
        });

    const lodgingSegments = bookings
        .filter(b => isType(b, 'lodging') && isRealPlace(lodgingPlace(b)))
        .map(b => {
            const start = toDay(b.start_date);
            let end = toDay(b.end_date);
            if (end === null || end <= start) end = start + 1;
            return { place: lodgingPlace(b), start, end };
        })
        .filter(s => s.start !== null)
        .sort((a, b) => a.start - b.start);

    // When the traveller arrives somewhere. A one-night range is an overnight
    // journey arriving the next morning; any other range is a round trip (or
    // two legs), which arrives on its first day.
    const arrivals = bookings
        .filter(b => isType(b, 'transportation'))
        .map(b => {
            const start = toDay(b.start_date);
            const end = toDay(b.end_date);
            const day = end !== null && end === start + 1 ? end : start;
            return { place: b.end_location || b.location || null, day };
        })
        .filter(a => a.day !== null && isRealPlace(a.place) && !isHome(a.place))
        .sort((a, b) => a.day - b.day);

    // Itinerary locations are often street addresses, so compare by town.
    const activityDays = itinerary
        .filter(a => isRealPlace(a.location))
        .map(a => ({ place: String(a.location).trim(), day: toDay(a.activity_date) }))
        .filter(a => a.day !== null && !isHome(a.place));

    return {
        home,
        isHome,
        // Stops and lodging are where the traveller says they are, so they
        // count even in the start location's town: many trips use "Start
        // Location" for the first place visited, not home. Only the guesses
        // (arrivals, activity towns, the end-location fallback) skip home.
        tripStart: toDay(trip && trip.start_date),
        tripEnd,
        orderedStops,
        stopSegments,
        lodgingSegments,
        arrivals,
        activityDays,
        fallback: trip && trip.end_location && !isHome(trip.end_location) ? trip.end_location : null
    };
}

// The place with the most entries (or nights), earliest first on a tie.
function mostCommon(items, weight = () => 1) {
    const tally = new Map();
    items.forEach((item, order) => {
        const key = townKey(item.place);
        const entry = tally.get(key) || { place: item.place, score: 0, order };
        entry.score += weight(item);
        tally.set(key, entry);
    });
    let best = null;
    for (const entry of tally.values()) {
        if (!best || entry.score > best.score || (entry.score === best.score && entry.order < best.order)) best = entry;
    }
    return best ? best.place : null;
}

const nights = (s) => s.end - s.start;
const label = (place) => (place ? townLabel(place) : null);

// The stop for one night (a day number): of the stops covering it, the one
// that arrived most recently, then the shorter one, then the newer one - so
// a stay laid over the route, or a one-night change, beats the stop around it.
function stopOnNight(plan, day) {
    let best = null;
    for (const s of plan.stopSegments) {
        if (!(s.start <= day && day < s.end)) continue;
        if (!best || s.start > best.start ||
            (s.start === best.start && (nights(s) < nights(best) || (nights(s) === nights(best) && s.id > best.id)))) {
            best = s;
        }
    }
    return best;
}

// The trip's main destination: where it spends the most nights.
function mainDestination(plan) {
    if (plan.stopSegments.length) return label(mostCommon(plan.stopSegments, nights));
    if (plan.orderedStops.length) return label(plan.orderedStops[0].place);
    if (plan.lodgingSegments.length) return label(mostCommon(plan.lodgingSegments, nights));
    if (plan.arrivals.length) return label(plan.arrivals[0].place);
    if (plan.activityDays.length) return label(mostCommon(plan.activityDays));
    return label(plan.fallback);
}

// Where the traveller is on one day ('YYYY-MM-DD'), and how we know:
//   stop        a stop covers that night
//   lodging     a lodging booking covers that night
//   arrival     a transport booking arrives there that day
//   activities  that day's itinerary activities are there
//   nearby      the stay they just left (or the next one)
//   trip        the trip's main destination
// { place: null, source: null } when nothing is known.
function destinationDetailForDay(plan, ymd) {
    const found = (place, source) => (place ? { place: label(place), source } : null);
    const day = toDay(ymd);
    if (day === null) return found(mainDestination(plan), 'trip') || { place: null, source: null };

    const stop = stopOnNight(plan, day);
    if (stop && label(stop.place)) {
        return {
            ...found(stop.place, 'stop'),
            // The stop itself, so the itinerary can offer to remove it.
            stop: { id: stop.id, arrive: dayToYmd(stop.start), leave: stop.openEnded ? null : dayToYmd(stop.end) }
        };
    }

    const lodging = plan.lodgingSegments.find(s => s.start <= day && day < s.end);
    if (lodging) return found(lodging.place, 'lodging');

    const arriving = plan.arrivals.find(a => a.day === day);
    if (arriving) return found(arriving.place, 'arrival');

    const today = plan.activityDays.filter(a => a.day === day);
    if (today.length) return found(mostCommon(today), 'activities');

    // Stops listed first, so they win a tie with a booking ending the same day.
    const segments = [...plan.stopSegments, ...plan.lodgingSegments];
    const before = segments.filter(s => s.end <= day).sort((a, b) => b.end - a.end)[0];
    if (before) return found(before.place, 'nearby');
    const after = segments.filter(s => s.start > day).sort((a, b) => a.start - b.start)[0];
    if (after) return found(after.place, 'nearby');

    return found(mainDestination(plan), 'trip') || { place: null, source: null };
}

function destinationForDay(plan, ymd) {
    return destinationDetailForDay(plan, ymd).place;
}

// The stop's place for one night ('YYYY-MM-DD'), or null.
function stopPlaceOnDay(plan, ymd) {
    const day = toDay(ymd);
    const stop = day === null ? null : stopOnNight(plan, day);
    return stop ? stop.place : null;
}

// An airport the traveller only passes through: they sleep somewhere else that
// night, or it's the last day and they're on their way home. Not when
// something else puts them in that town.
function onlyPassingThrough(plan, { place, day }, towns) {
    if (!isAirport(place) || towns.has(townKey(place))) return false;
    if (plan.tripEnd !== null && day >= plan.tripEnd) return true;
    return Boolean(stopOnNight(plan, day)) || plan.lodgingSegments.some(s => s.start <= day && day < s.end);
}

// Every distinct place the trip visits, in the order it gets there: one per
// town, however each stop, booking or activity writes it (placeNames.js).
// Home is never included.
function tripDestinations(plan) {
    const candidates = [
        ...plan.orderedStops.map((s, i) => ({ place: s.place, day: s.start ?? Infinity, rank: 0, i })),
        ...plan.lodgingSegments.map((s, i) => ({ place: s.place, day: s.start, rank: 1, i })),
        ...plan.arrivals.map((a, i) => ({ place: a.place, day: a.day, rank: 2, i })),
        ...plan.activityDays.map((a, i) => ({ place: a.place, day: a.day, rank: 3, i }))
    ].sort((a, b) => a.day - b.day || a.rank - b.rank || a.i - b.i);

    const towns = new Set(candidates.filter(c => !isAirport(c.place)).map(c => townKey(c.place)));
    const visited = candidates.filter(c => c.rank <= 1 || !onlyPassingThrough(plan, c, towns));
    const places = distinctTowns(visited.map(({ place, rank }) => ({ place, known: rank <= 1 })));
    if (!places.length) {
        const main = mainDestination(plan);
        if (main) places.push(main);
    }
    return places;
}

// When the trip is in one of its tripDestinations: [{ from, to }] as
// 'YYYY-MM-DD', a run of days each, or [] when the dates don't say. Only days
// something places there count, not ones guessed from the days around them.
function daysInPlace(plan, place) {
    if (plan.tripStart === null || plan.tripEnd === null) return [];
    const key = townKey(place);
    const based = (day) => {
        const detail = destinationDetailForDay(plan, dayToYmd(day));
        return ['stop', 'lodging', 'arrival', 'activities'].includes(detail.source) && townKey(detail.place) === key;
    };
    // A day trip: they sleep elsewhere, but something is planned there.
    const visiting = (day) => plan.activityDays.some(a => a.day === day && townKey(a.place) === key);
    const runsOf = (counts) => {
        const runs = [];
        for (let day = plan.tripStart; day <= plan.tripEnd; day++) {
            if (!counts(day)) continue;
            const last = runs[runs.length - 1];
            if (last && last.to === day - 1) last.to = day;
            else runs.push({ from: day, to: day });
        }
        return runs;
    };
    const stays = runsOf(based);
    const runs = stays.length ? stays : runsOf(visiting);
    return runs.map((run) => ({ from: dayToYmd(run.from), to: dayToYmd(run.to) }));
}

// One-click stop suggestions for the edit page's stops list: the trip's start
// location on day 1 and its end location on the last day, for people who use
// those fields as the first and last places they visit. Only suggestions -
// nothing is assumed until the user adds one - and none for a round trip,
// whose start and end are most likely home.
//
// A suggestion is skipped when a stop is already in that town (or its region,
// "Okinawa" for "Naha, Okinawa, Japan"), or a stop
// already covers (or arrives on) that day. Both are open-ended stops: the
// start one lasts until the next stop, the end one to the end of the trip. An unscheduled trip works in day numbers, and has a last day only
// when it has a length.
// -> [{ kind: 'start'|'end', place, label, arrive_date | arrive_day }]
function stopSuggestions(trip, stops = []) {
    if (!trip) return [];
    const start = isRealPlace(trip.start_location) ? String(trip.start_location).trim() : null;
    const end = isRealPlace(trip.end_location) ? String(trip.end_location).trim() : null;
    if (start && end && samePlace(start, end)) return [];

    const unscheduled = schedule.isUnscheduled(trip);
    const firstDay = unscheduled ? 1 : toDay(trip.start_date);
    const lastDay = unscheduled ? (trip.trip_length || null) : toDay(trip.end_date);
    const plan = unscheduled
        ? buildTripPlan(schedule.virtualTrip(trip), { stops: stops.map(schedule.virtualStop) })
        : buildTripPlan(trip, { stops });

    const alreadyStop = (place) => plan.orderedStops.some(s => townKey(s.place) === townKey(place) || samePlace(s.place, place));
    const dayTaken = (day) => Boolean(stopOnNight(plan, day)) || plan.stopSegments.some(s => s.start === day);
    const suggestion = (kind, place, day) => ({
        kind,
        place,
        label: label(place) || place,
        ...(unscheduled ? { arrive_day: day } : { arrive_date: dayToYmd(day) })
    });

    const out = [];
    if (start && firstDay !== null && !alreadyStop(start) && !dayTaken(firstDay)) {
        out.push(suggestion('start', start, firstDay));
    }
    // A one-day trip has no separate last day to suggest.
    if (end && lastDay !== null && lastDay > firstDay &&
        !alreadyStop(end) && !dayTaken(lastDay)) {
        out.push(suggestion('end', end, lastDay));
    }
    return out;
}

// Loads what buildTripPlan needs for one trip. A database that predates
// trip_stops (see config/ensureSchema.js) is treated as having no stops.
// An unscheduled trip is planned on stand-in dates (Day N is
// schedule.virtualDate(N)), so ask it about a day with virtualDate(N) too.
// Its bookings are left out: they have real dates, which no day matches.
async function loadTripPlan(db, trip) {
    const unscheduled = schedule.isUnscheduled(trip);
    let stops = [];
    try {
        [stops] = await db.query(
            // Dates as 'YYYY-MM-DD' text, so no time zone can shift them.
            `SELECT stop_id, place, DATE_FORMAT(arrive_date, '%Y-%m-%d') AS arrive_date,
                    DATE_FORMAT(leave_date, '%Y-%m-%d') AS leave_date, arrive_day, leave_day
             FROM trip_stops WHERE trip_id = ? ORDER BY arrive_date IS NULL, arrive_date, stop_id`,
            [trip.trip_id]
        );
    } catch (err) {
        if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
    }
    const [bookings] = unscheduled ? [[]] : await db.query(
        `SELECT accommodation_type, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, location, start_location, end_location
         FROM bookings WHERE trip_id = ?`,
        [trip.trip_id]
    );
    const [itinerary] = await db.query(
        `SELECT DATE_FORMAT(activity_date, '%Y-%m-%d') AS activity_date, day_number, location
         FROM itinerary WHERE trip_id = ? AND location IS NOT NULL AND location != ''`,
        [trip.trip_id]
    );
    if (unscheduled) {
        return buildTripPlan(schedule.virtualTrip(trip), {
            stops: stops.map(schedule.virtualStop),
            bookings: [],
            itinerary: itinerary.map(a => ({ ...a, activity_date: schedule.virtualDate(a.day_number) }))
        });
    }
    return buildTripPlan(trip, { stops, bookings, itinerary });
}

module.exports = { buildTripPlan, loadTripPlan, mainDestination, destinationForDay, destinationDetailForDay, stopPlaceOnDay, tripDestinations, daysInPlace, stopSuggestions };
