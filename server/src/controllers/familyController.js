const axios = require('axios');
const { getDb, saveDatabase, isUsingPostgres } = require('../database');
const {
    ORDER_SELECT_COLS,
    mapOrderRow,
    getFamilyPlans,
    getFamilyPlanById,
    getFamilyOrderByOrderId,
    getDefaultInstructions,
    getEffectiveInstructions,
    setOrderWaitingPayment,
    createFamilyOrder,
    restoreOrderStock
} = require('../services/familyService');
const {
    notifyAdminNewFamilyOrder,
    sendFamilyActivationMessage,
    sendFamilyProRejectedMessage,
    sendFamilyPaymentRequestMessage,
    sendFamilyPaymentRejectedMessage,
    sendFamilyCompletedMessage,
    sendFamilyCancelledMessage
} = require('../services/familyNotifier');

const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || 'onstagh_bot';

/**
 * دریافت لیست پلن‌های فعال اکانت فمیلی و موجودی عددی کل (عمومی)
 */
exports.getPlans = async (req, res) => {
    try {
        const { plans, totalStock, rate } = await getFamilyPlans({ includeInactive: false });
        const defaultInstructions = await getDefaultInstructions();

        res.json({
            success: true,
            plans,
            totalStock,
            rate,
            defaultInstructions,
            botUsername: BOT_USERNAME
        });
    } catch (error) {
        console.error('getFamilyPlans error:', error);
        res.status(500).json({ success: false, message: 'خطا در دریافت لیست اکانت‌های فمیلی' });
    }
};

/**
 * ثبت سفارش اکانت فمیلی از وب‌سایت (رزرو ۱ عدد موجودی و ادامه فرآیند در ربات تلگرام)
 */
exports.createOrder = async (req, res) => {
    try {
        const { planId, email } = req.body;
        const result = await createFamilyOrder({
            userId: req.user.userId,
            planId,
            email,
            source: 'web'
        });

        if (!result.success) {
            return res.status(400).json(result);
        }

        const order = result.order;
        await notifyAdminNewFamilyOrder(order);

        const botDeepLink = `https://t.me/${BOT_USERNAME}?start=fam_${order.orderId}`;

        res.json({
            success: true,
            message: 'سفارش شما ثبت شد! لطفاً برای دریافت راهنمای فعال‌سازی و ادامه مراحل (ارسال عکس پرو شدن و پرداخت) وارد ربات تلگرام شوید.',
            order,
            botDeepLink
        });
    } catch (error) {
        console.error('createFamilyOrder error:', error);
        res.status(500).json({ success: false, message: 'خطا در ثبت سفارش فمیلی: ' + error.message });
    }
};

/**
 * دریافت سوابق سفارشات اکانت فمیلی کاربر جاری
 */
exports.getMyOrders = async (req, res) => {
    try {
        const db = getDb();
        const userId = req.user.userId;

        const tgRes = await db.exec('SELECT telegram_id FROM users WHERE id = ?', [userId]);
        const tgId = tgRes.length > 0 && tgRes[0].values.length > 0 ? tgRes[0].values[0][0] : null;

        let resOrders;
        if (tgId) {
            resOrders = await db.exec(
                `SELECT ${ORDER_SELECT_COLS}
                 FROM family_orders fo
                 LEFT JOIN users u ON fo.user_id = u.id
                 WHERE fo.user_id = ? OR fo.telegram_user_id = ?
                 ORDER BY fo.id DESC LIMIT 50`,
                [userId, tgId]
            );
        } else {
            resOrders = await db.exec(
                `SELECT ${ORDER_SELECT_COLS}
                 FROM family_orders fo
                 LEFT JOIN users u ON fo.user_id = u.id
                 WHERE fo.user_id = ?
                 ORDER BY fo.id DESC LIMIT 50`,
                [userId]
            );
        }

        const orders = resOrders.length > 0
            ? resOrders[0].values.map(mapOrderRow).map(o => ({
                ...o,
                botDeepLink: `https://t.me/${BOT_USERNAME}?start=fam_${o.orderId}`
            }))
            : [];

        res.json({ success: true, orders, botUsername: BOT_USERNAME });
    } catch (error) {
        console.error('getMyFamilyOrders error:', error);
        res.status(500).json({ success: false, message: 'خطا در دریافت سوابق سفارش‌های فمیلی' });
    }
};

// ========================================================
// بخش مدیریت ادمین (Admin Panel Management)
// ========================================================

exports.adminGetOverview = async (req, res) => {
    try {
        const db = getDb();
        const { plans, totalStock, rate } = await getFamilyPlans({ includeInactive: true });
        const defaultInstructions = await getDefaultInstructions();

        const ordersRes = await db.exec(
            `SELECT ${ORDER_SELECT_COLS}
             FROM family_orders fo
             LEFT JOIN users u ON fo.user_id = u.id
             ORDER BY fo.id DESC
             LIMIT 200`
        );
        const orders = ordersRes.length > 0 ? ordersRes[0].values.map(mapOrderRow) : [];

        const stats = {
            totalStock,
            waitingActivation: orders.filter(o => o.status === 'WAITING_ACTIVATION').length,
            waitingProProof: orders.filter(o => o.status === 'WAITING_PRO_PROOF').length,
            proProofPendingReview: orders.filter(o => o.status === 'PRO_PROOF_PENDING_REVIEW').length,
            waitingPayment: orders.filter(o => o.status === 'WAITING_PAYMENT').length,
            paymentPendingReview: orders.filter(o => o.status === 'PAYMENT_PENDING_REVIEW').length,
            completed: orders.filter(o => o.status === 'COMPLETED').length,
            cancelled: orders.filter(o => o.status === 'CANCELLED').length,
            totalOrders: orders.length
        };

        res.json({
            success: true,
            plans,
            stats,
            rate,
            defaultInstructions,
            orders,
            botUsername: BOT_USERNAME
        });
    } catch (error) {
        console.error('adminGetFamilyOverview error:', error);
        res.status(500).json({ success: false, message: 'خطا در دریافت اطلاعات مدیریت فمیلی' });
    }
};

exports.adminCreatePlan = async (req, res) => {
    try {
        const { name, description, priceToman, stockCount, instructions, isActive, sortOrder } = req.body;
        const cleanName = (name || '').trim();
        const price = Math.round(parseFloat(priceToman));
        const stock = Math.max(0, parseInt(stockCount, 10) || 0);

        if (!cleanName) {
            return res.status(400).json({ success: false, message: 'عنوان پلن الزامی است.' });
        }
        if (isNaN(price) || price <= 0) {
            return res.status(400).json({ success: false, message: 'قیمت تومانی نامعتبر است.' });
        }

        const slug = 'family_' + Date.now().toString(36);
        const activeVal = isUsingPostgres() ? (isActive !== false) : (isActive !== false ? 1 : 0);
        const db = getDb();

        await db.run(
            `INSERT INTO family_plans (slug, name, description, price_toman, stock_count, instructions, is_active, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [slug, cleanName, (description || '').trim(), price, stock, (instructions || '').trim(), activeVal, parseInt(sortOrder, 10) || 10]
        );
        saveDatabase();

        res.json({ success: true, message: 'پلن جدید فمیلی با موفقیت ایجاد شد.' });
    } catch (error) {
        console.error('adminCreateFamilyPlan error:', error);
        res.status(500).json({ success: false, message: 'خطا در ایجاد پلن جدید' });
    }
};

exports.adminUpdatePlan = async (req, res) => {
    try {
        const planId = parseInt(req.params.id, 10);
        const existing = await getFamilyPlanById(planId);
        if (!existing) {
            return res.status(404).json({ success: false, message: 'پلن یافت نشد.' });
        }

        const { name, description, priceToman, stockCount, instructions, isActive, sortOrder } = req.body;
        const newName = name !== undefined ? String(name).trim() : existing.name;
        const newDesc = description !== undefined ? String(description).trim() : existing.description;
        const newPrice = priceToman !== undefined ? Math.round(parseFloat(priceToman)) : existing.priceToman;
        const newStock = stockCount !== undefined ? Math.max(0, parseInt(stockCount, 10) || 0) : existing.stockCount;
        const newInstr = instructions !== undefined ? String(instructions).trim() : existing.instructions;
        const newActive = isActive !== undefined ? !!isActive : existing.isActive;
        const newSort = sortOrder !== undefined ? (parseInt(sortOrder, 10) || 0) : existing.sortOrder;

        if (!newName) {
            return res.status(400).json({ success: false, message: 'عنوان پلن نمی‌تواند خالی باشد.' });
        }
        if (isNaN(newPrice) || newPrice <= 0) {
            return res.status(400).json({ success: false, message: 'قیمت تومانی نامعتبر است.' });
        }

        const activeDbVal = isUsingPostgres() ? newActive : (newActive ? 1 : 0);
        const db = getDb();

        await db.run(
            `UPDATE family_plans
             SET name = ?, description = ?, price_toman = ?, stock_count = ?, instructions = ?, is_active = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [newName, newDesc, newPrice, newStock, newInstr, activeDbVal, newSort, planId]
        );
        saveDatabase();

        res.json({ success: true, message: `تنظیمات «${newName}» با موفقیت ذخیره شد.` });
    } catch (error) {
        console.error('adminUpdateFamilyPlan error:', error);
        res.status(500).json({ success: false, message: 'خطا در بروزرسانی پلن' });
    }
};

exports.adminAdjustStock = async (req, res) => {
    try {
        const planId = parseInt(req.params.id, 10);
        const existing = await getFamilyPlanById(planId);
        if (!existing) {
            return res.status(404).json({ success: false, message: 'پلن یافت نشد.' });
        }

        let targetStock = existing.stockCount;
        if (req.body.delta !== undefined) {
            const delta = parseInt(req.body.delta, 10) || 0;
            targetStock = Math.max(0, existing.stockCount + delta);
        } else if (req.body.stockCount !== undefined) {
            targetStock = Math.max(0, parseInt(req.body.stockCount, 10) || 0);
        }

        const db = getDb();
        await db.run(
            'UPDATE family_plans SET stock_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [targetStock, planId]
        );
        saveDatabase();

        res.json({ success: true, stockCount: targetStock, message: `موجودی به ${targetStock} عدد تغییر یافت.` });
    } catch (error) {
        console.error('adminAdjustFamilyStock error:', error);
        res.status(500).json({ success: false, message: 'خطا در تغییر موجودی' });
    }
};

exports.adminDeletePlan = async (req, res) => {
    try {
        const planId = parseInt(req.params.id, 10);
        const db = getDb();

        const openOrders = await db.exec(
            `SELECT count(*) FROM family_orders
             WHERE plan_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')`,
            [planId]
        );
        const openCount = parseInt(openOrders[0]?.values[0]?.[0] || 0, 10);
        if (openCount > 0) {
            return res.status(400).json({
                success: false,
                message: `امکان حذف وجود ندارد؛ ${openCount} سفارش باز برای این پلن ثبت شده است. می‌توانید آن را غیرفعال کنید.`
            });
        }

        await db.run('DELETE FROM family_plans WHERE id = ?', [planId]);
        saveDatabase();

        res.json({ success: true, message: 'پلن با موفقیت حذف شد.' });
    } catch (error) {
        console.error('adminDeleteFamilyPlan error:', error);
        res.status(500).json({ success: false, message: 'خطا در حذف پلن' });
    }
};

exports.adminUpdateSettings = async (req, res) => {
    try {
        const { defaultInstructions } = req.body;
        const db = getDb();

        if (defaultInstructions !== undefined) {
            await db.run(
                "INSERT INTO settings (key, value) VALUES ('family_default_instructions', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
                [String(defaultInstructions).trim()]
            );
            saveDatabase();
        }

        res.json({ success: true, message: 'راهنمای پیش‌فرض فعال‌سازی با موفقیت ذخیره شد.' });
    } catch (error) {
        console.error('adminUpdateFamilySettings error:', error);
        res.status(500).json({ success: false, message: 'خطا در ذخیره تنظیمات' });
    }
};

exports.adminActivateOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { customInstructions } = req.body || {};
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'این سفارش در وضعیت نهایی قرار دارد.' });
        }

        const guideText = (customInstructions && customInstructions.trim())
            ? customInstructions.trim()
            : await getEffectiveInstructions('', order.planId);

        const db = getDb();
        await db.run(
            `UPDATE family_orders
             SET status = 'WAITING_PRO_PROOF', activation_guide_sent = ?, updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [guideText, orderId]
        );
        saveDatabase();

        const updated = await getFamilyOrderByOrderId(orderId);
        const telegramSent = await sendFamilyActivationMessage(updated, guideText);

        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: telegramSent
                ? 'وضعیت سفارش به «منتظر عکس پرو شدن» تغییر کرد و راهنما در تلگرام ارسال شد.'
                : 'وضعیت تغییر کرد. کاربر هنوز ربات تلگرام را باز نکرده است؛ پس از ورود از طریق لینک سفارش، راهنما را دریافت می‌کند.'
        });
    } catch (error) {
        console.error('adminActivateFamilyOrder error:', error);
        res.status(500).json({ success: false, message: 'خطا در فعال‌سازی سفارش' });
    }
};

exports.adminApprovePro = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'این سفارش بسته شده است.' });
        }

        const updated = await setOrderWaitingPayment(orderId, { setProApproved: true });
        const telegramSent = await sendFamilyPaymentRequestMessage(updated);

        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: telegramSent
                ? 'پرو شدن اکانت تایید شد و پیام درخواست واریز (با مهلت ۲ ساعته) برای کاربر در تلگرام ارسال گردید.'
                : 'تایید ثبت شد و مهلت ۲ ساعته آغاز گردید.'
        });
    } catch (error) {
        console.error('adminApproveFamilyPro error:', error);
        res.status(500).json({ success: false, message: 'خطا در تایید پرو شدن اکانت' });
    }
};

exports.adminRejectPro = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body || {};
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'این سفارش بسته شده است.' });
        }

        const db = getDb();
        await db.run(
            `UPDATE family_orders
             SET status = 'WAITING_PRO_PROOF', admin_note = ?, updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [(reason || '').trim(), orderId]
        );
        saveDatabase();

        const updated = await getFamilyOrderByOrderId(orderId);
        const telegramSent = await sendFamilyProRejectedMessage(updated, reason);

        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: telegramSent ? 'عکس رد شد و درخواست ارسال عکس جدید به کاربر ارسال گردید.' : 'عکس رد شد.'
        });
    } catch (error) {
        console.error('adminRejectFamilyPro error:', error);
        res.status(500).json({ success: false, message: 'خطا در رد عکس پرو' });
    }
};

exports.adminApprovePayment = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED') {
            return res.status(400).json({ success: false, message: 'این سفارش قبلاً تسویه و تکمیل شده است.' });
        }
        if (order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'سفارش لغو شده را نمی‌توان تایید کرد.' });
        }

        const db = getDb();
        await db.run(
            `UPDATE family_orders
             SET status = 'COMPLETED', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [orderId]
        );
        saveDatabase();

        const updated = await getFamilyOrderByOrderId(orderId);
        const telegramSent = await sendFamilyCompletedMessage(updated);

        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: 'پرداخت تایید و سفارش اکانت فمیلی تکمیل شد!'
        });
    } catch (error) {
        console.error('adminApproveFamilyPayment error:', error);
        res.status(500).json({ success: false, message: 'خطا در تایید واریز' });
    }
};

exports.adminRejectPayment = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body || {};
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'این سفارش بسته شده است.' });
        }

        const updated = await setOrderWaitingPayment(orderId, { adminNote: (reason || '').trim() });
        const telegramSent = await sendFamilyPaymentRejectedMessage(updated, reason);

        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: telegramSent ? 'رسید رد شد و مهلت ۲ ساعته جدید به کاربر اطلاع داده شد.' : 'رسید رد شد.'
        });
    } catch (error) {
        console.error('adminRejectFamilyPayment error:', error);
        res.status(500).json({ success: false, message: 'خطا در رد رسید پرداخت' });
    }
};

exports.adminExtendPayment = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED') {
            return res.status(400).json({ success: false, message: 'سفارش تکمیل‌شده نیاز به تمدید ندارد.' });
        }
        const updated = await setOrderWaitingPayment(orderId, { adminNote: '' });
        const telegramSent = await sendFamilyPaymentRequestMessage(updated);
        res.json({
            success: true,
            telegramSent,
            order: updated,
            message: 'مهلت واریز ۲ ساعت دیگر تمدید شد.'
        });
    } catch (error) {
        console.error('adminExtendPayment error:', error);
        res.status(500).json({ success: false, message: 'خطا در تمدید مهلت واریز' });
    }
};

exports.adminRestockOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status !== 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'بازگرداندن موجودی فقط برای سفارش لغو‌شده مجاز است.' });
        }
        const restored = await restoreOrderStock(orderId);
        saveDatabase();
        res.json({
            success: true,
            restored,
            message: restored ? '۱ عدد به موجودی پلن بازگردانده شد.' : 'موجودی این سفارش قبلاً بازگردانده شده بود.'
        });
    } catch (error) {
        console.error('adminRestockOrder error:', error);
        res.status(500).json({ success: false, message: 'خطا در بازگرداندن موجودی' });
    }
};

exports.adminCancelOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body || {};
        const order = await getFamilyOrderByOrderId(orderId);
        if (!order) return res.status(404).json({ success: false, message: 'سفارش یافت نشد.' });
        if (order.status === 'COMPLETED') {
            return res.status(400).json({ success: false, message: 'سفارش تکمیل‌شده قابل لغو نیست.' });
        }
        if (order.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'این سفارش قبلاً لغو شده است.' });
        }

        const db = getDb();
        await db.run(
            `UPDATE family_orders
             SET status = 'CANCELLED', admin_note = ?, updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [(reason || '').trim(), orderId]
        );
        const restored = await restoreOrderStock(orderId);
        saveDatabase();

        const updated = await getFamilyOrderByOrderId(orderId);
        const telegramSent = await sendFamilyCancelledMessage(updated, reason);

        res.json({
            success: true,
            restoredStock: restored,
            telegramSent,
            order: updated,
            message: restored ? 'سفارش لغو شد و ۱ عدد به موجودی پلن برگشت.' : 'سفارش لغو شد.'
        });
    } catch (error) {
        console.error('adminCancelFamilyOrder error:', error);
        res.status(500).json({ success: false, message: 'خطا در لغو سفارش' });
    }
};

/**
 * پروکسی امن نمایش تصاویر ارسال‌شده در تلگرام بدون افشای توکن ربات
 */
exports.adminGetTelegramPhoto = async (req, res) => {
    try {
        const { fileId } = req.params;
        if (!fileId || !/^[A-Za-z0-9_-]{10,200}$/.test(fileId)) {
            return res.status(400).json({ success: false, message: 'شناسه فایل نامعتبر است.' });
        }

        const token = process.env.TELEGRAM_BOT_TOKEN;
        if (!token) {
            return res.status(503).json({ success: false, message: 'توکن ربات تلگرام تنظیم نشده است.' });
        }

        // Verify fileId actually belongs to a family order
        const db = getDb();
        const check = await db.exec(
            'SELECT id FROM family_orders WHERE pro_proof_file_id = ? OR payment_proof_file_id = ? LIMIT 1',
            [fileId, fileId]
        );
        if (check.length === 0 || check[0].values.length === 0) {
            return res.status(404).json({ success: false, message: 'تصویر یافت نشد.' });
        }

        const fileMetaRes = await axios.get(`https://api.telegram.org/bot${token}/getFile`, {
            params: { file_id: fileId },
            timeout: 10000
        });
        const filePath = fileMetaRes.data?.result?.file_path;
        if (!filePath) {
            return res.status(404).json({ success: false, message: 'مسیر تصویر در تلگرام یافت نشد.' });
        }

        const imgRes = await axios.get(`https://api.telegram.org/file/bot${token}/${filePath}`, {
            responseType: 'arraybuffer',
            timeout: 15000
        });

        const contentType = imgRes.headers['content-type'] || 'image/jpeg';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.send(Buffer.from(imgRes.data));
    } catch (error) {
        console.error('adminGetTelegramPhoto error:', error.message);
        res.status(500).json({ success: false, message: 'خطا در دریافت تصویر از تلگرام' });
    }
};
