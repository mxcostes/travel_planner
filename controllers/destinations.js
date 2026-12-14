// Works out where a trip actually goes, so affiliate links and Viator cards
// search the right place instead of the trip's start/end locations (a round
// trip's end_location is home; a multi-city trip has more than one place).
//
// Evidence, strongest first:
//   1. trip_stops the user entered (place + arrive/leave dates)
//   2. Lodging bookings (where they sleep, by night)
//   3. Transportation bookings (where they arrive)
//   4. Itinerary activity locations (where they spend the day)
// The trip's end_location is only a last resort, and never when it is the
// same place as start_location (home).

const { cityOf, searchLabel, samePlace, toDay } = require('./tripGaps');

const keyOf = (place) => (cityOf(place) || String(place)).trim().toLowerCase();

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
    const isHome = (place) => Boolean(home && place && samePlace(place, home));
    const tripEnd = toDay(trip && trip.end_date);

    // Stops in visiting order: dated ones by arrival, undated ones after, in
    // the order they were added. A stop with no leave date lasts until the
    // next stop (or the end of the trip).
    const orderedStops = stops
        .filter(s => s && s.place && String(s.place).trim())
        .map(s => ({ place: String(s.place).trim(), start: toDay(s.arrive_date), end: toDay(s.leave_date), id: s.stop_id || 0 }))
        .sort((a, b) => (a.start === null) - (b.start === null) || (a.start ?? 0) - (b.start ?? 0) || a.id - b.id);
    const stopSegments = orderedStops
        .filter(s => s.start !== null)
        .map((s, i, dated) => {
            let end = s.end;
            if (end === null || end <= s.start) {
                const next = dated[i + 1];
                end = next && next.start > s.start ? next.start : (tripEnd !== null && tripEnd > s.start ? tripEnd : s.start + 1);
            }
            return { place: s.place, start: s.start, end };
        });

    const lodgingSegments = bookings
        .filter(b => isType(b, 'lodging') && b.location)
        .map(b => {
            const start = toDay(b.start_date);
            let end = toDay(b.end_date);
            if (end === null || end <= start) end = start + 1;
            return { place: b.location, start, end };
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
        .filter(a => a.day !== null && a.place && !isHome(a.place))
        .sort((a, b) => a.day - b.day);

    // Itinerary locations are often street addresses, so compare by town.
    const activityDays = itinerary
        .filter(a => a.location && String(a.location).trim())
        .map(a => ({ place: String(a.location).trim(), day: toDay(a.activity_date) }))
        .filter(a => a.day !== null && !isHome(a.place));

    return {
        home,
        isHome,
        orderedStops: orderedStops.filter(s => !isHome(s.place)),
        stopSegments: stopSegments.filter(s => !isHome(s.place)),
        lodgingSegments: lodgingSegments.filter(s => !isHome(s.place)),
        arrivals,
        activityDays,
        fallback: trip && trip.end_location && !isHome(trip.end_location) ? trip.end_location : null
    };
}

// The place with the most entries (or nights), earliest first on a tie.
function mostCommon(items, weight = () => 1) {
    const tally = new Map();
    items.forEach((item, order) => {
        const key = keyOf(item.place);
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
const label = (place) => (place ? searchLabel(place) || null : null);

// The trip's main destination: where it spends the most nights.
function mainDestination(plan) {
    if (plan.stopSegments.length) return label(mostCommon(plan.stopSegments, nights));
    if (plan.orderedStops.length) return label(plan.orderedStops[0].place);
    if (plan.lodgingSegments.length) return label(mostCommon(plan.lodgingSegments, nights));
    if (plan.arrivals.length) return label(plan.arrivals[0].place);
    if (plan.activityDays.length) return label(mostCommon(plan.activityDays));
    return label(plan.fallback);
}

// Where the traveller is on one day ('YYYY-MM-DD'): where they sleep that
// night, else where they arrive that day, else where that day's activities
// are, else the stay they just left (or the next one), else the main
// destination.
function destinationForDay(plan, ymd) {
    const day = toDay(ymd);
    if (day === null) return mainDestination(plan);

    const covering = (segments) => segments.find(s => s.start <= day && day < s.end);
    const tonight = covering(plan.stopSegments) || covering(plan.lodgingSegments);
    if (tonight) return label(tonight.place);

    const arriving = plan.arrivals.find(a => a.day === day);
    if (arriving) return label(arriving.place);

    const today = plan.activityDays.filter(a => a.day === day);
    if (today.length) return label(mostCommon(today));

    const segments = plan.stopSegments.length ? plan.stopSegments : plan.lodgingSegments;
    const before = segments.filter(s => s.end <= day).sort((a, b) => b.end - a.end)[0];
    if (before) return label(before.place);
    const after = segments.filter(s => s.start > day).sort((a, b) => a.start - b.start)[0];
    if (after) return label(after.place);

    return mainDestination(plan);
}

// Every distinct place the trip visits, in the order it gets there, by town.
// Home is never included.
function tripDestinations(plan) {
    const candidates = [
        ...plan.orderedStops.map((s, i) => ({ place: s.place, day: s.start ?? Infinity, rank: 0, i })),
        ...plan.lodgingSegments.map((s, i) => ({ place: s.place, day: s.start, rank: 1, i })),
        ...plan.arrivals.map((a, i) => ({ place: a.place, day: a.day, rank: 2, i })),
        ...plan.activityDays.map((a, i) => ({ place: a.place, day: a.day, rank: 3, i }))
    ].sort((a, b) => a.day - b.day || a.rank - b.rank || a.i - b.i);

    const seen = new Set();
    const places = [];
    for (const { place } of candidates) {
        const name = label(place);
        const key = keyOf(place);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        places.push(name);
    }
    if (!places.length) {
        const main = mainDestination(plan);
        if (main) places.push(main);
    }
    return places;
}

// Loads what buildTripPlan needs for one trip. A database that predates
// trip_stops (see config/ensureSchema.js) is treated as having no stops.
async function loadTripPlan(db, trip) {
    let stops = [];
    try {
        [stops] = await db.query(
            'SELECT stop_id, place, arrive_date, leave_date FROM trip_stops WHERE trip_id = ? ORDER BY arrive_date IS NULL, arrive_date, stop_id',
            [trip.trip_id]
        );
    } catch (err) {
        if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
    }
    const [bookings] = await db.query(
        'SELECT accommodation_type, start_date, end_date, location, end_location FROM bookings WHERE trip_id = ?',
        [trip.trip_id]
    );
    const [itinerary] = await db.query(
        "SELECT activity_date, location FROM itinerary WHERE trip_id = ? AND location IS NOT NULL AND location != ''",
        [trip.trip_id]
    );
    return buildTripPlan(trip, { stops, bookings, itinerary });
}

module.exports = { buildTripPlan, loadTripPlan, mainDestination, destinationForDay, tripDestinations };
