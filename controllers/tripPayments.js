const { computeSettleUp } = require('./settleUp');

// Payments people on a trip have made to each other, to settle its costs.

async function inTransaction(db, work) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const result = await work(conn);
        await conn.commit();
        return result;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

/** Who owes who on a trip now, the people sharing its costs, and its payments (newest first). */
async function loadSettleUp(db, tripId) {
    const [expenses] = await db.query(
        `SELECT e.amount, e.currency, e.paid_by_user_id, u.username AS paid_by_username
         FROM expenses e LEFT JOIN users u ON u.user_id = e.paid_by_user_id WHERE e.trip_id = ?`, [tripId]);
    // Members who opted out of expenses altogether aren't part of the split:
    // they can't even see the page (see checkExpensesAccess).
    const [members] = await db.query(
        `SELECT u.user_id, u.username FROM trip_users m JOIN users u ON u.user_id = m.user_id
         WHERE m.trip_id = ? AND (m.role = 'owner' OR NOT COALESCE(m.hide_expenses, 0))`, [tripId]);
    const [payments] = await db.query(
        `SELECT p.payment_id, p.from_user_id, p.to_user_id, p.amount, p.currency, DATE_FORMAT(p.created_at, '%b %e, %Y') AS date,
            f.username AS from_username, t.username AS to_username
         FROM trip_payments p LEFT JOIN users f ON f.user_id = p.from_user_id LEFT JOIN users t ON t.user_id = p.to_user_id
         WHERE p.trip_id = ? ORDER BY p.payment_id DESC`, [tripId]);
    const [keptShares] = await db.query(
        `SELECT k.user_id, k.currency, k.amount, u.username
         FROM trip_kept_shares k LEFT JOIN users u ON u.user_id = k.user_id WHERE k.trip_id = ?`, [tripId]);

    const settleUp = computeSettleUp(expenses, members, { payments, keptShares });
    // Nothing to say to someone who has never had anyone to split with.
    const alone = members.length < 2 && !payments.length && !Object.values(settleUp).some((s) => s.transactions.length);
    return { settleUp: alone ? {} : settleUp, members, payments };
}

/**
 * Saves that someone paid someone else. Only what Settle up says is owed can
 * be paid, so two people marking the same debt can't count it twice. Returns
 * whether it was saved.
 */
async function recordPayment(db, { tripId, from, to, amount, currency }) {
    const paid = Math.round(Number(amount) * 100) / 100;
    if (!(paid > 0)) return false;
    return inTransaction(db, async (conn) => {
        // Locked, so the debt can't be paid twice at the same moment.
        await conn.query('SELECT trip_id FROM trips WHERE trip_id = ? FOR UPDATE', [tripId]);
        const { settleUp } = await loadSettleUp(conn, tripId);
        const owed = Object.hasOwn(settleUp, currency) && settleUp[currency].transactions
            .find((txn) => String(txn.fromId) === from && String(txn.toId) === to);
        if (!owed || paid > owed.amount + 0.0051) return false;
        await conn.query(
            'INSERT INTO trip_payments (trip_id, from_user_id, to_user_id, amount, currency) VALUES (?, ?, ?, ?, ?)',
            [tripId, owed.fromId, owed.toId, paid, currency]);
        return true;
    });
}

async function removePayment(db, tripId, paymentId) {
    await db.query('DELETE FROM trip_payments WHERE payment_id = ? AND trip_id = ?', [paymentId, tripId]);
}

/**
 * Call just before someone stops sharing a trip's costs, in the same
 * transaction. If they're all square in a currency, their share of it is kept,
 * so going doesn't change what anyone owes. Otherwise they have no share, and
 * are owed back whatever they paid.
 */
async function keepSettledShares(conn, tripId, userId) {
    const { settleUp, members } = await loadSettleUp(conn, tripId);
    // Already out of the split: what was kept then still stands.
    if (!members.some((member) => member.user_id === Number(userId))) return;
    await conn.query('DELETE FROM trip_kept_shares WHERE trip_id = ? AND user_id = ?', [tripId, userId]);
    for (const [currency, { share, balances }] of Object.entries(settleUp)) {
        const { amount } = balances.find((balance) => balance.userId === Number(userId));
        // Each payment is rounded to a cent, so someone paid by several people can be a few out.
        const allSquare = Math.abs(amount) < 0.005 * (members.length + 1);
        if (!allSquare || Math.abs(share) < 0.005) continue;
        // Exactly what they've put in, so no stray cent is left owing.
        await conn.query('INSERT INTO trip_kept_shares (trip_id, user_id, currency, amount) VALUES (?, ?, ?, ?)', [tripId, userId, currency, share + amount]);
    }
}

module.exports = { inTransaction, loadSettleUp, recordPayment, removePayment, keepSettledShares };
