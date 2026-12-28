const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutCosts, keepCosts } = require('../controllers/costNotes');

test('lines about money are left out, however they are written', () => {
    for (const line of ['Total price: 480 EUR', '€96 paid', 'USD 1,184.40', '$20 city tax at check-in', 'Fare 212.50', '150 euros deposit',
        'Total: 480', 'Balance due: 60', '1 200 kr', 'eur 35 per bag', '£40']) {
        const seen = withoutCosts({ notes: `Seats 22A, 22B\n${line}` });
        assert.equal(seen.notes, 'Seats 22A, 22B', line);
        assert.equal(seen.costsHidden, true, line);
    }
});

test('other details stay', () => {
    const notes = ['Seats 22A, 22B', 'Terminal 2, gate 14', 'Total guests: 2', 'Free cancellation until Mar 5', 'Flight TP 216', 'Breakfast included',
        'Bags: 1 x 23 kg', 'Check-in from 15:00'].join('\n');
    assert.deepEqual(withoutCosts({ booking_id: 1, notes }), { booking_id: 1, notes, costsHidden: false });
    assert.deepEqual(withoutCosts({ notes: null }), { notes: null, costsHidden: false });
});

test('saving puts back the lines that were hidden', () => {
    const saved = 'Seats 22A\r\nTotal price: 480 EUR';
    assert.equal(keepCosts('Seats 23A', saved), 'Seats 23A\nTotal price: 480 EUR');
    assert.equal(keepCosts(null, saved), 'Total price: 480 EUR');
    assert.equal(keepCosts('Total price: 480 EUR', saved), 'Total price: 480 EUR');
    assert.equal(keepCosts(null, 'Seats 22A'), null);
});
