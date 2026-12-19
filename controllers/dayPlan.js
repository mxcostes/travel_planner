// "Reorder and plan": what the planner (public/js/dayPlan.js) is given, and the
// checks on what it sends back. The scheduling itself is in
// public/js/planSchedule.js. Pure, so it can be tested without a database.

const crypto = require('crypto');
const { isLodging, lodgingPlace, ymdOf } = require('./lodgingSegments');
const { shortTime } = require('./dayMap');
const { parseDayCount } = require('./tripSchedule');
const { MODES, placeOf } = require('./travelTimes');

const DEFAULT_MINUTES = 60;
const MAX_ITEMS = 200;
// Enough for every pair of 30 places.
const MAX_PAIRS = 900;

/** A TIME duration ("01:30:00") in minutes; null when blank or zero. */
function durationMinutes(value) {
    const m = /^(\d{1,3}):(\d{2})/.exec(String(value || ''));
    const minutes = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
    return minutes > 0 ? minutes : null;
}

/** Locked as saved; undecided means locked exactly when it has a start time. */
function isTimeLocked(activity) {
    if (!shortTime(activity.start_time)) return false;
    return activity.time_locked === null || activity.time_locked === undefined ? true : !!Number(activity.time_locked);
}

// A fingerprint of everything the plan depends on, so a plan made from an
// older version of the day is refused rather than saved over it.
function dayVersion(rows = []) {
    const parts = rows
        .map((a) => [a.activity_id, shortTime(a.start_time), durationMinutes(a.duration), a.location || '', isTimeLocked(a)])
        .sort((a, b) => a[0] - b[0]);
    return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

/** The day's activities in list order, with where the day can start from. */
function planData(activities = [], starts = []) {
    return {
        version: dayVersion(activities),
        starts,
        stops: activities.map((a) => ({
            id: a.activity_id,
            name: a.activity_name,
            location: a.location ? String(a.location).trim() || null : null,
            placed: !!placeOf(a),
            start: shortTime(a.start_time),
            duration: durationMinutes(a.duration) || DEFAULT_MINUTES,
            assumed: !durationMinutes(a.duration),
            locked: isTimeLocked(a)
        }))
    };
}

/**
 * Stays the day could start from: that night's first, then the one slept in
 * the night before when it's a different booking (a day of changing hotels, or
 * the last day). -> [{ label, location }]
 */
function startingPoints(bookings = [], ymd) {
    const tonight = [];
    const lastNight = [];
    for (const b of bookings) {
        if (!isLodging(b)) continue;
        const start = ymdOf(b.start_date);
        const end = ymdOf(b.end_date);
        const location = lodgingPlace(b) || String(b.vendor_name || '').trim();
        if (!start || !location) continue;
        const stay = { label: String(b.vendor_name || '').trim() || location, location };
        if (start <= ymd && (end && end > start ? ymd < end : start === ymd)) tonight.push(stay);
        else if (start < ymd && end === ymd) lastNight.push(stay);
    }
    return [...tonight, ...lastNight];
}

const isYmd = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const toId = (value) => (/^\d{1,15}$/.test(String(value)) && Number(value) > 0 ? Number(value) : null);

/** The plan to save: { date | day, version, items: [{ id, start, duration, locked }] }, or { error }. */
function parsePlan(body) {
    const src = body || {};
    const day = parseDayCount(src.day);
    if (!day && !isYmd(src.date)) return { error: 'Missing the day to plan.' };
    if (!Array.isArray(src.items) || src.items.length === 0 || src.items.length > MAX_ITEMS) {
        return { error: 'Nothing to save.' };
    }
    const items = [];
    const seen = new Set();
    for (const raw of src.items) {
        const id = toId(raw && raw.id);
        if (!id || seen.has(id)) return { error: 'An activity in the plan is not valid.' };
        seen.add(id);
        let start = null;
        if (raw.start !== null && raw.start !== undefined) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw.start)) return { error: 'A start time in the plan is not valid.' };
            start = raw.start;
        }
        // Sent only when changed; null leaves the saved one alone.
        let duration = null;
        if (raw.duration !== null && raw.duration !== undefined) {
            if (!Number.isInteger(raw.duration) || raw.duration < 1 || raw.duration > 1439) {
                return { error: 'A duration in the plan is not valid.' };
            }
            duration = `${String(Math.floor(raw.duration / 60)).padStart(2, '0')}:${String(raw.duration % 60).padStart(2, '0')}:00`;
        }
        items.push({ id, start, duration, locked: raw.locked === true && start !== null });
    }
    return { day: day || null, date: day ? null : src.date, version: String(src.version || ''), items };
}

/** Whether the plan covers exactly the activities saved on the day. */
function sameActivities(rows, items) {
    const ids = new Set(rows.map((r) => r.activity_id));
    return rows.length === items.length && items.every((i) => ids.has(i.id));
}

/** Which travel times are wanted: { mode, ids, start, pairs }, or { error }. */
function parsePairs(body) {
    const src = body || {};
    if (!MODES.includes(src.mode)) return { error: 'Unknown travel mode.' };
    if (!Array.isArray(src.pairs) || src.pairs.length === 0) return { error: 'No travel times asked for.' };
    if (src.pairs.length > MAX_PAIRS) return { error: 'Too many activities to look up at once.' };
    const ids = new Set();
    const pairs = [];
    for (const pair of src.pairs) {
        if (!Array.isArray(pair) || pair.length !== 2) return { error: 'A pair of places is not valid.' };
        const from = pair[0] === 'start' ? 'start' : toId(pair[0]);
        const to = toId(pair[1]);
        if (!from || !to || from === to) return { error: 'A pair of places is not valid.' };
        if (from !== 'start') ids.add(from);
        ids.add(to);
        pairs.push([from, to]);
    }
    const start = typeof src.start === 'string' ? placeOf({ location: src.start.slice(0, 255) }) : null;
    return { mode: src.mode, ids: [...ids], start, pairs };
}

module.exports = {
    DEFAULT_MINUTES, durationMinutes, isTimeLocked, dayVersion, planData, startingPoints,
    parsePlan, sameActivities, parsePairs
};
