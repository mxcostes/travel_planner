// A flight, train or bus leg pulled from a booking document is one itinerary
// segment at its departure time. Its arrival (arrival_date / arrival_time /
// arrival_location on the segment) becomes its own "Arrive in X" segment
// right after it, so the import review offers both - unless the document
// already gave the arrival as a separate segment.

const HHMM = /^(\d{1,2}):(\d{2})/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const clean = (value) => (value == null ? '' : String(value).trim());
const timeOf = (value) => {
    const match = HHMM.exec(clean(value));
    return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
};
const nextDay = (ymd) => {
    const d = new Date(ymd + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
};
// "Lisbon (LIS)" / "Humberto Delgado Airport, Lisbon" -> lowercase words, for loose matching.
const words = (value) => clean(value).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

function arrivalOf(seg) {
    if (!seg || seg.activity_type !== 'Travel') return null;
    const time = timeOf(seg.arrival_time);
    const location = clean(seg.arrival_location);
    let date = YMD.test(clean(seg.arrival_date)) ? clean(seg.arrival_date) : null;
    if (!date && !time) return null;
    if (!date) {
        if (!YMD.test(clean(seg.activity_date))) return null;
        // No arrival date given: same day, or the next one when it lands
        // "earlier" than it left (an overnight leg).
        const departs = timeOf(seg.start_time);
        date = departs && time && time < departs ? nextDay(seg.activity_date) : seg.activity_date;
    }
    return { date, time, location };
}

// Does another segment already stand for this arrival?
function alreadyListed(arrival, segments, self) {
    return segments.some((other) => {
        if (other === self || clean(other.activity_date) !== arrival.date) return false;
        const otherTime = timeOf(other.start_time);
        if (arrival.time && otherTime) return otherTime === arrival.time;
        // Without both times, only an explicit "arrive" item for the same place counts.
        if (!/arriv|land/i.test(clean(other.activity_name))) return false;
        const want = words(arrival.location);
        const have = new Set(words(`${other.location} ${other.activity_name}`));
        return want.length === 0 || want.some((w) => have.has(w));
    });
}

function arrivalSegment(seg, arrival) {
    const name = arrival.location ? `Arrive in ${arrival.location}` : `Arrive: ${clean(seg.activity_name)}`;
    return {
        activity_type: 'Travel',
        activity_name: name,
        activity_date: arrival.date,
        start_time: arrival.time,
        location: arrival.location || null,
        details: clean(seg.activity_name) ? `Arrival of ${clean(seg.activity_name)}` : null
    };
}

/** segments with an "Arrive in X" segment after each travel leg that says when it arrives. */
function withArrivalSegments(segments) {
    if (!Array.isArray(segments)) return [];
    const out = [];
    for (const seg of segments) {
        out.push(seg);
        const arrival = arrivalOf(seg);
        if (arrival && !alreadyListed(arrival, segments, seg)) out.push(arrivalSegment(seg, arrival));
    }
    return out;
}

module.exports = { withArrivalSegments };
