// Finds holes in a trip's plans: nights with no lodging booked, and moves
// between places (home -> first stay, stay -> stay, last stay -> home) with no
// transportation booked. Bookings are the source of truth; itinerary "Travel"
// entries also count as evidence that a journey is covered, since booking
// extraction offers each flight/train leg as one.

const DAY_MS = 24 * 60 * 60 * 1000;

// DATE columns come back from mysql2 as local-midnight Date objects; strings
// may be 'YYYY-MM-DD' or a longer ISO timestamp. Either way, reduce to a day
// number so date arithmetic never trips over time zones.
function toDay(value) {
    if (!value) return null;
    let y, m, d;
    if (value instanceof Date) {
        if (isNaN(value)) return null;
        y = value.getFullYear(); m = value.getMonth() + 1; d = value.getDate();
    } else {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
        if (!match) return null;
        [, y, m, d] = match.map(Number);
    }
    return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dayToYmd(day) {
    return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function formatDay(day) {
    return new Date(day * DAY_MS).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'
    });
}

// Reduces a free-typed or Google Places address to its town, e.g.
// "Via Roma 1, 98039 Taormina ME, Italy" -> "Taormina" and
// "123 Main St, Austin, TX 78701, USA" -> "Austin". Postcodes and short
// region codes are dropped; a bare "NYC" is kept as is.
function cityOf(location) {
    if (!location) return null;
    const segments = String(location).split(',').map(s => s.trim()).filter(Boolean);
    if (segments.length === 0) return null;

    const clean = (segment) => {
        const words = segment.split(/\s+/).filter(w => !/\d/.test(w));
        const withoutCodes = words.filter(w => !/^[A-Z]{1,3}$/.test(w));
        // Keep a bare code ("NYC") only when it is the whole location.
        return (withoutCodes.length || segments.length > 1 ? withoutCodes : words).join(' ');
    };

    // With 3+ parts the last is the country and the town sits just before it
    // (or before a "STATE ZIP" part, which cleans to nothing).
    const startAt = segments.length >= 3 ? segments.length - 2 : 0;
    for (let i = startAt; i >= 0; i--) {
        const city = clean(segments[i]);
        if (city) return city;
    }
    return clean(segments[0]) || null;
}

// A short place name to search partner sites with: "Taormina, Italy".
function searchLabel(location) {
    if (!location) return '';
    const city = cityOf(location);
    const segments = String(location).split(',').map(s => s.trim()).filter(Boolean);
    const country = segments.length >= 2 ? segments[segments.length - 1] : null;
    if (city && country && !/\d/.test(country) && country.toLowerCase() !== city.toLowerCase()) {
        return `${city}, ${country}`;
    }
    return city || String(location).trim();
}

// Unknown locations count as the same place, so a missing address never
// produces a "how do you get there?" prompt on its own.
function samePlace(a, b) {
    if (!a || !b) return true;
    const cityA = (cityOf(a) || '').toLowerCase();
    const cityB = (cityOf(b) || '').toLowerCase();
    if (!cityA || !cityB) return true;
    if (cityA === cityB) return true;
    return String(b).toLowerCase().includes(cityA) || String(a).toLowerCase().includes(cityB);
}

function isType(booking, type) {
    return String(booking.accommodation_type || '').trim().toLowerCase() === type;
}

/**
 * @param trip       row from `trips` (start_date, end_date, start_location, end_location)
 * @param bookings   rows from `bookings` for this trip
 * @param itinerary  optional rows from `itinerary` (activity_type, activity_date, location)
 * @returns {{ lodging: object[], transport: object[], count: number }}
 */
function findTripGaps(trip, bookings = [], itinerary = []) {
    const empty = { lodging: [], transport: [], count: 0 };
    const tripStart = toDay(trip && trip.start_date);
    const tripEnd = toDay(trip && trip.end_date);
    if (tripStart === null || tripEnd === null || tripEnd < tripStart) return empty;

    const stays = bookings
        .filter(b => isType(b, 'lodging'))
        .map(b => {
            const start = toDay(b.start_date);
            let end = toDay(b.end_date);
            if (end === null || end <= start) end = start + 1; // a stay is at least one night
            return { start, end, location: b.location || null, vendor: b.vendor_name };
        })
        .filter(s => s.start !== null)
        .sort((a, b) => a.start - b.start || a.end - b.end);

    const journeys = bookings
        .filter(b => isType(b, 'transportation'))
        .map(b => {
            const start = toDay(b.start_date);
            const end = toDay(b.end_date);
            return {
                start,
                end: end !== null && end > start ? end : start,
                from: b.start_location || null,
                to: b.end_location || b.location || null
            };
        })
        .filter(j => j.start !== null);

    // Days on which some travel is known to happen, from either source.
    const travelDays = new Set();
    // A transport booking happens on the day it departs and the day it
    // arrives (or returns), not on every day in between.
    journeys.forEach(j => { travelDays.add(j.start); travelDays.add(j.end); });
    itinerary
        .filter(a => isType({ accommodation_type: a.activity_type }, 'travel'))
        .forEach(a => { const d = toDay(a.activity_date); if (d !== null) travelDays.add(d); });
    const travelBetween = (from, to) => {
        for (let d = Math.min(from, to); d <= Math.max(from, to); d++) {
            if (travelDays.has(d)) return true;
        }
        return false;
    };

    // ---- Lodging: every night from the first day to the night before the last.
    const lodging = [];
    const nightCovered = (night) =>
        stays.some(s => s.start <= night && night < s.end) ||
        // An overnight train/flight (arriving the day after it leaves) covers
        // that one night. A longer range is a round trip or separate legs, so
        // the nights in between still need somewhere to stay.
        journeys.some(j => j.end === j.start + 1 && j.start === night);

    let gapStart = null;
    for (let night = tripStart; night <= tripEnd; night++) {
        const open = night < tripEnd && !nightCovered(night);
        if (open && gapStart === null) gapStart = night;
        if (!open && gapStart !== null) {
            lodging.push(buildLodgingGap(gapStart, night, stays, journeys, trip));
            gapStart = null;
        }
    }

    // ---- Transportation: each change of place needs a journey around it.
    const transport = [];
    const home = trip.start_location || null;
    const firstPlace = stays.length ? stays[0].location : trip.end_location;
    const lastPlace = stays.length ? stays[stays.length - 1].location : trip.end_location;

    if (home && firstPlace && !samePlace(home, firstPlace)) {
        const arriveBy = stays.length ? Math.max(tripStart, stays[0].start) : tripStart;
        if (!travelBetween(tripStart - 1, arriveBy)) {
            transport.push(buildTransportGap('outbound', home, firstPlace, tripStart - 1, arriveBy, tripStart));
        }
    }

    for (let i = 1; i < stays.length; i++) {
        const prev = stays[i - 1];
        const next = stays[i];
        if (samePlace(prev.location, next.location)) continue;
        const from = Math.min(prev.end, next.start);
        const to = Math.max(prev.end, next.start);
        if (!travelBetween(from, to)) {
            transport.push(buildTransportGap('between', prev.location, next.location, from, to, next.start));
        }
    }

    if (home && lastPlace && !samePlace(lastPlace, home)) {
        const leaveFrom = stays.length ? Math.min(tripEnd, stays[stays.length - 1].end) : tripEnd;
        if (!travelBetween(leaveFrom, tripEnd + 1)) {
            transport.push(buildTransportGap('return', lastPlace, home, leaveFrom, tripEnd + 1, tripEnd));
        }
    }

    return { lodging, transport, count: lodging.length + transport.length };
}

function buildLodgingGap(startNight, endNight, stays, journeys, trip) {
    // Best guess at where the traveller is: where they arrive during the gap,
    // else where they just stayed, else where they stay next, else the trip's
    // destination.
    const arriving = journeys.find(j => j.to && j.end >= startNight && j.end < endNight);
    const before = [...stays].reverse().find(s => s.end <= startNight && s.location);
    const after = stays.find(s => s.start >= endNight && s.location);
    const location = (arriving && arriving.to) || (before && before.location) ||
        (after && after.location) || trip.end_location || null;

    return {
        kind: 'lodging',
        id: `lodging:${dayToYmd(startNight)}:${dayToYmd(endNight)}`,
        checkIn: dayToYmd(startNight),
        checkOut: dayToYmd(endNight),
        nights: endNight - startNight,
        startDay: startNight,
        endDay: endNight - 1, // last uncovered night
        label: `${formatDay(startNight)} – ${formatDay(endNight)}`,
        location,
        place: searchLabel(location)
    };
}

function buildTransportGap(leg, from, to, windowStart, windowEnd, suggestedDay) {
    return {
        kind: 'transport',
        leg, // 'outbound' | 'between' | 'return'
        id: `transport:${leg}:${dayToYmd(suggestedDay)}`,
        date: dayToYmd(suggestedDay),
        dateLabel: formatDay(suggestedDay),
        startDay: windowStart,
        endDay: windowEnd,
        from,
        to,
        fromPlace: searchLabel(from),
        toPlace: searchLabel(to)
    };
}

// True when a gap concerns the given 'YYYY-MM-DD' day (for the itinerary's
// one-day view).
function gapTouchesDate(gap, ymd) {
    const day = toDay(ymd);
    return day !== null && day >= gap.startDay && day <= gap.endDay;
}

// Loads what findTripGaps needs for one trip.
async function loadTripGaps(db, trip) {
    const [bookings] = await db.query(
        `SELECT accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location
         FROM bookings WHERE trip_id = ?`,
        [trip.trip_id]
    );
    const [itinerary] = await db.query(
        `SELECT activity_type, activity_date, location FROM itinerary
         WHERE trip_id = ? AND activity_type = 'Travel'`,
        [trip.trip_id]
    );
    return findTripGaps(trip, bookings, itinerary);
}

module.exports = { findTripGaps, loadTripGaps, gapTouchesDate, cityOf, searchLabel, samePlace };
