// Coordinates for itinerary items and the per-day map built from them
// (public/js/dayMap.js). Kept apart from routes/trips.js so it can be tested
// without a database.

const { lodgingPlace } = require('./lodgingSegments');

const PLACE_ID_MAX = 255;

function toCoordinate(value, limit) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 1e6) / 1e6 : null;
}

/**
 * The coordinates a form or request sent, as { lat, lng, place_id }, or null
 * when they are missing or out of range. Both lat and lng are needed; the
 * Google place id is optional.
 */
function parseCoords(src = {}) {
    const lat = toCoordinate(src.lat, 90);
    const lng = toCoordinate(src.lng, 180);
    if (lat === null || lng === null) return null;
    const placeId = typeof src.place_id === 'string' ? src.place_id.trim() : '';
    return {
        lat,
        lng,
        place_id: placeId && placeId.length <= PLACE_ID_MAX && /^[\w-]+$/.test(placeId) ? placeId : null
    };
}

/** "09:30:00" -> "09:30"; anything else -> null. */
function shortTime(time) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

/**
 * The day's itinerary items that can go on the map - those with a location or
 * saved coordinates - in the day's order (start time, untimed last), shaped
 * for the page's JSON. `number` is the one on its pin, and on the activity in
 * the day's list; it stays the same when another stop can't be found.
 */
function mapStops(activities = []) {
    return activities
        .map((a, index) => ({ a, index, time: shortTime(a.start_time) }))
        .filter(({ a }) => (a.location && String(a.location).trim()) || (a.lat != null && a.lng != null))
        .sort((x, y) => {
            if (x.time && y.time && x.time !== y.time) return x.time < y.time ? -1 : 1;
            if (!x.time !== !y.time) return x.time ? -1 : 1;
            return x.index - y.index;
        })
        .map(({ a, time }, i) => {
            const coords = parseCoords({ lat: a.lat, lng: a.lng, place_id: a.place_id });
            return {
                id: a.activity_id,
                number: i + 1,
                name: a.activity_name,
                type: a.activity_type || null,
                time,
                location: a.location ? String(a.location).trim() : null,
                lat: coords ? coords.lat : null,
                lng: coords ? coords.lng : null,
                placeId: coords ? coords.place_id : null
            };
        });
}

// What a booking's pin shows. Transport has no one place, so it has no pin.
const BOOKING_ICONS = { lodging: '🛏️', activity: '🎟️', food: '🍽️' };

/** Where a booking's pin goes, as text, or null when it doesn't get one. */
function bookingPlace(booking) {
    const type = String((booking && booking.accommodation_type) || '').trim().toLowerCase();
    return BOOKING_ICONS[type] ? lodgingPlace(booking) : null;
}

/**
 * The day's stay, activity and food bookings that have a location, for their
 * pins. `id` is 'booking-<booking_id>', which no activity's id can be.
 */
function mapBookings(bookings = []) {
    return bookings.filter(bookingPlace).map((b) => {
        const location = bookingPlace(b);
        const coords = b.located_for === location ? parseCoords(b) : null;
        return {
            id: `booking-${b.booking_id}`,
            bookingId: b.booking_id,
            icon: BOOKING_ICONS[b.accommodation_type.trim().toLowerCase()],
            type: b.accommodation_type,
            name: b.vendor_name,
            when: [b.formattedStartDate, b.formattedEndDate].filter(Boolean).join(' - '),
            location,
            lat: coords ? coords.lat : null,
            lng: coords ? coords.lng : null,
            placeId: coords ? coords.place_id : null
        };
    });
}

// When an activity ends, "HH:MM": its end time, else its start plus duration.
function endTime(activity) {
    const start = shortTime(activity.start_time);
    const length = /^(\d{1,3}):(\d{2})/.exec(String(activity.duration || ''));
    if (shortTime(activity.end_time)) return shortTime(activity.end_time);
    if (!start || !length || !(Number(length[1]) + Number(length[2]))) return null;
    const total = Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + Number(length[1]) * 60 + Number(length[2]);
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** A stay row's id on the page: its slot for the travel that follows, and its time. */
const stayRowId = (stay) => `${stay.kind}-${stay.booking_id}`;

/**
 * The way through a day whose timeline includes its lodging: every row in
 * order, activities by id and stays by the booking whose pin they are at.
 */
function dayRoute(timeline = []) {
    return timeline.map(({ activity, stay }) => (activity
        ? { id: activity.activity_id, time: shortTime(activity.start_time), ends: endTime(activity) }
        : { id: stayRowId(stay), kind: stay.kind, booking: `booking-${stay.booking_id}`, time: shortTime(stay.time) }));
}

const MAX_BETWEEN = 9; // stops between the first and last in one Google Maps link

/**
 * Links that open the day in Google Maps as one route with every stop, in the
 * order of its timeline. Stays are stops when `lodging` is on. More stops than
 * a link takes make several, each starting where the one before ends; fewer
 * than two make none. The way of travelling is added by public/js/dayMap.js.
 */
function googleRoutes(timeline = [], bookings = [], { lodging = false } = {}) {
    const pins = new Map(mapBookings(bookings).map((pin) => [pin.bookingId, pin]));
    const stops = timeline.map(({ activity, stay }) => {
        if (stay) {
            const pin = lodging && pins.get(stay.booking_id);
            return pin ? { location: pin.location, coords: pin.lat === null ? null : pin, placeId: pin.placeId } : null;
        }
        const location = String(activity.location || '').trim();
        const coords = parseCoords(activity);
        return location || coords ? { location, coords, placeId: coords && coords.place_id } : null;
    }).filter(Boolean).filter((stop, i, all) => !i || nameOf(stop) !== nameOf(all[i - 1]));

    const links = [];
    for (let i = 0; i < stops.length - 1; i += MAX_BETWEEN + 1) {
        links.push(googleRoute(stops.slice(i, i + MAX_BETWEEN + 2)));
    }
    return links;
}

const pointOf = (stop) => (stop.coords ? `${stop.coords.lat},${stop.coords.lng}` : null);
const nameOf = (stop) => stop.location || pointOf(stop);

function googleRoute(stops) {
    const params = new URLSearchParams({ api: '1' });
    // The place's name with its Google id, else its exact point, else its name.
    const end = (key, stop) => {
        params.set(key, stop.placeId ? nameOf(stop) : pointOf(stop) || stop.location);
        if (stop.placeId) params.set(`${key}_place_id`, stop.placeId);
    };
    end('origin', stops[0]);
    end('destination', stops[stops.length - 1]);
    const between = stops.slice(1, -1);
    if (between.length) {
        // Google matches these ids by position, so it's all of them or none.
        const ids = between.every((stop) => stop.placeId);
        params.set('waypoints', between.map((stop) => (ids ? nameOf(stop) : pointOf(stop) || stop.location).replace(/\|/g, ' ')).join('|'));
        if (ids) params.set('waypoint_place_ids', between.map((stop) => stop.placeId).join('|'));
    }
    return `https://www.google.com/maps/dir/?${params}`;
}

/** JSON safe to put inside a <script type="application/json"> element. */
function jsonForScript(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

module.exports = { parseCoords, shortTime, mapStops, bookingPlace, mapBookings, dayRoute, stayRowId, googleRoutes, jsonForScript, BOOKING_ICONS };
