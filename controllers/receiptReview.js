// What Claude read from a receipt, made ready for the review page's form.
const CATEGORIES = ['Transportation', 'Lodging', 'Food', 'Activities', 'Miscellaneous'];

/**
 * { expense, missing }: the fields to fill in, with anything unusable left
 * blank, and the names of those the receipt didn't show.
 */
function receiptExpense(read = {}) {
    const amount = parseFloat(read.amount);
    const currency = String(read.currency || '').trim().toUpperCase();
    const date = String(read.expense_date || '').slice(0, 10);
    const expense = {
        category: CATEGORIES.includes(read.category) ? read.category : '',
        amount: Number.isFinite(amount) ? amount : null,
        currency: /^[A-Z]{3}$/.test(currency) ? currency : '',
        description: String(read.description || '').trim(),
        expense_date: /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : ''
    };
    const missing = [
        [!expense.category, 'category'], [expense.amount === null, 'amount'],
        [!expense.currency, 'currency'], [!expense.expense_date, 'date']
    ].filter(([gone]) => gone).map(([, name]) => name);
    expense.currency = expense.currency || 'USD';
    return { expense, missing };
}

module.exports = { receiptExpense };
