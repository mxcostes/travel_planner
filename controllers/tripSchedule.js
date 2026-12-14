// Scheduled vs unscheduled trips.
//
// A trip is unscheduled when it has no start or end date (the home page and
// /trips/unscheduled already sort trips this way). It may still have a
// length in days (trips.trip_length), and its itinerary entries are filed by
// day number (itinerary.day_number, 1 = first day) instead of by date. When
// the trip later gets real dates, day N becomes start_date + N - 1 (see the
// edit route in routes/trips.js); unscheduling a trip turns dates back into
// day numbers the same way.
//
// Stops work the same way: trip_stops.arrive_day / leave_day instead of
// arrive_date / leave_date. To reuse all the date-based stop logic (which
// stop covers a night, one-day changes, combining duplicates), day N is
// handled in memory as a stand-in date, virtualDate(N), whose day number is
// N, and turned back into a day number before it is saved or shown.
//
// Everything here is pure so it can be unit tested.

const { toDay, dayToYmd } = require('./tripGaps');

const MAX_TRIP_DAYS = 365;

// Day N <-> its stand-in 'YYYY-MM-DD' (day 1 is 1970-01-02).
function virtualDate(day) {
    return Number.isInteger(day) && day >= 1 ? dayToYmd(day) : null;
}
function dayOfVirtualDate(ymd) {
    const day = toDay(ymd);
    return day !== null && day >= 1 ? day : null;
}

// "Day 3" for a day number or a stand-in date; '' for neither.
function dayLabel(value) {
    const day = typeof value === 'number' ? value : dayOfVirtualDate(value);
    return day ? `Day ${day}` : '';
}

// A trip_stops row of an unscheduled trip, with its day numbers as stand-in
// dates in arrive_date / leave_date.
function virtualStop(stop) {
    return {
        ...stop,
        arrive_date: virtualDate(stop.arrive_day),
        leave_date: virtualDate(stop.leave_day)
    };
}

// What the trip-plan code needs for an unscheduled trip: Day 1 as its start
// and the last day as its end (a year when there is no length), so an
// open-ended stop lasts to the end of the trip.
function virtualTrip(trip) {
    return {
        ...trip,
        start_date: virtualDate(1),
        end_date: virtualDate((trip && trip.trip_length) || MAX_TRIP_DAYS)
    };
}

const isYmd = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

function isUnscheduled(trip) {
    return !trip || !trip.start_date || !trip.end_date;
}

// A whole number of days, 1 to MAX_TRIP_DAYS. Blank is null (no length);
// anything else is undefined (invalid).
function parseDayCount(value) {
    const text = String(value === undefined || value === null ? '' : value).trim();
    if (text === '') return null;
    if (!/^\d+$/.test(text)) return undefined;
    const n = Number(text);
    return n >= 1 && n <= MAX_TRIP_DAYS ? n : undefined;
}

// The date fields of the add/edit trip forms. Ticking "Unscheduled" drops the
// dates and keeps an optional length; otherwise both dates are required and
// the length is left to the dates.
// -> { start_date, end_date, trip_length } or { error }.
function parseTripDates(body = {}) {
    const unscheduled = ['on', '1', 'true'].includes(String(body.unscheduled || '').toLowerCase());
    if (unscheduled) {
        const length = parseDayCount(body.trip_length);
        if (length === undefined) {
            return { error: `Trip length must be a whole number of days from 1 to ${MAX_TRIP_DAYS}.` };
        }
        return { start_date: null, end_date: null, trip_length: length };
    }
    if (!isYmd(body.start_date) || !isYmd(body.end_date)) {
        return { error: 'Start and end dates are required (or tick "Unscheduled").' };
    }
    if (body.end_date < body.start_date) {
        return { error: "The end date can't be before the start date." };
    }
    return { start_date: body.start_date, end_date: body.end_date, trip_length: null };
}

// Days between two dates, counting both ends (Mar 1 - Mar 3 is 3 days).
// Accepts Date objects (as mysql2 returns them) or 'YYYY-MM-DD'.
function inclusiveDays(start, end) {
    const toUtc = (value) => {
        if (value instanceof Date) return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
        if (isYmd(value)) { const [y, m, d] = value.split('-').map(Number); return Date.UTC(y, m - 1, d); }
        return NaN;
    };
    const days = Math.round((toUtc(end) - toUtc(start)) / 86400000) + 1;
    return Number.isFinite(days) && days >= 1 ? days : null;
}

// The length to prefill on the edit form: the stored length, or the length
// the dates give, so ticking "Unscheduled" keeps the same number of days.
function tripLengthFor(trip) {
    if (!trip) return null;
    if (trip.trip_length) return trip.trip_length;
    return isUnscheduled(trip) ? null : inclusiveDays(trip.start_date, trip.end_date);
}

// "Unscheduled · 5 days" / "Unscheduled · 1 day" / "Unscheduled".
function unscheduledLabel(trip) {
    const n = trip && trip.trip_length;
    return n ? `Unscheduled · ${n} day${n === 1 ? '' : 's'}` : 'Unscheduled';
}

// Sets formattedStartDate / formattedEndDate (null when unscheduled),
// formattedDateRange ("start - end", or the unscheduled label) and
// `unscheduled` on a trip row, for the views. `format` turns a date into text.
function describeTripDates(trip, format) {
    trip.unscheduled = isUnscheduled(trip);
    if (trip.unscheduled) {
        trip.formattedStartDate = null;
        trip.formattedEndDate = null;
        trip.formattedDateRange = unscheduledLabel(trip);
    } else {
        trip.formattedStartDate = format(trip.start_date);
        trip.formattedEndDate = format(trip.end_date);
        trip.formattedDateRange = `${trip.formattedStartDate} - ${trip.formattedEndDate}`;
    }
    return trip;
}

// How many "Day N" pages an unscheduled itinerary shows: the trip length, or
// more if entries were filed on later days (say the length was shortened),
// and always at least one.
function unscheduledDayCount(tripLength, maxUsedDay) {
    return Math.max(tripLength || 0, maxUsedDay || 0, 1);
}

// The day an unscheduled itinerary is showing, from ?day=. With no trip
// length the itinerary can grow, so one day past the last is allowed too.
function pickDay(value, dayCount, open) {
    const n = parseDayCount(value);
    const last = dayCount + (open ? 1 : 0);
    if (!n) return 1;
    return Math.min(n, last);
}

module.exports = {
    MAX_TRIP_DAYS,
    virtualDate,
    dayOfVirtualDate,
    dayLabel,
    virtualStop,
    virtualTrip,
    isUnscheduled,
    parseDayCount,
    parseTripDates,
    inclusiveDays,
    tripLengthFor,
    unscheduledLabel,
    describeTripDates,
    unscheduledDayCount,
    pickDay
};
