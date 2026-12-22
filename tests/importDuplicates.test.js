const test = require('node:test');
const assert = require('node:assert/strict');
const {
    findBookingDuplicates, matchItinerary, matchExpenses, markPackedAlready,
    vendorsSimilar, flightNumbers, normalizeConfirmation
} = require('../controllers/importDuplicates');

const savedFlight = {
    booking_id: 7,
    accommodation_type: 'Transportation',
    vendor_name: 'Air Canada',
    start_date: new Date(2027, 2, 3),
    end_date: null,
    start_location: 'YYZ',
    end_location: 'FCO',
    extracted_data: { booking: { confirmation_number: 'ab3-x9q' } }
};

test('same confirmation number is a strong match, even with changed details', () => {
    const [match] = findBookingDuplicates({
        accommodation_type: 'Transportation', vendor_name: 'Air Canada',
        start_date: '2027-03-04', confirmation_number: 'AB3X9Q', start_location: 'YYZ', end_location: 'FCO'
    }, [savedFlight]);
    assert.equal(match.strength, 'strong');
    assert.equal(match.booking.booking_id, 7);
    const startDate = match.diff.find(d => d.field === 'start_date');
    assert.deepEqual([startDate.saved, startDate.incoming, startDate.changed], ['2027-03-03', '2027-03-04', true]);
    assert.equal(match.identical, false);
});

test('different confirmation numbers are different bookings', () => {
    const matches = findBookingDuplicates({
        accommodation_type: 'Transportation', vendor_name: 'Air Canada', start_date: '2027-03-03', confirmation_number: 'ZZZ999'
    }, [savedFlight]);
    assert.equal(matches.length, 0);
});

test('without confirmation numbers, same vendor and close dates is a likely match', () => {
    const saved = { booking_id: 1, accommodation_type: 'Lodging', vendor_name: 'UNA Hotels Capotaormina', start_date: '2027-03-10', end_date: '2027-03-14' };
    const [match] = findBookingDuplicates({ accommodation_type: 'Lodging', vendor_name: 'Capotaormina', start_date: '2027-03-11', end_date: '2027-03-15' }, [saved]);
    assert.equal(match.strength, 'likely');

    assert.equal(findBookingDuplicates({ accommodation_type: 'Lodging', vendor_name: 'Capotaormina', start_date: '2027-04-20' }, [saved]).length, 0);
    assert.equal(findBookingDuplicates({ accommodation_type: 'Food', vendor_name: 'Capotaormina', start_date: '2027-03-11' }, [saved]).length, 0);
});

test('an unchanged re-send is flagged identical', () => {
    const [match] = findBookingDuplicates({
        accommodation_type: 'Transportation', vendor_name: 'Air Canada', start_date: '2027-03-03',
        start_location: 'YYZ', end_location: 'FCO', confirmation_number: 'AB3-X9Q'
    }, [savedFlight]);
    assert.equal(match.identical, true);
});

test('vendor names ignore generic business words', () => {
    assert.ok(vendorsSimilar('Air Canada', 'AIR CANADA'));
    assert.ok(vendorsSimilar('Courtyard by Marriott', 'Marriott'));
    assert.ok(!vendorsSimilar('Air Canada', 'Air France'));
});

test('flight numbers and confirmation codes are normalized', () => {
    assert.deepEqual([...flightNumbers('AC 0870 Toronto to Rome', 'then U21234')], ['AC870', 'U21234']);
    assert.deepEqual([...flightNumbers('Dinner at 9 with friends')], []);
    assert.equal(normalizeConfirmation(' ab-12 3 '), 'AB123');
    assert.equal(normalizeConfirmation('x1'), '');
});

test('a rescheduled flight matches its saved itinerary entry and shows the new time', () => {
    const existing = [
        { activity_id: 3, activity_type: 'Travel', activity_name: 'Flight AC870 Toronto → Rome', activity_date: new Date(2027, 2, 3), start_time: '18:05:00' },
        { activity_id: 4, activity_type: 'Activity', activity_name: 'Colosseum tour', activity_date: '2027-03-05', start_time: '09:00:00' }
    ];
    const [flight, tour, other] = matchItinerary([
        { activity_type: 'Travel', activity_name: 'AC 870 YYZ-FCO', activity_date: '2027-03-03', start_time: '21:40' },
        { activity_type: 'Activity', activity_name: 'Colosseum Tour', activity_date: '2027-03-05', start_time: '09:00' },
        { activity_type: 'Food', activity_name: 'Dinner', activity_date: '2027-03-05' }
    ], existing);

    assert.equal(flight.row.activity_id, 3);
    assert.equal(flight.strength, 'strong');
    const time = flight.diff.find(d => d.field === 'start_time');
    assert.deepEqual([time.saved, time.incoming, time.changed], ['18:05', '21:40', true]);

    assert.equal(tour.row.activity_id, 4);
    assert.equal(tour.identical, true);
    assert.equal(other, null);
});

test('one saved entry is only offered to one incoming entry', () => {
    const existing = [{ activity_id: 1, activity_name: 'Museum', activity_date: '2027-03-05' }];
    const result = matchItinerary([
        { activity_name: 'Museum', activity_date: '2027-03-05' },
        { activity_name: 'Museum', activity_date: '2027-03-05' }
    ], existing);
    assert.equal(result.filter(Boolean).length, 1);
});

test('expenses: same amount is a duplicate, same description with a new amount is an update', () => {
    const existing = [{ expense_id: 9, category: 'Transportation', amount: '842.10', currency: 'CAD', description: 'Air Canada fare', expense_date: '2027-01-15' }];
    const [dup] = matchExpenses([{ category: 'Transportation', amount: 842.1, currency: 'CAD', description: 'Fare', expense_date: '2027-01-15' }], existing);
    assert.equal(dup.strength, 'strong');

    const [changed] = matchExpenses([{ category: 'Transportation', amount: 910, currency: 'CAD', description: 'Air Canada fare', expense_date: '2027-01-16' }], existing);
    assert.equal(changed.strength, 'likely');
    assert.ok(changed.diff.find(d => d.field === 'amount').changed);

    const [none] = matchExpenses([{ category: 'Food', amount: 842.1, currency: 'CAD', expense_date: '2027-01-15' }], existing);
    assert.equal(none, null);
});

test('packing items already on the list are marked', () => {
    const items = markPackedAlready([{ item_name: 'Phone chargers' }, { item_name: 'Sunscreen' }], [{ item_name: 'phone charger', user_id: null }]);
    assert.deepEqual(items.map(i => i.already), ['group', null]);
});

test("a packing item on both lists is said to be on the member's own", () => {
    const rows = [{ item_name: 'Towel', user_id: 7 }, { item_name: 'towels', user_id: null }];
    assert.equal(markPackedAlready([{ item_name: 'Towel' }], rows)[0].already, 'mine');
});

test('an item twice in one import is marked the second time', () => {
    const items = markPackedAlready([{ item_name: 'Socks' }, { item_name: 'socks' }, { item_name: 'Sock' }]);
    assert.deepEqual(items.map(i => i.already), [null, 'repeat', 'repeat']);
});

test('packing names with no letters to compare are never called repeats', () => {
    const items = markPackedAlready([{ item_name: '\u5145\u96fb\u5668' }, { item_name: '\u50d8' }], [{ item_name: '\u6c34' }]);
    assert.deepEqual(items.map(i => i.already), [null, null]);
});

const { matchStops, findStopDuplicate, combineStops } = require('../controllers/importDuplicates');
const rome = { stop_id: 4, place: 'Rome, Italy', arrive_date: '2027-03-03', leave_date: '2027-03-06' };

test('the same town on overlapping or back-to-back dates is a duplicate stop', () => {
    const overlap = findStopDuplicate({ place: 'Rome', arrive_date: '2027-03-05', leave_date: '2027-03-08' }, [rome]);
    assert.equal(overlap.row.stop_id, 4);
    assert.deepEqual(overlap.combined, { place: 'Rome, Italy', arrive_date: '2027-03-03', leave_date: '2027-03-08' });
    assert.equal(overlap.identical, false);

    const nextNight = findStopDuplicate({ place: 'Rome', arrive_date: '2027-03-06', leave_date: null }, [rome]);
    assert.deepEqual(nextNight.combined, { place: 'Rome, Italy', arrive_date: '2027-03-03', leave_date: null });
});

test('a stop inside a saved one adds nothing', () => {
    const inside = findStopDuplicate({ place: 'rome', arrive_date: '2027-03-04', leave_date: '2027-03-05' }, [rome]);
    assert.equal(inside.identical, true);
});

test('a different town, or the same town on another visit, is not a duplicate', () => {
    assert.equal(findStopDuplicate({ place: 'Florence', arrive_date: '2027-03-04' }, [rome]), null);
    assert.equal(findStopDuplicate({ place: 'Rome', arrive_date: '2027-03-12', leave_date: '2027-03-14' }, [rome]), null);
    assert.equal(findStopDuplicate({ place: 'Rome' }, [rome]), null);
    assert.ok(findStopDuplicate({ place: 'Rome' }, [{ stop_id: 9, place: 'Rome' }]));
});

test('combining keeps the saved place and spans both stays', () => {
    assert.deepEqual(
        combineStops({ place: 'Kyoto', arrive_date: new Date(2027, 3, 27), leave_date: new Date(2027, 3, 29) }, { arrive_date: '2027-04-25', leave_date: '2027-04-28' }),
        { place: 'Kyoto', arrive_date: '2027-04-25', leave_date: '2027-04-29' }
    );
    assert.equal(matchStops([{ place: 'Kyoto', arrive_date: '2027-04-25' }], []).length, 1);
});

test('the same charge filed under another category still matches', () => {
    const saved = [{ expense_id: 3, category: 'Miscellaneous', amount: '25.00', currency: 'EUR', description: 'Taxi to hotel', expense_date: '2027-03-03' }];
    const [match] = matchExpenses([{ category: 'Transportation', amount: 25, currency: 'EUR', description: 'Taxi to the hotel', expense_date: '2027-03-03' }], saved);
    assert.equal(match.row.expense_id, 3);
    assert.ok(match.diff.find(d => d.field === 'category').changed);

    const [otherDay] = matchExpenses([{ category: 'Transportation', amount: 25, currency: 'EUR', description: 'Taxi to hotel', expense_date: '2027-03-04' }], saved);
    assert.equal(otherDay, null);
    const [otherThing] = matchExpenses([{ category: 'Food', amount: 25, currency: 'EUR', description: 'Lunch', expense_date: '2027-03-03' }], saved);
    assert.equal(otherThing, null);
});

test('a saved confirmation_number column wins over the one in extracted_data', () => {
    const { confirmationOf } = require('../controllers/importDuplicates');
    assert.equal(confirmationOf({ confirmation_number: ' QQ1234 ', extracted_data: { booking: { confirmation_number: 'OLD999' } } }), 'QQ1234');
    assert.equal(confirmationOf({ confirmation_number: null, extracted_data: '{"booking":{"confirmation_number":"OLD999"}}' }), 'OLD999');
});
