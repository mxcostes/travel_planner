const test = require('node:test');
const assert = require('node:assert/strict');
const { money, expenseRows, expenseTotals } = require('../controllers/expensesView');

const expenses = [
    { expense_id: 3, category: 'Food', amount: '38.50', currency: 'USD', description: 'Airport dinner', expense_date: '2026-11-12', paid_by_username: 'robin' },
    { expense_id: 2, category: 'Lodging', amount: '540.00', currency: 'EUR', description: null, expense_date: new Date(2026, 10, 4), paid_by_username: null },
    { expense_id: 1, category: 'Food', amount: '1200.00', currency: 'EUR', description: 'Feast', expense_date: '2026-11-04', paid_by_username: 'maya' }
];

test('money groups thousands and uses the decimals a currency has', () => {
    assert.equal(money('1184.4', 'USD'), '1,184.40 USD');
    assert.equal(money(5000, 'JPY'), '5,000 JPY');
    assert.equal(money(50.5, 'JPY'), '50.50 JPY');
    assert.equal(money(null, 'nonsense'), '0.00 nonsense');
});

test('rows name an expense by its description, or its category', () => {
    assert.deepEqual(expenseRows(expenses).map((r) => [r.ymd, r.date, r.name, r.facts, r.amount]), [
        ['2026-11-12', 'Nov 12, 2026', 'Airport dinner', 'Food · Paid by robin', '38.50 USD'],
        ['2026-11-04', 'Nov 4, 2026', 'Lodging', 'No one marked as paying', '540.00 EUR'],
        ['2026-11-04', 'Nov 4, 2026', 'Feast', 'Food · Paid by maya', '1,200.00 EUR']
    ]);
});

test('totals keep currencies apart', () => {
    assert.deepEqual(expenseTotals(expenses), {
        overall: ['38.50 USD', '1,740.00 EUR'],
        byCategory: [{ label: 'Food', amounts: ['38.50 USD', '1,200.00 EUR'] }, { label: 'Lodging', amounts: ['540.00 EUR'] }],
        byDate: [{ label: 'Nov 12, 2026', amounts: ['38.50 USD'] }, { label: 'Nov 4, 2026', amounts: ['1,740.00 EUR'] }]
    });
    assert.deepEqual(expenseTotals([]), { overall: [], byCategory: [], byDate: [] });
});
