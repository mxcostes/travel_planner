const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanConfirmation, itemCoords } = require('../controllers/bookingSave');

test('cleanConfirmation trims, caps at 100 characters, and blanks to null', () => {
    assert.equal(cleanConfirmation('  AB3-X9Q '), 'AB3-X9Q');
    assert.equal(cleanConfirmation(''), null);
    assert.equal(cleanConfirmation('   '), null);
    assert.equal(cleanConfirmation(undefined), null);
    assert.equal(cleanConfirmation('x'.repeat(150)).length, 100);
});

test('itemCoords: a picked place on the import review, or null', () => {
    assert.deepEqual(
        itemCoords({ location: 'Pena Palace, Sintra', location_lat: '38.7876', location_lng: '-9.3906', location_place_id: 'ChIJabc_123' }),
        { lat: 38.7876, lng: -9.3906, place_id: 'ChIJabc_123' }
    );
    // Nothing picked (the fields stay blank) or a blank location: none.
    assert.equal(itemCoords({ location: 'Pena Palace', location_lat: '', location_lng: '' }), null);
    assert.equal(itemCoords({ location: '  ', location_lat: '38.7', location_lng: '-9.3' }), null);
    assert.equal(itemCoords({ location: 'X', location_lat: '200', location_lng: '0' }), null);
    assert.equal(itemCoords(undefined), null);
});
