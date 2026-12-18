// Locations of activities imported from a pasted plan (extractItineraryFromPlanText
// in bookingExtraction.js): what the model is asked for, and the cleanup after.

// What an imported activity's location should be. It is searched on Google
// Maps (the day map, the 📍 link), so a named place with its town finds the
// right spot where a bare name or nothing does not. Plans mostly name the
// place only in the prose ("lunch at Time Out Market, then wander Alfama"),
// so the model is told to take it from there rather than leave it empty.
const PLAN_LOCATION_NOTES = 'Where the activity happens, written so a Google Maps search finds it: the specific named place - venue, restaurant, museum, landmark, park, viewpoint, beach, market, street or neighbourhood - followed by its town, e.g. "Time Out Market, Lisbon" or "Fushimi Inari Taisha, Kyoto". Take it from wherever the plan names it: the activity name, its description, or the line or heading it sits under. Use the town the place is actually in (a day trip\'s town, not where they sleep). If the activity names several places, use the main one, or the first if none stands out. If no specific place is named, give the neighbourhood or town where it happens. For Travel, the departure station, airport or port and its town - but when the plan only describes arriving ("land at LIS"), the arrival one; never a departure point the plan doesn\'t name. Null only when the plan gives no place at all.';

// Stand-ins the model sometimes writes instead of null; a Maps search for
// them finds nothing useful, so they are cleared for the user to fill in.
const PLACEHOLDER_LOCATION = /^(?:n\/?a|none|null|tbd|tba|tbc|unknown|various|various locations|multiple|multiple locations|not specified|-+|\?+)$/i;

// Trims each segment's location and clears placeholders ("TBD", "N/A"...).
function tidySegmentLocations(segments) {
    return segments.map((seg) => {
        if (!seg || typeof seg !== 'object') return seg;
        const text = typeof seg.location === 'string' ? seg.location.replace(/\s+/g, ' ').trim().replace(/^[,;\s]+|[,;\s]+$/g, '') : '';
        return { ...seg, location: text && !PLACEHOLDER_LOCATION.test(text) ? text.slice(0, 255) : null };
    });
}

module.exports = { PLAN_LOCATION_NOTES, PLACEHOLDER_LOCATION, tidySegmentLocations };
