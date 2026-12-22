const anthropic = require('../config/anthropic');
const { stopsFromNights } = require('./planStops');
const { withArrivalSegments } = require('./arrivalSegments');
const { isLodging, lodgingPlace } = require('./lodgingSegments');
const { withDetails } = require('./bookingDetails');
const { PLAN_LOCATION_NOTES, tidySegmentLocations } = require('./planLocations');

const EXTRACTION_TOOL = {
    name: 'extract_trip_document',
    description: 'Extract structured trip information from a travel booking document such as a hotel confirmation, flight itinerary, car rental agreement, or train/bus ticket.',
    input_schema: {
        type: 'object',
        properties: {
            booking: {
                type: 'object',
                description: 'The primary reservation this document confirms.',
                properties: {
                    accommodation_type: {
                        type: 'string',
                        enum: ['Transportation', 'Lodging', 'Activity', 'Food'],
                        description: 'Transportation covers flights, trains, buses, and car rentals. Lodging covers hotels and other stays.'
                    },
                    vendor_name: { type: 'string', description: 'Airline, hotel, rental company, or restaurant name' },
                    start_date: { type: 'string', description: 'YYYY-MM-DD check-in/departure date' },
                    end_date: { type: ['string', 'null'], description: 'YYYY-MM-DD check-out/return date, null if one-way or not applicable' },
                    location: { type: ['string', 'null'], description: 'Primary location, e.g. hotel address or airport. For Lodging, always the property address (city at least) here.' },
                    start_location: { type: ['string', 'null'] },
                    end_location: { type: ['string', 'null'] },
                    confirmation_number: { type: ['string', 'null'] },
                    booking_link: { type: ['string', 'null'], description: 'A URL to manage the booking, if present in the document' },
                    start_time: { type: ['string', 'null'], description: 'Not for Lodging. HH:MM 24-hour local time it starts: departure of the first flight/train/bus leg, car pick-up, or the reservation time' },
                    end_time: { type: ['string', 'null'], description: 'Not for Lodging. HH:MM 24-hour local time it ends: arrival of the last leg, car return, or the stated finish time. Use the local time at that place.' },
                    travel_number: { type: ['string', 'null'], description: 'Transportation only: flight or train number(s) as printed, e.g. "TP 216" or "AA 100 / AA 2301"' },
                    phone: { type: ['string', 'null'], description: 'Phone number to reach the hotel, restaurant or company about this booking' },
                    notes: { type: ['string', 'null'], description: 'Other details from the document the traveller would want to look up, one per line, short: travellers or guests, seats, cabin or room type, terminal or gate, baggage allowance, what is included, check-in instructions, cancellation deadline, total price. Never payment card, passport or ID numbers.' },
                    check_in_time: { type: ['string', 'null'], description: 'Lodging only: HH:MM 24-hour check-in time, if stated' },
                    check_out_time: { type: ['string', 'null'], description: 'Lodging only: HH:MM 24-hour check-out time, if stated' }
                },
                required: ['accommodation_type', 'vendor_name', 'start_date']
            },
            itinerary_segments: {
                type: 'array',
                description: 'Individual dated legs/activities described in the document (e.g. each flight leg), offered to the user afterward to add to their itinerary. A flight/train/bus leg is ONE segment at its departure (date, time, departure airport/station as location), with its arrival in the arrival_* fields - do not add a separate arrival segment.',
                items: {
                    type: 'object',
                    properties: {
                        activity_type: { type: 'string', enum: ['Travel', 'Activity', 'Food'] },
                        activity_name: { type: 'string' },
                        activity_date: { type: 'string', description: 'YYYY-MM-DD (departure date for a travel leg)' },
                        start_time: { type: ['string', 'null'], description: 'HH:MM 24-hour (departure time for a travel leg)' },
                        location: { type: ['string', 'null'] },
                        details: { type: ['string', 'null'] },
                        arrival_date: { type: ['string', 'null'], description: 'Travel legs only: YYYY-MM-DD local arrival date' },
                        arrival_time: { type: ['string', 'null'], description: 'Travel legs only: HH:MM 24-hour local arrival time' },
                        arrival_location: { type: ['string', 'null'], description: 'Travel legs only: arrival city and airport/station, e.g. "Lisbon (LIS)"' }
                    },
                    required: ['activity_type', 'activity_name', 'activity_date']
                }
            },
            expense_items: {
                type: 'array',
                description: 'Individual cost line-items broken out in the document, offered to the user afterward to add to their expenses.',
                items: {
                    type: 'object',
                    properties: {
                        category: { type: 'string', enum: ['Transportation', 'Lodging', 'Food', 'Activities', 'Miscellaneous'] },
                        amount: { type: 'number' },
                        currency: { type: ['string', 'null'], description: '3-letter ISO 4217 currency code, e.g. USD, EUR, JPY. Null if not stated (assume USD).' },
                        description: { type: ['string', 'null'] },
                        expense_date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }
                    },
                    required: ['category', 'amount']
                }
            }
        },
        required: ['booking']
    }
};

async function runExtraction(content) {
    const response = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
        max_tokens: 4096,
        tools: [EXTRACTION_TOOL],
        tool_choice: { type: 'tool', name: 'extract_trip_document' },
        messages: [{ role: 'user', content }]
    });

    const toolUse = response.content.find((block) => block.type === 'tool_use');
    if (!toolUse) {
        throw new Error('Extraction did not return structured data');
    }
    return normalizeExtraction(toolUse.input);
}

// The trip it's scanned from, when known, so a date without a year is read
// as the one in the trip.
function tripHint(trip) {
    const ymd = (value) => {
        if (value instanceof Date && !isNaN(value)) {
            return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
        }
        const text = String(value || '').slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
    };
    const start = trip && ymd(trip.start_date);
    const end = trip && ymd(trip.end_date);
    return start && end
        ? ` This booking is for a trip from ${start} to ${end}: when the document leaves out the year, use the year that puts the dates in that trip.`
        : '';
}

async function extractBookingFromPdf(pdfBuffer, trip = null) {
    return runExtraction([
        {
            type: 'document',
            source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: pdfBuffer.toString('base64')
            }
        },
        {
            type: 'text',
            text: 'Extract the booking, itinerary, and expense information from this travel document. If a field is not present, omit it or use null rather than guessing.' + tripHint(trip)
        }
    ]);
}

// Forwarded emails don't always include a PDF - the confirmation is often
// just in the email body itself.
async function extractBookingFromText(emailText) {
    return runExtraction([
        {
            type: 'text',
            text: `Extract the booking, itinerary, and expense information from this forwarded email. If a field is not present, omit it or use null rather than guessing.\n\n---\n\n${emailText}`
        }
    ]);
}

// The model doesn't reliably return { booking, itinerary_segments,
// expense_items } at the top level as declared - it sometimes wraps the
// whole thing in an extra, unpredictably-named key, occasionally without
// even nesting a "booking" key inside that wrapper. Rather than guess at
// wrapper names, search the returned tree for objects/arrays that have the
// actual leaf fields we care about.
function findObjectWithKeys(node, requiredKeys, depth = 0) {
    if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 4) {
        return null;
    }
    if (requiredKeys.every((key) => key in node)) {
        return node;
    }
    for (const value of Object.values(node)) {
        const found = findObjectWithKeys(value, requiredKeys, depth + 1);
        if (found) return found;
    }
    return null;
}

function findArrayOfShape(node, requiredKeys, depth = 0) {
    // The model sometimes sends a field's value as a JSON string instead of
    // the array/object itself; read through that.
    if (typeof node === 'string' && /^\s*[\[{]/.test(node)) {
        try { node = JSON.parse(node); } catch (e) { return null; }
    }
    if (!node || typeof node !== 'object' || depth > 4) {
        return null;
    }
    if (Array.isArray(node) && node.length > 0 && requiredKeys.every((key) => key in node[0])) {
        return node;
    }
    for (const value of Object.values(node)) {
        const found = findArrayOfShape(value, requiredKeys, depth + 1);
        if (found) return found;
    }
    return null;
}

function normalizeExtraction(raw) {
    const booking = findObjectWithKeys(raw, ['accommodation_type', 'vendor_name']) || {};
    // A stay's address sometimes comes back as start/end location; the review
    // form and the trip plan read it from location.
    if (isLodging(booking) && !booking.location && lodgingPlace(booking)) booking.location = lodgingPlace(booking);
    // Each travel leg's arrival is offered as its own itinerary item.
    const itinerary_segments = withArrivalSegments(findArrayOfShape(raw, ['activity_type', 'activity_date']) || []);
    const expense_items = findArrayOfShape(raw, ['category', 'amount']) || [];
    return { booking: withDetails(booking, itinerary_segments), itinerary_segments, expense_items };
}

// A pasted trip plan (e.g. drafted in a separate chat) has no single
// "booking" - it's just a list of dated activities, possibly across many
// days, so this uses its own tool schema rather than EXTRACTION_TOOL.
const PLAN_EXTRACTION_TOOL = {
    name: 'extract_itinerary_plan',
    description: 'Extract individual dated activities, and any cost estimates, from a free-form travel itinerary or day-by-day trip plan.',
    input_schema: {
        type: 'object',
        properties: {
            // Listed first so the model settles which content belongs to
            // which date before it writes out the activities.
            nights: {
                type: 'array',
                description: 'One entry per date the plan covers, in date order: the town or city where the traveller sleeps that night. Fill this in before the activities, and give each activity the same date it has here.',
                items: {
                    type: 'object',
                    properties: {
                        date: { type: 'string', description: 'YYYY-MM-DD' },
                        place: { type: ['string', 'null'], description: 'Town or city name, e.g. "Kyoto". On a travel day, the place they end the day in. Null when they spend the night in transit (e.g. an overnight flight) or the plan gives no clue.' }
                    },
                    required: ['date', 'place']
                }
            },
            itinerary_segments: {
                type: 'array',
                description: 'Every individual dated activity/stop described in the plan, offered to the user afterward to add to their itinerary.',
                items: {
                    type: 'object',
                    properties: {
                        activity_type: { type: 'string', enum: ['Travel', 'Activity', 'Food'] },
                        activity_name: { type: 'string' },
                        activity_date: { type: 'string', description: 'YYYY-MM-DD' },
                        start_time: { type: ['string', 'null'], description: 'HH:MM 24-hour' },
                        location: { type: ['string', 'null'], description: PLAN_LOCATION_NOTES },
                        details: { type: ['string', 'null'] }
                    },
                    required: ['activity_type', 'activity_name', 'activity_date']
                }
            },
            expense_items: {
                type: 'array',
                description: 'Any cost estimates broken out in the plan, offered to the user afterward to add to their expenses.',
                items: {
                    type: 'object',
                    properties: {
                        category: { type: 'string', enum: ['Transportation', 'Lodging', 'Food', 'Activities', 'Miscellaneous'] },
                        amount: { type: 'number' },
                        currency: { type: ['string', 'null'], description: "3-letter ISO 4217 currency code, e.g. USD, EUR, JPY. If not stated, the traveller's home currency (from where the trip starts); null only if there is no clue." },
                        description: { type: ['string', 'null'] },
                        expense_date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }
                    },
                    required: ['category', 'amount']
                }
            }
        },
        required: ['nights', 'itinerary_segments']
    }
};

const PLAN_LAYOUT_NOTES = `Plans are often copied out of a calendar or spreadsheet grid, which flattens the layout: a whole week's day headers can come first (e.g. "Sun 25 / Mon 26 / ... / Sat May 1"), followed by each of those days' contents in the same order, separated by blank lines, with each day's block often starting or ending with the town for that day. When you see that, pair each block with its day in order rather than putting everything on the last header. A line like "Tokyo/Kyoto" marks a travel day from the first town to the second. Months may only be written when they change, so carry the month forward (and over to the next month when the day number drops).`;

/**
 * @param planText  the pasted plan
 * @param context   { tripName, startDate, endDate, home } from the trip, all optional;
 *                  dates as YYYY-MM-DD
 */
async function extractItineraryFromPlanText(planText, context = {}) {
    const tripLines = [];
    if (context.tripName) tripLines.push(`Trip name: ${context.tripName}`);
    if (context.startDate && context.endDate) {
        tripLines.push(`Trip dates: ${context.startDate} to ${context.endDate}. Every date you give must fall in this range: use it to work out the year and month when the plan leaves them out.`);
    }
    if (context.home) tripLines.push(`The traveller starts from (home): ${context.home}`);
    const tripContext = tripLines.length ? `About this trip:\n${tripLines.join('\n')}\n\n` : '';

    const response = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
        max_tokens: 8192,
        tools: [PLAN_EXTRACTION_TOOL],
        tool_choice: { type: 'tool', name: 'extract_itinerary_plan' },
        messages: [{
            role: 'user',
            content: `${tripContext}Read this trip plan. First work out, for every date it covers, where the traveller sleeps that night. Then extract every individual dated activity as itinerary segments (flights, trains, ferries and other journeys as "Travel"), and any cost estimates as expense items. When one line lists distinct places to visit in turn (e.g. "Morning: Belém Tower, then Jerónimos Monastery"), give each its own segment. If a year isn't stated, infer it from the trip dates above or other context.\n\nGive every activity a location: read its name and description for the place it happens at - a venue, restaurant, landmark or neighbourhood mentioned in passing counts - and add the town it is in, using the nights above when the plan doesn't say. Only times, costs and other details should be left null when the plan doesn't state them; don't invent those.\n\n${PLAN_LAYOUT_NOTES}\n\n---\n\n${planText}`
        }]
    });

    const toolUse = response.content.find((block) => block.type === 'tool_use');
    if (!toolUse) {
        throw new Error('Extraction did not return structured data');
    }
    const nights = findArrayOfShape(toolUse.input, ['date', 'place']) || [];
    return {
        itinerary_segments: tidySegmentLocations(findArrayOfShape(toolUse.input, ['activity_type', 'activity_date']) || []),
        expense_items: findArrayOfShape(toolUse.input, ['category', 'amount']) || [],
        stops: stopsFromNights(nights, context.home)
    };
}

// A pasted packing list (e.g. suggested by an AI assistant) is just a flat
// list of items - no dates or categories to preserve.
const PACKING_LIST_EXTRACTION_TOOL = {
    name: 'extract_packing_list',
    description: 'Extract individual packing list items from free-form text, such as a packing list suggested by an AI assistant or drafted in notes.',
    input_schema: {
        type: 'object',
        properties: {
            items: {
                type: 'array',
                description: 'Every individual item to pack, one per entry. Items grouped together on one line or bullet (e.g. "chargers, adapter, headphones") are split into separate entries.',
                items: {
                    type: 'object',
                    properties: {
                        item_name: { type: 'string' }
                    },
                    required: ['item_name']
                }
            }
        },
        required: ['items']
    }
};

async function extractPackingListFromText(listText) {
    const response = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
        max_tokens: 4096, // a long list must not be cut off partway
        tools: [PACKING_LIST_EXTRACTION_TOOL],
        tool_choice: { type: 'tool', name: 'extract_packing_list' },
        messages: [{
            role: 'user',
            content: `Extract every individual packing list item from this text as a flat list, one per item. Split out items grouped together on one line. Drop section headings and any non-item commentary.\n\n---\n\n${listText}`
        }]
    });

    const toolUse = response.content.find((block) => block.type === 'tool_use');
    if (!toolUse) {
        throw new Error('Extraction did not return structured data');
    }
    return findArrayOfShape(toolUse.input, ['item_name']) || [];
}

// A receipt (photo or PDF) is just one expense - no itinerary, no separate
// "booking" object, so this uses its own minimal tool schema.
const RECEIPT_EXTRACTION_TOOL = {
    name: 'extract_receipt',
    description: 'Extract expense information from a photo or PDF of a purchase receipt.',
    input_schema: {
        type: 'object',
        properties: {
            category: { type: 'string', enum: ['Transportation', 'Lodging', 'Food', 'Activities', 'Miscellaneous'] },
            amount: { type: 'number', description: 'The total amount paid, as shown on the receipt.' },
            currency: { type: ['string', 'null'], description: '3-letter ISO 4217 currency code, e.g. USD, EUR, JPY, inferred from a symbol or code on the receipt. Null if not stated (assume USD).' },
            description: { type: ['string', 'null'], description: 'A short description, e.g. the vendor/merchant name or what was purchased.' },
            expense_date: { type: ['string', 'null'], description: 'YYYY-MM-DD date of the purchase.' }
        },
        required: ['category', 'amount']
    }
};

async function extractExpenseFromReceipt(fileBuffer, mimeType) {
    const isPdf = mimeType === 'application/pdf';
    const response = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
        max_tokens: 1024,
        tools: [RECEIPT_EXTRACTION_TOOL],
        tool_choice: { type: 'tool', name: 'extract_receipt' },
        messages: [{
            role: 'user',
            content: [
                {
                    type: isPdf ? 'document' : 'image',
                    source: { type: 'base64', media_type: mimeType, data: fileBuffer.toString('base64') }
                },
                {
                    type: 'text',
                    text: 'Extract the expense information from this receipt: category, total amount, currency, a short description (vendor name or what was purchased), and the purchase date. If a field is not present, omit it or use null rather than guessing.'
                }
            ]
        }]
    });

    const toolUse = response.content.find((block) => block.type === 'tool_use');
    if (!toolUse) {
        throw new Error('Extraction did not return structured data');
    }
    return findObjectWithKeys(toolUse.input, ['category', 'amount']) || toolUse.input;
}

module.exports = { extractBookingFromPdf, extractBookingFromText, extractItineraryFromPlanText, extractPackingListFromText, extractExpenseFromReceipt };
