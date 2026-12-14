const db = require('../config/db');

// Shared by the normal "scan a booking's PDF" flow and the email-import flow:
// insert a reviewed/confirmed booking, and report whether its extracted_data
// has itinerary/expense items worth offering the user next.
async function insertBookingFromFields(tripId, fields) {
    let { accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, file_name, original_name, extracted_data } = fields;

    if (!end_date || end_date.trim() === '') {
        end_date = null;
    }

    const sql = `
        INSERT INTO bookings
        (trip_id, accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, file_name, original_name, extracted_data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const [result] = await db.query(sql, [tripId, accommodation_type, vendor_name, start_date, end_date, location, start_location, end_location, booking_link, file_name || null, original_name || null, extracted_data || null]);

    let parsed = null;
    try {
        parsed = extracted_data ? JSON.parse(extracted_data) : null;
    } catch (parseErr) {
        parsed = null;
    }
    const hasExtras = !!(parsed && ((parsed.itinerary_segments && parsed.itinerary_segments.length) || (parsed.expense_items && parsed.expense_items.length)));

    return { bookingId: result.insertId, hasExtras };
}

// Shared by the booking-extras review and the pasted-itinerary-plan review:
// save whichever extracted itinerary/expense items the user checked off.
// paidByUserId attributes any imported expense to whoever imported it - they
// can reassign it to another trip member afterward from the budget page.
async function insertSelectedExtras(tripId, body, paidByUserId) {
    const itinerary = Object.values(body.itinerary || {});
    const expenses = Object.values(body.expenses || {});

    for (const item of itinerary) {
        if (!item.include) continue;
        await db.query(
            "INSERT INTO itinerary (trip_id, activity_type, activity_name, activity_date, start_time, location, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [tripId, item.activity_type, item.activity_name, item.activity_date || null, item.start_time || null, item.location || null, item.details || null]
        );
    }

    for (const item of expenses) {
        if (!item.include) continue;
        const currency = /^[A-Za-z]{3}$/.test((item.currency || '').trim()) ? item.currency.trim().toUpperCase() : 'USD';
        await db.query(
            "INSERT INTO expenses (trip_id, category, amount, currency, paid_by_user_id, description, expense_date) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [tripId, item.category, parseFloat(item.amount) || 0, currency, paidByUserId || null, item.description || null, item.expense_date || null]
        );
    }
}

// Save whichever stops from a pasted plan the user ticked. A stop needs a
// place; a leave date that isn't after the arrival is dropped (open-ended).
async function insertSelectedStops(tripId, body) {
    const isYmd = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
    for (const stop of Object.values(body.stops || {})) {
        if (!stop.include) continue;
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

// Save whichever extracted packing-list items the user checked off.
async function insertSelectedPackingItems(tripId, body) {
    const items = Object.values(body.items || {});

    for (const item of items) {
        if (!item.include) continue;
        if (!item.item_name || !item.item_name.trim()) continue;
        await db.query(
            "INSERT INTO packing_list (trip_id, item_name) VALUES (?, ?)",
            [tripId, item.item_name.trim()]
        );
    }
}

module.exports = { insertBookingFromFields, insertSelectedExtras, insertSelectedPackingItems, insertSelectedStops };
