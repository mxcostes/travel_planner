// Moving itinerary activities to another day (POST /trips/:id/itinerary/move),
// and the bulk delete that shares its checkboxes (POST .../itinerary/delete-selected).
// A scheduled trip files activities by date, an unscheduled one by day number,
// so the target is a date or a day, checked against the trip's own days.

const schedule = require('./tripSchedule');
const { toDay, dayToYmd } = require('./tripGaps');

// More than any real day holds; keeps one request from naming thousands.
const MAX_MOVE_IDS = 500;

const isYmd = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

// The checked activity_ids: one value or many (a form sends repeats), as
// unique positive whole numbers. Anything else is dropped.
function parseActivityIds(value) {
    const list = Array.isArray(value) ? value : (value === undefined || value === null ? [] : [value]);
    const ids = new Set();
    for (const item of list) {
        const text = String(item).trim();
        if (!/^\d+$/.test(text)) continue;
        const n = Number(text);
        if (n > 0 && Number.isSafeInteger(n)) ids.add(n);
        if (ids.size >= MAX_MOVE_IDS) break;
    }
    return [...ids];
}

// Where to move them. A scheduled trip takes to_date, which must fall within
// the trip's dates; an unscheduled one takes to_day, up to its last day (one
// past it when the trip has no set length, like the "+ Day" tab).
// Returns { date } or { day }, or { error }.
function parseMoveTarget(trip, body = {}, maxUsedDay = 0) {
    if (schedule.isUnscheduled(trip)) {
        const day = schedule.parseDayCount(body.to_day);
        const last = schedule.unscheduledDayCount(trip && trip.trip_length, maxUsedDay) + (trip && trip.trip_length ? 0 : 1);
        if (!day || day > last) return { error: 'Pick a day of the trip to move to.' };
        return { day };
    }
    const target = isYmd(body.to_date) ? toDay(body.to_date) : null;
    const first = toDay(trip.start_date);
    const last = toDay(trip.end_date);
    if (target === null || first === null || last === null || target < first || target > last) {
        return { error: 'Pick a date within the trip to move to.' };
    }
    return { date: dayToYmd(target) };
}

// The "Moved N activities to …" note on the day the move was made from, from
// ?moved=N&moved_date=YYYY-MM-DD (or &moved_day=N). Null when there's none.
function moveNotice(query = {}) {
    const count = schedule.parseDayCount(query.moved);
    if (!count) return null;
    const noun = count === 1 ? 'activity' : 'activities';
    const day = schedule.parseDayCount(query.moved_day);
    if (day) return { count, noun, label: `Day ${day}`, query: `day=${day}` };
    const dayNum = isYmd(query.moved_date) ? toDay(query.moved_date) : null;
    if (dayNum === null) return null;
    const label = new Date(dayNum * 86400000).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'
    });
    return { count, noun, label, query: `date=${dayToYmd(dayNum)}` };
}

// The "Deleted N activities" note after a bulk delete, from ?deleted=N.
function deleteNotice(query = {}) {
    const count = schedule.parseDayCount(query.deleted);
    if (!count) return null;
    return { count, noun: count === 1 ? 'activity' : 'activities' };
}

module.exports = { MAX_MOVE_IDS, parseActivityIds, parseMoveTarget, moveNotice, deleteNotice };
