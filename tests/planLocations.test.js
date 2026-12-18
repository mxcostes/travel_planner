const test = require('node:test');
const assert = require('node:assert/strict');
const { tidySegmentLocations, PLAN_LOCATION_NOTES } = require('../controllers/planLocations');

test('tidySegmentLocations: keeps real places, trimmed', () => {
    const out = tidySegmentLocations([
        { activity_name: 'Lunch', location: '  Time Out Market,   Lisbon, ' },
        { activity_name: 'Walk', location: 'Alfama, Lisbon' }
    ]);
    assert.equal(out[0].location, 'Time Out Market, Lisbon');
    assert.equal(out[1].location, 'Alfama, Lisbon');
    assert.equal(out[0].activity_name, 'Lunch');
});

test('tidySegmentLocations: placeholders and blanks become null', () => {
    for (const bad of ['TBD', 'n/a', 'N/A', 'None', 'various locations', 'Multiple', '-', '??', '', '   ', undefined, null, 42]) {
        assert.equal(tidySegmentLocations([{ location: bad }])[0].location, null, String(bad));
    }
});

test('tidySegmentLocations: a place that merely contains a placeholder word stays', () => {
    assert.equal(tidySegmentLocations([{ location: 'None Such Cafe, Kyoto' }])[0].location, 'None Such Cafe, Kyoto');
});

test('tidySegmentLocations: fits the 255-character column', () => {
    assert.equal(tidySegmentLocations([{ location: 'x'.repeat(400) }])[0].location.length, 255);
});

test('PLAN_LOCATION_NOTES asks for a named place with its town, taken from the description', () => {
    assert.match(PLAN_LOCATION_NOTES, /description/);
    assert.match(PLAN_LOCATION_NOTES, /town/);
    assert.match(PLAN_LOCATION_NOTES, /Null only when/);
});
