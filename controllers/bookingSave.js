const db = require('../config/db');
const { combineStops } = require('./importDuplicates');
const { isLodging, lodgingPlace } = require('./lodgingSegments');
const { parseCoords } = require('./dayMap');
const { detailValues } = require('./bookingDetails');
const { sourceValues } = require('./origins');
const { keepCosts } = require('./costNotes');

// A typed confirmation number: trimmed, at most the column's 100 characters,
// and null when blank (so an update keeps the saved one).
function cleanConfirmation(value) {
    const text = String(value === undefined || value === null ? '' : value).trim().slice(0, 100);
    return text || null;
}

// Shared by the normal "scan a booking's PDF" flow and the email-import flow:
// save a reviewed/confirmed booking, and report whether its extracted_data
// has itinerary/expense items worth offering the user next.
//
// With fields.replace_booking_id (the user chose "keep this version" for a
// duplicate on the review page), that booking is overwritten in place rather
// than a second one added; it must belong to tripId. Anything the new version
// leaves blank (no end date, no link, no PDF because it was an email body)
// keeps the saved booking's value.
//
// `source` says where it came from ({ via, name, sender, userId }, see
// origins.js) and its stored document (file: { key, name }). It comes from the
// route, never the form, which could name someone else's file. A replaced
// booking keeps its first origin and records this one as its latest update.
// source.hideExpenses means they can't see the saved notes' prices, so replacing
// the notes keeps those (costNotes.js). `replacedFile` is the document a new one
// took the place of, for the route to remove (storedFiles.js).
async function insertBookingFromFields(tripId, fields, source = {}) {
    let { accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, extracted_data, replace_booking_id } = fields;
    const { key: file_name, name: original_name } = source.file || {};
    const confirmation_number = cleanConfirmation(fields.confirmation_number);
    const details = detailValues(fields);
    const detailList = () => [details.start_time, details.end_time, details.travel_number, details.phone, details.notes];
    const from = sourceValues(source);

    if (!end_date || end_date.trim() === '') {
        end_date = null;
    }

    // A stay's place, wherever the form put it, so its nights count as where
    // the traveller is staying (see lodgingSegments.js).
    if (isLodging(fields) && !String(location || '').trim()) {
        location = lodgingPlace(fields) || location;
    }

    let bookingId;
    let replaced = false;
    let replacedFile = null;
    const replaceId = parseInt(replace_booking_id, 10);
    if (replaceId) {
        if (file_name || (source.hideExpenses && details.notes)) {
            const [[before]] = await db.query("SELECT file_name, notes FROM bookings WHERE booking_id = ? AND trip_id = ?", [replaceId, tripId]);
            if (before && file_name) replacedFile = before.file_name;
            if (before && source.hideExpenses && details.notes) details.notes = keepCosts(details.notes, before.notes);
        }
        const [result] = await db.query(
            // Optional fields the new document leaves blank keep their saved value.
            `UPDATE bookings SET accommodation_type = ?, vendor_name = ?, start_date = ?,
                end_date = COALESCE(?, end_date), location = COALESCE(NULLIF(?, ''), location),
                start_location = COALESCE(NULLIF(?, ''), start_location), end_location = COALESCE(NULLIF(?, ''), end_location),
                booking_link = COALESCE(NULLIF(?, ''), booking_link),
                confirmation_number = COALESCE(?, confirmation_number),
                file_name = COALESCE(?, file_name), original_name = COALESCE(?, original_name),
                extracted_data = COALESCE(?, extracted_data),
                start_time = COALESCE(?, start_time), end_time = COALESCE(?, end_time),
                travel_number = COALESCE(?, travel_number), phone = COALESCE(?, phone), notes = COALESCE(?, notes),
                updated_via = ?, updated_source_name = ?, updated_from_at = NOW()
             WHERE booking_id = ? AND trip_id = ?`,
            [accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, confirmation_number,
             file_name || null, file_name ? (original_name || null) : null, extracted_data || null,
             ...detailList(), from.via, from.name, replaceId, tripId]
        );
        if (result.affectedRows === 0) {
            throw new Error(`Booking ${replaceId} is not in trip ${tripId}`);
        }
        bookingId = replaceId;
        replaced = true;
    } else {
        const sql = `
            INSERT INTO bookings
            (trip_id, accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, confirmation_number, file_name, original_name, extracted_data,
             start_time, end_time, travel_number, phone, notes, created_via, source_name, source_sender, added_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;
        const [result] = await db.query(sql, [tripId, accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, confirmation_number, file_name || null, original_name || null, extracted_data || null,
            ...detailList(), from.via, from.name, from.sender, from.userId]);
        bookingId = result.insertId;
    }

    let parsed = null;
    try {
        parsed = extracted_data ? JSON.parse(extracted_data) : null;
    } catch (parseErr) {
        parsed = null;
    }
    const hasExtras = !!(parsed && ((parsed.itinerary_segments && parsed.itinerary_segments.length) || (parsed.expense_items && parsed.expense_items.length)));

    return { bookingId, hasExtras, replaced, replacedFile };
}

// Each reviewed item says what to do with it: the duplicate-aware review
// pages send action = "add" | "update:<id>" | "skip"; the plain ones send a
// checkbox, include = "on".
function itemAction(item) {
    if (item.action) {
        const match = /^update:(\d+)$/.exec(item.action);
        if (match) return { type: 'update', id: parseInt(match[1], 10) };
        return { type: item.action === 'add' ? 'add' : 'skip' };
    }
    return { type: item.include ? 'add' : 'skip' };
}

// Where a reviewed itinerary item's place is, when a Places suggestion was
// picked for its location on the review page (placesAutocomplete.js fills
// itinerary[i][location_lat|location_lng|location_place_id]). Null when none
// was picked or the location is blank: the day map looks those up later.
function itemCoords(item) {
    if (!item || !String(item.location || '').trim()) return null;
    return parseCoords({ lat: item.location_lat, lng: item.location_lng, place_id: item.location_place_id });
}

// Shared by the booking-extras review and the pasted-itinerary-plan review:
// save whichever extracted itinerary/expense items the user checked off.
// paidByUserId attributes any imported expense to whoever imported it - they
// can reassign it to another trip member afterward from the budget page.
// `origin` is { via, bookingId } (origins.js); an item that updates a saved
// one takes on the booking it now matches.
async function insertSelectedExtras(tripId, body, paidByUserId, { via = null, bookingId = null } = {}) {
    const itinerary = Object.values(body.itinerary || {});
    const expenses = Object.values(body.expenses || {});

    for (const item of itinerary) {
        const action = itemAction(item);
        if (action.type === 'skip') continue;
        const coords = itemCoords(item);
        const lat = coords ? coords.lat : null;
        const lng = coords ? coords.lng : null;
        const placeId = coords ? coords.place_id : null;
        const loc = item.location || null;
        if (action.type === 'update') {
            // As on the itinerary's edit form: a picked place replaces the
            // saved coordinates; otherwise they stay only while the location
            // text is unchanged. They come before location in SET because
            // MySQL assigns left to right, so "location <=> ?" sees the old text.
            await db.query(
                `UPDATE itinerary
                 SET lat = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN lat ELSE NULL END,
                     lng = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN lng ELSE NULL END,
                     place_id = CASE WHEN ? IS NOT NULL THEN ? WHEN location <=> ? THEN place_id ELSE NULL END,
                     time_locked = CASE WHEN start_time <=> ? THEN time_locked ELSE NULL END,
                     activity_type = ?, activity_name = ?, activity_date = ?, start_time = ?, location = ?, details = ?,
                     created_via = IF(? IS NULL, created_via, ?), booking_id = COALESCE(?, booking_id)
                 WHERE activity_id = ? AND trip_id = ?`,
                [lat, lat, loc, lng, lng, loc, lat, placeId, loc,
                    item.start_time || null,
                    item.activity_type, item.activity_name, item.activity_date || null, item.start_time || null, loc, item.details || null, bookingId, via, bookingId, action.id, tripId]
            );
            continue;
        }
        await db.query(
            "INSERT INTO itinerary (trip_id, activity_type, activity_name, activity_date, start_time, location, details, lat, lng, place_id, created_via, booking_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [tripId, item.activity_type, item.activity_name, item.activity_date || null, item.start_time || null, loc, item.details || null, lat, lng, placeId, via, bookingId]
        );
    }

    for (const item of expenses) {
        const action = itemAction(item);
        if (action.type === 'skip') continue;
        const currency = /^[A-Za-z]{3}$/.test((item.currency || '').trim()) ? item.currency.trim().toUpperCase() : 'USD';
        if (action.type === 'update') {
            // Who paid stays as it was: only what the document says changes.
            await db.query(
                "UPDATE expenses SET category = ?, amount = ?, currency = ?, description = ?, expense_date = COALESCE(?, expense_date), created_via = IF(? IS NULL, created_via, ?), booking_id = COALESCE(?, booking_id) WHERE expense_id = ? AND trip_id = ?",
                [item.category, parseFloat(item.amount) || 0, currency, item.description || null, item.expense_date || null, bookingId, via, bookingId, action.id, tripId]
            );
            continue;
        }
        await db.query(
            "INSERT INTO expenses (trip_id, category, amount, currency, paid_by_user_id, description, expense_date, created_via, booking_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [tripId, item.category, parseFloat(item.amount) || 0, currency, paidByUserId || null, item.description || null, item.expense_date || null, via, bookingId]
        );
    }
}

// Save whichever stops from a pasted plan the user ticked. A stop needs a
// place; a leave date that isn't after the arrival is dropped (open-ended).
// One the user chose to combine with a saved stop stretches that stop to
// cover both instead (see combineStops).
async function insertSelectedStops(tripId, body) {
    const isYmd = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
    for (const stop of Object.values(body.stops || {})) {
        const action = itemAction(stop);
        if (action.type === 'skip') continue;
        if (action.type === 'update') {
            const [rows] = await db.query("SELECT * FROM trip_stops WHERE stop_id = ? AND trip_id = ?", [action.id, tripId]);
            if (rows.length === 0) continue;
            const combined = combineStops(rows[0], {
                arrive_date: isYmd(stop.arrive_date) ? stop.arrive_date : null,
                leave_date: isYmd(stop.leave_date) ? stop.leave_date : null
            });
            await db.query(
                "UPDATE trip_stops SET arrive_date = ?, leave_date = ? WHERE stop_id = ? AND trip_id = ?",
                [combined.arrive_date, combined.leave_date, action.id, tripId]
            );
            continue;
        }
        const place = String(stop.place || '').trim().slice(0, 255);
        if (!place || /^(undefined|null)$/i.test(place)) continue;
        const arrive = isYmd(stop.arrive_date) ? stop.arrive_date : null;
        let leave = isYmd(stop.leave_date) ? stop.leave_date : null;
        if (arrive && leave && leave <= arrive) leave = null;
        await db.query(
            "INSERT INTO trip_stops (trip_id, place, arrive_date, leave_date) VALUES (?, ?, ?, ?)",
            [tripId, place, arrive, leave]
        );
    }
}

// Save whichever extracted packing-list items the user checked off, under
// ownerId (null for shared group gear, a user id for that member's own list).
async function insertSelectedPackingItems(tripId, body, ownerId = null) {
    const items = Object.values(body.items || {});

    for (const item of items) {
        if (!item.include) continue;
        if (!item.item_name || !item.item_name.trim()) continue;
        await db.query(
            "INSERT INTO packing_list (trip_id, item_name, user_id) VALUES (?, ?, ?)",
            [tripId, item.item_name.trim(), ownerId]
        );
    }
}

module.exports = { cleanConfirmation, itemCoords, insertBookingFromFields, insertSelectedExtras, insertSelectedPackingItems, insertSelectedStops };
