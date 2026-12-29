const { getDb, saveDatabase, isUsingPostgres } = require('../database');
const { ORDER_SELECT_COLS, mapOrderRow } = require('./familyService');
const { sendFamilyHourlyPaymentWarning } = require('./familyNotifier');

const HOURLY_WARNING_INTERVAL_MS = 60 * 60 * 1000; // every 1 hour
const CHECK_INTERVAL_MS = 60 * 1000; // sweep every 60 seconds
const MAX_AUTO_WARNINGS = 72; // safety cap (72 hours)

let timer = null;
let ticking = false;

function getBaselineMs(order) {
    if (order.lastPaymentWarningAt) {
        const t = new Date(order.lastPaymentWarningAt).getTime();
        if (!isNaN(t)) return t;
    }
    if (order.proApprovedAt) {
        const t = new Date(order.proApprovedAt).getTime();
        if (!isNaN(t)) return t;
    }
    if (order.paymentDeadlineAt) {
        const t = new Date(order.paymentDeadlineAt).getTime();
        if (!isNaN(t)) return t - 2 * 60 * 60 * 1000;
    }
    if (order.updatedAt) {
        const t = new Date(order.updatedAt).getTime();
        if (!isNaN(t)) return t;
    }
    return Date.now();
}

async function processPaymentDeadlines() {
    if (ticking) return;
    ticking = true;
    try {
        const db = getDb();
        // Send hourly unpaid-payment warnings strictly while status = 'WAITING_PAYMENT'
        // Stops automatically as soon as the user submits a receipt ('PAYMENT_PENDING_REVIEW'),
        // or when the order is completed/cancelled.
        const res = await db.exec(
            `SELECT ${ORDER_SELECT_COLS}
             FROM family_orders fo
             LEFT JOIN users u ON fo.user_id = u.id
             WHERE fo.status = 'WAITING_PAYMENT'`
        );
        if (!res.length || !res[0].values.length) return;

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const cutoffIso = new Date(nowMs - HOURLY_WARNING_INTERVAL_MS).toISOString();
        const orders = res[0].values.map(mapOrderRow);

        for (const order of orders) {
            const currentCount = order.paymentWarningCount || 0;
            if (currentCount >= MAX_AUTO_WARNINGS) continue;

            const baselineMs = getBaselineMs(order);
            if (nowMs - baselineMs < HOURLY_WARNING_INTERVAL_MS) continue;

            const nextCount = currentCount + 1;
            let claimed = false;

            if (isUsingPostgres()) {
                const upd = await db.exec(
                    `UPDATE family_orders
                     SET last_payment_warning_at = ?,
                         payment_warning_count = COALESCE(payment_warning_count, 0) + 1,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE order_id = ?
                       AND status = 'WAITING_PAYMENT'
                       AND (last_payment_warning_at IS NULL OR last_payment_warning_at <= ?)
                     RETURNING payment_warning_count`,
                    [nowIso, order.orderId, cutoffIso]
                );
                claimed = upd.length > 0 && upd[0].values.length > 0;
            } else {
                await db.run(
                    `UPDATE family_orders
                     SET last_payment_warning_at = ?,
                         payment_warning_count = COALESCE(payment_warning_count, 0) + 1,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE order_id = ?
                       AND status = 'WAITING_PAYMENT'
                       AND (last_payment_warning_at IS NULL OR last_payment_warning_at <= ?)`,
                    [nowIso, order.orderId, cutoffIso]
                );
                saveDatabase();
                claimed = true;
            }

            if (!claimed) continue;

            const deadlineMs = order.paymentDeadlineAt ? new Date(order.paymentDeadlineAt).getTime() : NaN;
            const approvedMs = order.proApprovedAt ? new Date(order.proApprovedAt).getTime() : NaN;
            const isOverdue = !isNaN(deadlineMs)
                ? nowMs >= deadlineMs
                : (!isNaN(approvedMs) && nowMs - approvedMs >= 2 * 60 * 60 * 1000) || nextCount >= 2;

            // Alert admin when order first turns overdue (#2) and every 6 hours afterward (#8, #14, ...),
            // or if this is the final safety-cap warning (#72).
            const notifyAdmin = isOverdue && (nextCount === 2 || (nextCount > 2 && (nextCount - 2) % 6 === 0) || nextCount === MAX_AUTO_WARNINGS);

            const result = await sendFamilyHourlyPaymentWarning(order, {
                warningCount: nextCount,
                isOverdue,
                notifyAdmin
            });

            if (result?.blocked) {
                // Stop retrying against a blocked chat to avoid log spam
                await db.run(
                    'UPDATE family_orders SET payment_warning_count = ?, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?',
                    [MAX_AUTO_WARNINGS, order.orderId]
                );
                saveDatabase();
            }

            console.log(`⏰ Sent hourly unpaid-payment warning #${nextCount} for ${order.orderId} (overdue=${isOverdue}, sent=${result?.sent}).`);
        }
    } catch (err) {
        console.error('processPaymentDeadlines error:', err.message);
    } finally {
        ticking = false;
    }
}

function startFamilyDeadlineWorker() {
    if (timer) return;
    timer = setInterval(processPaymentDeadlines, CHECK_INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
    setTimeout(processPaymentDeadlines, 5000);
    console.log('⏰ Family hourly unpaid-payment warning worker started (repeats every 1h until receipt submitted).');
}

module.exports = {
    startFamilyDeadlineWorker,
    processPaymentDeadlines,
    HOURLY_WARNING_INTERVAL_MS,
    MAX_AUTO_WARNINGS
};
