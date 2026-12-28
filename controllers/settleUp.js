// Computes, per currency, each trip member's net balance (positive = the
// group owes them, negative = they owe the group) from an equal split of
// every expense in that currency and the payments made between people since,
// then reduces those balances to a minimal list of "who pays who"
// transactions.
// `members` are the people sharing the costs. Someone else who paid - they
// left the trip, or can't see its expenses - has no share, but is owed back
// what they paid. `outsiders` names those still owed. The exception is
// someone who was all square when they left: their share then is in
// `keptShares`, so they stay all square (see tripPayments.js).
function computeSettleUp(expenses, members, { payments = [], keptShares = [] } = {}) {
    const byCurrency = {};
    const isMember = new Set(members.map(member => member.user_id));
    const names = {};
    const entry = (code) => {
        const currency = code || 'USD';
        return byCurrency[currency] ||= { total: 0, attributed: 0, kept: 0, net: {} };
    };
    // No id: an account deleted since. Nobody is left to settle with.
    const credit = (group, id, name, amount) => {
        if (!id) return;
        names[id] = name || names[id] || 'Someone else';
        group.net[id] = (group.net[id] || 0) + amount;
    };

    expenses.forEach(expense => {
        const amount = parseFloat(expense.amount) || 0;
        const group = entry(expense.currency);
        group.total += amount;
        if (expense.paid_by_user_id) group.attributed += amount;
        credit(group, expense.paid_by_user_id, expense.paid_by_username, amount);
    });
    payments.forEach(payment => {
        const group = entry(payment.currency);
        credit(group, payment.from_user_id, payment.from_username, Number(payment.amount));
        credit(group, payment.to_user_id, payment.to_username, -Number(payment.amount));
    });
    keptShares.filter(kept => !isMember.has(kept.user_id)).forEach(kept => {
        const group = entry(kept.currency);
        group.kept += Number(kept.amount);
        credit(group, kept.user_id, kept.username, -Number(kept.amount));
    });

    const result = {};
    Object.keys(byCurrency).forEach(currency => {
        const { total, attributed, kept, net } = byCurrency[currency];
        const share = members.length ? (total - kept) / members.length : 0;
        // Expenses added before "paid by" existed (or left unset) aren't
        // credited to anyone, so they can't be settled - flag that amount
        // separately rather than silently treating it as already settled.
        const unattributedAmount = Math.max(0, total - attributed);

        const balances = members.map(member => ({
            userId: member.user_id,
            username: member.username,
            amount: (net[member.user_id] || 0) - share
        }));
        const outside = Object.keys(net).map(Number).filter(id => !isMember.has(id));
        outside.forEach(id => balances.push({ userId: id, username: names[id], amount: net[id] }));

        const left = balances.map(b => ({ ...b }));
        const creditors = left.filter(b => b.amount > 0.005).sort((a, b) => b.amount - a.amount);
        const debtors = left.filter(b => b.amount < -0.005).sort((a, b) => a.amount - b.amount);

        const transactions = [];
        let i = 0, j = 0;
        while (i < debtors.length && j < creditors.length) {
            const debtor = debtors[i];
            const creditor = creditors[j];
            const settled = Math.min(-debtor.amount, creditor.amount);

            // A stray cent is only rounding, from splitting or payments.
            if (settled >= 0.015) {
                transactions.push({ fromId: debtor.userId, from: debtor.username, toId: creditor.userId, to: creditor.username, amount: settled });
            }

            debtor.amount += settled;
            creditor.amount -= settled;
            if (Math.abs(debtor.amount) < 0.005) i++;
            if (Math.abs(creditor.amount) < 0.005) j++;
        }

        const owed = new Set(transactions.map(txn => txn.toId));
        result[currency] = { share, balances, transactions, unattributedAmount, outsiders: outside.filter(id => owed.has(id)).map(id => names[id]) };
    });

    return result;
}

module.exports = { computeSettleUp };
