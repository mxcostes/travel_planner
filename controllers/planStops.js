// Turns the night-by-night places a pasted plan was read into ("where do
// they sleep on each date?") into trip stops: one per run of consecutive
// nights in the same town, arriving on the first night and leaving the
// morning after the last. Kept apart from bookingExtraction.js so it can be
// tested without an API client.

const { cityOf, samePlace, toDay, dayToYmd } = require('./tripGaps');

const keyOf = (place) => (cityOf(place) || String(place)).trim().toLowerCase();

/**
 * @param nights  [{ date: 'YYYY-MM-DD', place: string|null }] from the model
 * @param home    the trip's start_location; nights there are not stops
 * @returns [{ place, arrive_date, leave_date }] in date order
 */
function stopsFromNights(nights = [], home = null) {
    const byDay = new Map();
    for (const n of nights) {
        const day = toDay(n && n.date);
        const place = n && typeof n.place === 'string' ? n.place.trim() : '';
        if (day === null) continue;
        // A night in transit or unknown breaks a run without starting one.
        byDay.set(day, place && !(home && samePlace(place, home)) ? place : null);
    }

    const days = [...byDay.keys()].sort((a, b) => a - b);
    const stops = [];
    let current = null;
    for (const day of days) {
        const place = byDay.get(day);
        if (current && place && keyOf(place) === keyOf(current.place) && day === current.lastNight + 1) {
            current.lastNight = day;
            continue;
        }
        if (current) stops.push(current);
        current = place ? { place, firstNight: day, lastNight: day } : null;
    }
    if (current) stops.push(current);

    return stops.map(s => ({
        place: s.place,
        arrive_date: dayToYmd(s.firstNight),
        leave_date: dayToYmd(s.lastNight + 1)
    }));
}

module.exports = { stopsFromNights };
