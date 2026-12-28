const { getDb, saveDatabase, isUsingPostgres } = require('../database');
const { ORDER_SELECT_COLS, mapOrderRow } = require('./familyService');
const {
    sendFamilyPaymentReminderMessage,
    sendFamilyPaymentExpiredMessages
} = require('./familyNotifier');

const REMINDER_WINDOW_MS = 30 * 60 * 1000; // 30 minutes before deadline
const FINAL_WARNING_WINDOW_MS = 10 * 60 * 1000; // 10 minutes urgent warning
const CHECK_INTERVAL_MS = 60 * 1000; // every 60 seconds

let timer = null;
let ticking = false;

async function processPaymentDeadlines() {
    if (ticking) return;
    ticking = true;
    try {
        const db = getDb();
        const res = await db.exec(
            `SELECT ${ORDER_SELECT_COLS}
             FROM family_orders fo
             LEFT JOIN users u ON fo.user_id = u.id
             WHERE fo.status = 'WAITING_PAYMENT' AND fo.payment_deadline_at IS NOT NULL`
        );
        if (!res.length || !res[0].values.length) return;

        const nowMs = Date.now();
        const orders = res[0].values.map(mapOrderRow);

        for (const order of orders) {
            const deadlineMs = new Date(order.paymentDeadlineAt).getTime();
            if (isNaN(deadlineMs)) continue;

            const remainingMs = deadlineMs - nowMs;

            // 1. Expired — transition atomically only if still WAITING_PAYMENT
            if (remainingMs <= 0) {
                let transitioned = false;
                if (isUsingPostgres()) {
                    const upd = await db.exec(
                        `UPDATE family_orders
                         SET status = 'CANCELLED',
                             admin_note = 'عدم واریز در مهلت ۲ ساعته (منقضی‌شده)',
                             updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT'
                         RETURNING order_id`,
                        [order.orderId]
                    );
                    transitioned = upd.length > 0 && upd[0].values.length > 0;
                } else {
                    await db.run(
                        `UPDATE family_orders
                         SET status = 'CANCELLED',
                             admin_note = 'عدم واریز در مهلت ۲ ساعته (منقضی‌شده)',
                             updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT'`,
                        [order.orderId]
                    );
                    saveDatabase();
                    transitioned = true;
                }

                if (transitioned) {
                    console.log(`⏰ Family order ${order.orderId} expired after 2-hour payment deadline.`);
                    await sendFamilyPaymentExpiredMessages(order);
                }
                continue;
            }

            // 2. Final urgent warning (<= 10 minutes left) — notify BOTH user and admin once
            if (remainingMs <= FINAL_WARNING_WINDOW_MS && !order.paymentFinalWarningSent) {
                let claimed = false;
                if (isUsingPostgres()) {
                    const upd = await db.exec(
                        `UPDATE family_orders
                         SET payment_final_warning_sent = TRUE,
                             payment_reminder_sent = TRUE,
                             updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT' AND (payment_final_warning_sent IS FALSE OR payment_final_warning_sent IS NULL)
                         RETURNING order_id`,
                        [order.orderId]
                    );
                    claimed = upd.length > 0 && upd[0].values.length > 0;
                } else {
                    await db.run(
                        `UPDATE family_orders
                         SET payment_final_warning_sent = 1,
                             payment_reminder_sent = 1,
                             updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT' AND (payment_final_warning_sent = 0 OR payment_final_warning_sent IS NULL)`,
                        [order.orderId]
                    );
                    saveDatabase();
                    claimed = true;
                }

                if (claimed) {
                    const minsLeft = Math.max(1, Math.ceil(remainingMs / 60000));
                    await sendFamilyPaymentReminderMessage(order, minsLeft, true);
                }
                continue;
            }

            // 3. Reminder (<= 30 minutes left) — once, friendly reminder to user
            if (remainingMs <= REMINDER_WINDOW_MS && !order.paymentReminderSent) {
                let claimed = false;
                if (isUsingPostgres()) {
                    const upd = await db.exec(
                        `UPDATE family_orders
                         SET payment_reminder_sent = TRUE, updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT' AND (payment_reminder_sent IS FALSE OR payment_reminder_sent IS NULL)
                         RETURNING order_id`,
                        [order.orderId]
                    );
                    claimed = upd.length > 0 && upd[0].values.length > 0;
                } else {
                    await db.run(
                        `UPDATE family_orders
                         SET payment_reminder_sent = 1, updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ? AND status = 'WAITING_PAYMENT' AND (payment_reminder_sent = 0 OR payment_reminder_sent IS NULL)`,
                        [order.orderId]
                    );
                    saveDatabase();
                    claimed = true;
                }

                if (claimed) {
                    const minsLeft = Math.max(1, Math.ceil(remainingMs / 60000));
                    await sendFamilyPaymentReminderMessage(order, minsLeft, false);
                }
            }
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
    console.log('⏰ Family 2-hour payment deadline worker started (30m reminder + 10m urgent warning + auto-expiry).');
}

module.exports = { startFamilyDeadlineWorker, processPaymentDeadlines };
