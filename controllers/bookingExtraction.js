const anthropic = require('../config/anthropic');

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
                    location: { type: ['string', 'null'], description: 'Primary location, e.g. hotel address or airport' },
                    start_location: { type: ['string', 'null'] },
                    end_location: { type: ['string', 'null'] },
                    confirmation_number: { type: ['string', 'null'] },
                    booking_link: { type: ['string', 'null'], description: 'A URL to manage the booking, if present in the document' }
                },
                required: ['accommodation_type', 'vendor_name', 'start_date']
            },
            itinerary_segments: {
                type: 'array',
                description: 'Individual dated legs/activities described in the document (e.g. each flight leg), offered to the user afterward to add to their itinerary.',
                items: {
                    type: 'object',
                    properties: {
                        activity_type: { type: 'string', enum: ['Travel', 'Activity', 'Food'] },
                        activity_name: { type: 'string' },
                        activity_date: { type: 'string', description: 'YYYY-MM-DD' },
                        start_time: { type: ['string', 'null'], description: 'HH:MM 24-hour' },
                        location: { type: ['string', 'null'] },
                        details: { type: ['string', 'null'] }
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
        max_tokens: 2048,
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

async function extractBookingFromPdf(pdfBuffer) {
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
            text: 'Extract the booking, itinerary, and expense information from this travel document. If a field is not present, omit it or use null rather than guessing.'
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
    const itinerary_segments = findArrayOfShape(raw, ['activity_type', 'activity_date']) || [];
    const expense_items = findArrayOfShape(raw, ['category', 'amount']) || [];
    return { booking, itinerary_segments, expense_items };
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
                        location: { type: ['string', 'null'] },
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
                        currency: { type: ['string', 'null'], description: '3-letter ISO 4217 currency code, e.g. USD, EUR, JPY. Null if not stated (assume USD).' },
                        description: { type: ['string', 'null'] },
                        expense_date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }
                    },
                    required: ['category', 'amount']
                }
            }
        },
        required: ['itinerary_segments']
    }
};

async function extractItineraryFromPlanText(planText) {
    const response = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
        max_tokens: 4096,
        tools: [PLAN_EXTRACTION_TOOL],
        tool_choice: { type: 'tool', name: 'extract_itinerary_plan' },
        messages: [{
            role: 'user',
            content: `Extract every individual dated activity from this trip plan as itinerary segments, and any cost estimates as expense items. If a year isn't stated, infer it from context such as other dates in the plan. If a field is not present, omit it or use null rather than guessing.\n\n---\n\n${planText}`
        }]
    });

    const toolUse = response.content.find((block) => block.type === 'tool_use');
    if (!toolUse) {
        throw new Error('Extraction did not return structured data');
    }
    return {
        itinerary_segments: findArrayOfShape(toolUse.input, ['activity_type', 'activity_date']) || [],
        expense_items: findArrayOfShape(toolUse.input, ['category', 'amount']) || []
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
        max_tokens: 2048,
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
