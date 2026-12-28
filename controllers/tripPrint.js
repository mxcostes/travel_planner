const { isLodging, stayEventsForDay, addLodgingTrips, loadLodgingDays, showsLodgingTrips, ymdOf } = require('./lodgingSegments');
const { visibleItemsWhere, splitItems } = require('./packingAccess');
const { bookingRows, bookingWhere, bookingTimes } = require('./bookingsView');
const { expenseRows, expenseTotals } = require('./expensesView');
const { tripRoute } = require('./tripSummary');
const itineraryView = require('./itineraryView');
const schedule = require('./tripSchedule');
const destinations = require('./destinations');

// A whole trip on one page, to print, save as a PDF or read without Kosmos
// (views/pages/trip_print.ejs). Also goes in the data download.

const clean = (value) => String(value == null ? '' : value).trim();
const byTime = (a, b) => (clean(a.start_time) || '99').localeCompare(clean(b.start_time) || '99');
const { clockTime, durationText, dateText } = itineraryView;

// Whether an activity is the booking itself: added from it, or typed in with
// its name or flight number ("Flight TP 216 to Lisbon").
function isSame(activity, booking) {
    if (activity.booking_id && activity.booking_id === booking.booking_id) return true;
    const squash = (value) => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const name = ` ${squash(activity.activity_name)} `;
    return [booking.vendor_name, booking.travel_number].map(squash).some((words) => words.length > 3 && name.includes(` ${words} `));
}

function activityLine(activity) {
    const starts = clockTime(activity.start_time), ends = clockTime(activity.end_time);
    return {
        time: starts && ends ? `${starts} to ${ends}` : starts,
        name: activity.activity_name,
        facts: durationText(activity.duration),
        where: clean(activity.location) || null,
        details: clean(activity.details) || null
    };
}

/**
 * Each day's plan: its activities, check-ins and check-outs, and the bookings
 * that start then (or, for transport, arrive then). A booking already on the
 * itinerary that day isn't listed twice. Activities on dates the trip doesn't
 * cover get days of their own; ones on no day at all come last.
 */
function printDays(trip, activities, bookings, placeOf = () => null, lodgingDays = {}) {
    const { unscheduled } = trip;
    const keyOf = (activity) => (unscheduled ? activity.day_number || null : ymdOf(activity.activity_date));
    const used = [...new Set(activities.map(keyOf).filter(Boolean))];
    const days = itineraryView.tripDays(trip, [], {
        unscheduled, totalDays: schedule.unscheduledDayCount(trip.trip_length, Math.max(0, ...(unscheduled ? used : [])))
    }).map((day) => ({ key: unscheduled ? day.day : day.ymd, label: day.label }));
    if (!unscheduled) {
        used.filter((ymd) => !days.some((day) => day.key === ymd)).forEach((ymd) => days.push({ key: ymd, label: `${dateText(ymd, true)}, ${ymd.slice(0, 4)}` }));
        days.sort((a, b) => a.key.localeCompare(b.key));
    }

    const result = days.map(({ key, label }) => {
        const own = activities.filter((activity) => keyOf(activity) === key);
        const booked = [];
        if (!unscheduled) {
            bookings.filter((b) => !isLodging(b) && !own.some((activity) => isSame(activity, b))).forEach((b) => {
                const start = ymdOf(b.start_date), end = ymdOf(b.end_date);
                const later = end && end > start;
                const facts = clean(b.travel_number) || null;
                if (start === key) {
                    // The time it starts is in its own column.
                    const until = bookingTimes({ ...b, start_time: null }, later ? dateText(end) : null).join(' · ');
                    booked.push({ start_time: b.start_time, line: { time: clockTime(b.start_time), name: b.vendor_name, facts: [facts, until].filter(Boolean).join(' · ') || null, where: bookingWhere(b) || null, details: null } });
                } else if (later && end === key && clean(b.accommodation_type) === 'Transportation') {
                    booked.push({ start_time: b.end_time, line: { time: clockTime(b.end_time), name: `Arrive: ${b.vendor_name}`, facts, where: clean(b.end_location) || null, details: null } });
                }
            });
        }
        const rows = [...own.map((activity) => ({ ...activity, line: activityLine(activity) })), ...booked].sort(byTime);
        const timeline = itineraryView.dayTimeline(rows, unscheduled ? [] : stayEventsForDay(bookings, key, own));
        const lines = (!unscheduled && showsLodgingTrips(trip, lodgingDays, key) ? addLodgingTrips(timeline, bookings, key) : timeline).map(({ activity, stay }) => (activity ? activity.line : {
            time: clockTime(stay.time), name: stay.name, facts: null, where: stay.location, details: null
        }));
        return { label, place: placeOf(key), lines };
    });

    const loose = activities.filter((activity) => !keyOf(activity));
    if (loose.length) result.push({ label: 'Not on a day yet', place: null, lines: loose.map(activityLine) });
    return result;
}

/**
 * Everything the page shows, or null if there's no such trip. Costs only when
 * asked for; without them, lines about money are left out of the bookings'
 * notes too. The caller checks that userId is on the trip and may see costs.
 */
async function loadTripPrint(db, tripId, userId, { costs = false, packing = false } = {}) {
    const [[trip]] = await db.query('SELECT * FROM trips WHERE trip_id = ?', [tripId]);
    if (!trip) return null;
    const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
    schedule.describeTripDates(trip, (d) => new Date(d).toLocaleDateString('en-US', options));

    const [people] = await db.query("SELECT u.username FROM trip_users m JOIN users u ON u.user_id = m.user_id WHERE m.trip_id = ? ORDER BY m.role <> 'owner', u.username", [tripId]);
    const [activities] = await db.query('SELECT * FROM itinerary WHERE trip_id = ? ORDER BY activity_id', [tripId]);
    const [bookings] = await db.query('SELECT * FROM bookings WHERE trip_id = ?', [tripId]);
    const plan = await destinations.loadTripPlan(db, trip);
    const placeOf = (key) => destinations.destinationDetailForDay(plan, trip.unscheduled ? schedule.virtualDate(key) : key).place;

    let packingLists = null, expenses = null;
    if (packing) {
        const { sql, params } = visibleItemsWhere(tripId, userId);
        const [items] = await db.query(`SELECT * FROM packing_list WHERE ${sql} ORDER BY item_id`, params);
        packingLists = splitItems(items);
    }
    if (costs) {
        const [rows] = await db.query(
            `SELECT e.*, u.username AS paid_by_username FROM expenses e LEFT JOIN users u ON u.user_id = e.paid_by_user_id
             WHERE e.trip_id = ? ORDER BY e.expense_date, e.expense_id`, [tripId]);
        expenses = { rows: expenseRows(rows), totals: expenseTotals(rows) };
    }
    return {
        trip,
        people: people.map((person) => person.username),
        route: tripRoute(plan.orderedStops.map((stop) => stop.place), destinations.tripDestinations(plan)),
        days: printDays(trip, activities, bookings, placeOf, await loadLodgingDays(db, tripId)),
        bookings: bookingRows(bookings, trip, { showPeople: false, hideExpenses: !costs }),
        packing: packingLists,
        expenses
    };
}

module.exports = { printDays, loadTripPrint };
