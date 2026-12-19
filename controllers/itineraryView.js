// How the itinerary pages show things: times and durations as people write
// them, the day strip, and a day's activities with its check-ins and
// check-outs in one timeline. No database, so it can be tested on its own.

const { toDay, dayToYmd } = require('./tripGaps');

const DAY_MS = 24 * 60 * 60 * 1000;

/** "09:00:00" -> "9:00 AM"; anything that isn't a time -> null. */
function clockTime(time) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    if (!m || Number(m[1]) > 23) return null;
    const hours = Number(m[1]);
    return `${hours % 12 || 12}:${m[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** "01:30:00" -> { hours: 1, minutes: 30 }; none or zero -> null. */
function durationParts(duration) {
    const m = /^(\d{1,3}):(\d{2})/.exec(String(duration || ''));
    if (!m) return null;
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    return hours || minutes ? { hours, minutes } : null;
}

/** "01:30:00" -> "1 hr 30 min"; none or zero -> null. */
function durationText(duration) {
    const parts = durationParts(duration);
    if (!parts) return null;
    return [parts.hours && `${parts.hours} hr`, parts.minutes && `${parts.minutes} min`].filter(Boolean).join(' ');
}

/**
 * The duration an activity form sent, as "HH:MM:SS", or null for none. The
 * forms send duration_hours and duration_minutes; Explore sends `duration`.
 */
function durationFromForm(body = {}) {
    const whole = (value) => (/^\d{1,3}$/.test(String(value || '').trim()) ? Number(value) : 0);
    const given = durationParts(body.duration);
    const minutes = given
        ? given.hours * 60 + given.minutes
        : whole(body.duration_hours) * 60 + whole(body.duration_minutes);
    if (!minutes) return null;
    const capped = Math.min(minutes, 23 * 60 + 59);
    return `${String(Math.floor(capped / 60)).padStart(2, '0')}:${String(capped % 60).padStart(2, '0')}:00`;
}

/**
 * The trip's days for the strip and the whole-trip page, with how many
 * activities each has. `counts` is rows of { ymd, day_number, n }.
 */
function tripDays(trip, counts = [], { unscheduled = false, totalDays = 0 } = {}) {
    if (unscheduled) {
        const byDay = new Map(counts.map((c) => [Number(c.day_number), Number(c.n)]));
        return Array.from({ length: totalDays }, (_, i) => ({
            day: i + 1, ymd: null, query: `day=${i + 1}`,
            top: 'Day', number: i + 1, label: `Day ${i + 1}`, count: byDay.get(i + 1) || 0
        }));
    }
    const first = toDay(trip.start_date);
    const last = toDay(trip.end_date);
    if (first === null || last === null) return [];
    const byDate = new Map(counts.map((c) => [c.ymd, Number(c.n)]));
    const days = [];
    for (let d = first; d <= last; d++) {
        const ymd = dayToYmd(d);
        const date = new Date(d * DAY_MS);
        const part = (options) => date.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
        days.push({
            day: null, ymd, query: `date=${ymd}`,
            top: part({ weekday: 'short' }),
            number: date.getUTCDate(),
            // Named where the strip starts and where a new month does.
            month: d === first || date.getUTCDate() === 1 ? part({ month: 'short' }) : null,
            label: part({ weekday: 'long', month: 'long', day: 'numeric' }),
            count: byDate.get(ymd) || 0
        });
    }
    return days;
}

/**
 * A day's activities (already in order: by time, untimed last) with its
 * check-ins and check-outs placed among them. A check-out with no time goes
 * first; a check-in with no time goes after everything that has one.
 * -> [{ activity }] or [{ stay }]
 */
function dayTimeline(activities = [], stays = []) {
    const rows = activities.map((activity) => ({ activity, time: String(activity.start_time || '').slice(0, 5) || null }));
    stays.forEach((stay) => {
        const time = /^\d{2}:\d{2}/.test(stay.time || '') ? stay.time.slice(0, 5) : null;
        const row = { stay, time };
        if (!time && stay.kind === 'check-out') return rows.unshift(row);
        const at = rows.findIndex((r) => (time ? (r.time ? r.time > time : !(r.stay && r.stay.kind === 'check-out')) : r.activity && !r.time));
        rows.splice(at < 0 ? rows.length : at, 0, row);
    });
    return rows.map(({ activity, stay }) => (activity ? { activity } : { stay }));
}

/** "2027-03-16" -> "Tue, Mar 16" (or "Tuesday, March 16" when long); not a date -> null. */
function dateText(ymd, long = false) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(ymd || '') ? toDay(ymd) : null;
    if (day === null) return null;
    const width = long ? 'long' : 'short';
    return new Date(day * DAY_MS).toLocaleDateString('en-US', { weekday: width, month: width, day: 'numeric', timeZone: 'UTC' });
}

/**
 * The import review pages' sections, from what Claude found and what it
 * matches of the trip's own (controllers/importDuplicates.js).
 *   attention  would change something saved, or has a date that needs fixing
 *   stops, days ([{ ymd, label, items }], in date order), expenses
 *   saved      already on the trip, unchanged
 * An item is { kind, i, data, match }, where `i` is its place in the form.
 */
function importSections({ stops = [], stopMatches = [], itinerary = [], itineraryMatches = [], expenses = [], expenseMatches = [] }) {
    const sections = { attention: [], stops: [], days: [], expenses: [], saved: [] };
    const days = new Map();
    const place = (kind, rows, matches) => rows.forEach((data, i) => {
        const item = { kind, i, data, match: matches[i] || null };
        const badDate = kind === 'itinerary' && (data.outsideTrip || !dateText(data.activity_date));
        if (item.match && item.match.identical) return sections.saved.push(item);
        if (item.match || badDate) return sections.attention.push(item);
        if (kind !== 'itinerary') return sections[kind].push(item);
        if (!days.has(data.activity_date)) days.set(data.activity_date, []);
        days.get(data.activity_date).push(item);
    });
    place('stops', stops, stopMatches);
    place('itinerary', itinerary, itineraryMatches);
    place('expenses', expenses, expenseMatches);
    const time = (item) => item.data.start_time || '99';
    sections.days = [...days.keys()].sort().map((ymd) => ({
        ymd,
        label: dateText(ymd, true),
        items: days.get(ymd).sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : a.i - b.i))
    }));
    return sections;
}

/** { stops: 2, activities: 1 } -> "2 stops and 1 activity". */
function foundText({ stops = 0, activities = 0, expenses = 0 } = {}) {
    const parts = [[stops, 'stop', 'stops'], [activities, 'activity', 'activities'], [expenses, 'expense', 'expenses']]
        .filter(([n]) => n)
        .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}

module.exports = { clockTime, durationParts, durationText, durationFromForm, tripDays, dayTimeline, dateText, importSections, foundText };
