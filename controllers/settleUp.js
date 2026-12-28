// Computes, per currency, each trip member's net balance (positive = the
// group owes them, negative = they owe the group) from an equal split of
// every expense in that currency, then reduces those balances to a minimal
// list of "who pays who" transactions.
// `members` are the people sharing the costs. Someone else who paid - they
// left the trip, or can't see its expenses - has no share, but is owed back
// what they paid. `outsiders` names them.
function computeSettleUp(expenses, members) {
    const byCurrency = {};
    const isMember = new Set(members.map(member => member.user_id));
    const names = {};

    expenses.forEach(expense => {
        const currency = expense.currency || 'USD';
        const amount = parseFloat(expense.amount) || 0;
        if (!byCurrency[currency]) byCurrency[currency] = { total: 0, paid: {} };
        byCurrency[currency].total += amount;
        if (expense.paid_by_user_id) {
            names[expense.paid_by_user_id] = expense.paid_by_username || 'Someone else';
            byCurrency[currency].paid[expense.paid_by_user_id] =
                (byCurrency[currency].paid[expense.paid_by_user_id] || 0) + amount;
        }
    });

    const result = {};
    Object.keys(byCurrency).forEach(currency => {
        const { total, paid } = byCurrency[currency];
        const share = members.length ? total / members.length : 0;
        // Expenses added before "paid by" existed (or left unset) aren't
        // credited to anyone, so they can't be settled - flag that amount
        // separately rather than silently treating it as already settled.
        const attributedTotal = Object.values(paid).reduce((sum, amount) => sum + amount, 0);
        const unattributedAmount = Math.max(0, total - attributedTotal);

        const balances = members.map(member => ({
            username: member.username,
            amount: (paid[member.user_id] || 0) - share
        }));
        const outside = Object.keys(paid).filter(id => !isMember.has(Number(id)) && paid[id] > 0);
        outside.forEach(id => balances.push({ username: names[id], amount: paid[id] }));

        const creditors = balances.filter(b => b.amount > 0.005).sort((a, b) => b.amount - a.amount);
        const debtors = balances.filter(b => b.amount < -0.005).sort((a, b) => a.amount - b.amount);

        const transactions = [];
        let i = 0, j = 0;
        while (i < debtors.length && j < creditors.length) {
            const debtor = debtors[i];
            const creditor = creditors[j];
            const settled = Math.min(-debtor.amount, creditor.amount);

            transactions.push({ from: debtor.username, to: creditor.username, amount: settled });

            debtor.amount += settled;
            creditor.amount -= settled;
            if (Math.abs(debtor.amount) < 0.005) i++;
            if (Math.abs(creditor.amount) < 0.005) j++;
        }

        result[currency] = { balances, transactions, unattributedAmount, outsiders: outside.map(id => names[id]) };
    });

    return result;
}

module.exports = { computeSettleUp };
