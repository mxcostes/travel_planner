// How the expenses page shows a trip's expenses. No database, so it can be
// tested on its own.

const { ymdOf } = require('./lodgingSegments');

const ICONS = { Transportation: '🧳', Lodging: '🛏️', Food: '🍽️', Activities: '🎟️' };

/** 1184.4, 'USD' -> "1,184.40 USD"; yen and the like have no decimals. */
function money(amount, currency = 'USD') {
    let digits = 2;
    try {
        digits = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    } catch (e) { /* not a currency code: two decimals */ }
    const value = Number(amount) || 0;
    // A price typed with decimals anyway is shown as typed.
    if (!digits && !Number.isInteger(value)) digits = 2;
    return `${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`;
}

/** "2026-11-02" -> "Nov 2, 2026". With its year: most are paid well before the trip. */
function dayText(ymd) {
    return ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : null;
}

function expenseRows(expenses = []) {
    return expenses.map((expense) => {
        const ymd = ymdOf(expense.expense_date);
        return {
            expense,
            ymd: ymd || '',
            date: dayText(ymd),
            icon: ICONS[expense.category] || '🧾',
            name: expense.description || expense.category,
            facts: [
                expense.description && expense.category,
                expense.paid_by_username ? `Paid by ${expense.paid_by_username}` : 'No one marked as paying'
            ].filter(Boolean).join(' · '),
            amount: money(expense.amount, expense.currency || 'USD')
        };
    });
}

/**
 * Totals overall, by category and by date, each as amounts ready to show.
 * Currencies are never added together, so each entry has one amount for each.
 * Categories go by name; dates keep the order of the expenses.
 */
function expenseTotals(expenses = []) {
    const add = (totals, currency, amount) => totals.set(currency, (totals.get(currency) || 0) + amount);
    const entry = (map, key) => map.get(key) || map.set(key, new Map()).get(key);
    const overall = new Map(), byCategory = new Map(), byDate = new Map();
    for (const expense of expenses) {
        const amount = Number(expense.amount) || 0;
        const currency = expense.currency || 'USD';
        add(overall, currency, amount);
        add(entry(byCategory, expense.category), currency, amount);
        add(entry(byDate, dayText(ymdOf(expense.expense_date)) || 'No date'), currency, amount);
    }
    const amounts = (totals) => [...totals].map(([currency, amount]) => money(amount, currency));
    const list = (map) => [...map].map(([label, totals]) => ({ label, amounts: amounts(totals) }));
    return {
        overall: amounts(overall),
        byCategory: list(byCategory).sort((a, b) => a.label.localeCompare(b.label)),
        byDate: list(byDate)
    };
}

module.exports = { money, expenseRows, expenseTotals };
