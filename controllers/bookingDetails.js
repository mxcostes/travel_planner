// The details a booking keeps beyond its name, dates and places: its times,
// flight or train number, phone and notes. Read from the document it came
// from, and editable after that like any other field.

const { isLodging, ymdOf } = require('./lodgingSegments');

const clean = (value) => (value === null || value === undefined ? '' : String(value).trim());

/** "9:05", "09:05:00" -> "09:05"; anything that isn't a time of day -> null. */
function timeOf(value) {
    const match = /^(\d{1,2}):([0-5]\d)(?::\d{2})?$/.exec(clean(value));
    return match && Number(match[1]) < 24 ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
}

/** The detail columns from a form or a document, ready to save: blank is null. */
function detailValues(fields = {}) {
    return {
        start_time: timeOf(fields.start_time),
        end_time: timeOf(fields.end_time),
        travel_number: clean(fields.travel_number).slice(0, 50) || null,
        phone: clean(fields.phone).slice(0, 50) || null,
        notes: clean(fields.notes).slice(0, 5000) || null
    };
}

const isArrival = (segment) => /^(arriv|land)/i.test(clean(segment.activity_name));

/**
 * A document's booking with its details filled in from the rest of the
 * document where the booking itself left them out: a flight's times are often
 * only on its legs. It leaves when the first leg does and ends when the last
 * one arrives, which also gives the end date of an overnight flight.
 */
function withDetails(booking, segments = []) {
    if (!booking) return booking;
    const out = { ...booking, ...detailValues(booking) };
    if (isLodging(booking)) {
        out.start_time = out.start_time || timeOf(booking.check_in_time);
        out.end_time = out.end_time || timeOf(booking.check_out_time);
        return out;
    }
    if (clean(booking.accommodation_type) !== 'Transportation') return out;

    const travel = (Array.isArray(segments) ? segments : []).filter((s) => s && s.activity_type === 'Travel');
    const points = (list, pick) => list.map(pick).filter((p) => ymdOf(p.date) && p.time)
        .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const leaves = points(travel.filter((s) => !isArrival(s)), (s) => ({ date: s.activity_date, time: timeOf(s.start_time) }));
    const arrives = points(travel, (s) => (isArrival(s)
        ? { date: s.activity_date, time: timeOf(s.start_time) }
        : { date: s.arrival_date || s.activity_date, time: timeOf(s.arrival_time) }));

    const first = leaves[0];
    if (!out.start_time && first && first.date === ymdOf(booking.start_date)) out.start_time = first.time;
    const last = arrives[arrives.length - 1];
    if (last) {
        if (!ymdOf(out.end_date) && last.date > ymdOf(booking.start_date)) out.end_date = last.date;
        if (!out.end_time && last.date === (ymdOf(out.end_date) || ymdOf(booking.start_date))) out.end_time = last.time;
    }
    return out;
}

/** The same for a whole extraction ({ booking, itinerary_segments, ... }), e.g. one saved before details were read. */
function extractionWithDetails(extracted) {
    if (!extracted || !extracted.booking) return extracted;
    return { ...extracted, booking: withDetails(extracted.booking, extracted.itinerary_segments) };
}

module.exports = { timeOf, detailValues, withDetails, extractionWithDetails };
