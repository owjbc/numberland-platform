const { getDb, saveDatabase, isUsingPostgres } = require('../database');
const paymentService = require('./paymentService');

const DEFAULT_FAMILY_INSTRUCTIONS =
    'دعوت‌نامه فعال‌سازی جمنای فمیلی برای ایمیل شما ارسال شد.\n\n' +
    '۱. وارد جیمیل (Gmail) خود شوید و ایمیل دعوت گروه فمیلی را باز کنید (پوشه Spam / Promotions را هم بررسی کنید).\n' +
    '۲. روی دکمه پذیرش دعوت (Accept Invitation) بزنید و مراحل عضویت را کامل کنید.\n' +
    '۳. چند دقیقه صبر کنید و سپس وارد سایت یا اپلیکیشن جمنای (gemini.google.com) شوید.\n' +
    '۴. مطمئن شوید با همین ایمیل وارد شده‌اید، سپس در گوشه بالای صفحه روی نشان دایره‌ای اکانت (عکس یا حرف اول اسمتان) بزنید.\n' +
    '۵. بررسی کنید که وضعیت اشتراک «PRO» / «Gemini Advanced» نمایش داده شود (یا دسترسی به مدل‌های Pro فعال باشد).\n' +
    '۶. یک اسکرین‌شات واضح از همان صفحه — طوری که نشان دایره‌ای/ایمیل حساب و وضعیت Pro هر دو دیده شوند — بگیرید و همینجا در ربات ارسال کنید تا تایید کنیم و سپس مبلغ را واریز نمایید.';

const STATUS_LABELS_FA = {
    WAITING_ACTIVATION: 'در انتظار فعال‌سازی و ارسال راهنما',
    WAITING_PRO_PROOF: 'در انتظار ارسال عکس پرو شدن',
    PRO_PROOF_PENDING_REVIEW: 'در انتظار تایید عکس پرو',
    WAITING_PAYMENT: 'تایید شد — در انتظار واریز مبلغ',
    PAYMENT_PENDING_REVIEW: 'در انتظار تایید واریز',
    COMPLETED: 'تکمیل و تسویه‌شده',
    CANCELLED: 'لغو شده'
};

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function toEnglishDigits(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
}

function formatCardDashed(raw) {
    const digits = toEnglishDigits(raw).replace(/\D/g, '');
    return digits.match(/.{1,4}/g)?.join('-') || digits;
}

function parseNumericInput(raw) {
    const cleaned = toEnglishDigits(raw).replace(/[,\s٬،]/g, '').trim();
    if (!/^-?\d+$/.test(cleaned)) return NaN;
    return parseInt(cleaned, 10);
}

const PAYMENT_DEADLINE_HOURS = 2;
const SUPPORT_TELEGRAM_ID = process.env.SUPPORT_TELEGRAM_ID || '7725037224';
const SUPPORT_TELEGRAM_USERNAME = (process.env.SUPPORT_TELEGRAM_USERNAME || 'Havaeiop').replace(/^@/, '');
const SUPPORT_TELEGRAM_URL = `https://t.me/${SUPPORT_TELEGRAM_USERNAME}`;

function formatTehranDateTime(dateVal) {
    if (!dateVal) return '';
    try {
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return '';
        return new Intl.DateTimeFormat('fa-IR', {
            timeZone: 'Asia/Tehran',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(d);
    } catch (e) {
        return '';
    }
}

function computePaymentDeadlineIso(hours = PAYMENT_DEADLINE_HOURS) {
    return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function formatTehranTime(dateVal) {
    if (!dateVal) return '';
    try {
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return '';
        return new Intl.DateTimeFormat('fa-IR', {
            timeZone: 'Asia/Tehran',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(d);
    } catch (e) {
        return '';
    }
}

function formatRemainingTimeFa(deadlineVal) {
    if (!deadlineVal) return '';
    const ms = new Date(deadlineVal).getTime() - Date.now();
    if (isNaN(ms)) return '';
    if (ms <= 0) return 'گذشته از ددلاین';
    const totalMins = Math.ceil(ms / 60000);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    const toFa = s => String(s).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
    if (hrs > 0 && mins > 0) return `${toFa(hrs)} ساعت و ${toFa(mins)} دقیقه`;
    if (hrs > 0) return `${toFa(hrs)} ساعت`;
    return `${toFa(mins)} دقیقه`;
}

function formatToman(amount) {
    const n = Math.round(Number(amount) || 0);
    return n.toLocaleString('en-US');
}

function toBool(val) {
    return val === true || val === 1 || val === '1' || val === 'true' || val === 't';
}

function isValidEmail(email) {
    if (!email || typeof email !== 'string') return false;
    const trimmed = email.trim();
    if (trimmed.length < 5 || trimmed.length > 254) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

function mapPlanRow(r, rate = 191208) {
    const priceToman = Math.round(parseFloat(r[4] || 0));
    const priceUsd = rate > 0 ? parseFloat((priceToman / rate).toFixed(2)) : 0;
    return {
        id: r[0],
        slug: r[1],
        name: r[2],
        description: r[3] || '',
        priceToman,
        priceUsd,
        stockCount: Math.max(0, parseInt(r[5] || 0, 10)),
        instructions: r[6] || '',
        isActive: toBool(r[7]),
        sortOrder: parseInt(r[8] || 0, 10),
        createdAt: r[9],
        updatedAt: r[10]
    };
}

function mapOrderRow(r) {
    return {
        id: r[0],
        orderId: r[1],
        userId: r[2],
        planId: r[3],
        planName: r[4],
        priceToman: Math.round(parseFloat(r[5] || 0)),
        customerEmail: r[6],
        status: r[7],
        statusLabel: STATUS_LABELS_FA[r[7]] || r[7],
        stockReserved: toBool(r[8]),
        activationGuideSent: r[9] || '',
        proProofFileId: r[10] || null,
        proProofNote: r[11] || '',
        proProofAt: r[12] || null,
        proApprovedAt: r[13] || null,
        paymentMethod: r[14] || null,
        paymentProofFileId: r[15] || null,
        paymentTrackingCode: r[16] || '',
        paymentAmountUsd: r[17] !== null && r[17] !== undefined ? parseFloat(r[17]) : null,
        paymentSubmittedAt: r[18] || null,
        paidAt: r[19] || null,
        adminNote: r[20] || '',
        telegramUserId: r[21] ? String(r[21]) : null,
        telegramChatId: r[22] ? String(r[22]) : null,
        telegramUsername: r[23] || '',
        source: r[24] || 'telegram',
        createdAt: r[25],
        updatedAt: r[26],
        userEmail: r[27] || '',
        userName: r[28] || '',
        paymentDeadlineAt: r[29] || null,
        paymentReminderSent: toBool(r[30]),
        paymentFinalWarningSent: toBool(r[31]),
        lastPaymentWarningAt: r[32] || null,
        paymentWarningCount: parseInt(r[33] || 0, 10)
    };
}

const ORDER_SELECT_COLS = `
    fo.id, fo.order_id, fo.user_id, fo.plan_id, fo.plan_name, fo.price_toman,
    fo.customer_email, fo.status, fo.stock_reserved, fo.activation_guide_sent,
    fo.pro_proof_file_id, fo.pro_proof_note, fo.pro_proof_at, fo.pro_approved_at,
    fo.payment_method, fo.payment_proof_file_id, fo.payment_tracking_code,
    fo.payment_amount_usd, fo.payment_submitted_at, fo.paid_at, fo.admin_note,
    fo.telegram_user_id, fo.telegram_chat_id, fo.telegram_username, fo.source,
    fo.created_at, fo.updated_at, u.email, u.full_name,
    fo.payment_deadline_at, fo.payment_reminder_sent, fo.payment_final_warning_sent,
    fo.last_payment_warning_at, fo.payment_warning_count
`;

async function getDefaultInstructions() {
    const db = getDb();
    const res = await db.exec("SELECT value FROM settings WHERE key = 'family_default_instructions'");
    if (res.length > 0 && res[0].values.length > 0 && res[0].values[0][0]) {
        return res[0].values[0][0];
    }
    return DEFAULT_FAMILY_INSTRUCTIONS;
}

async function getEffectiveInstructions(planInstructions, planId = null) {
    if (planInstructions && planInstructions.trim()) {
        return planInstructions.trim();
    }
    if (planId) {
        const db = getDb();
        const planRes = await db.exec('SELECT instructions FROM family_plans WHERE id = ?', [planId]);
        if (planRes.length > 0 && planRes[0].values.length > 0 && planRes[0].values[0][0]?.trim()) {
            return planRes[0].values[0][0].trim();
        }
    }
    return await getDefaultInstructions();
}

async function getFamilyPlans({ includeInactive = false } = {}) {
    const db = getDb();
    const rate = await paymentService.getWallexRate();
    const whereClause = includeInactive
        ? ''
        : (isUsingPostgres() ? 'WHERE is_active = TRUE' : 'WHERE is_active = 1');

    const res = await db.exec(`
        SELECT id, slug, name, description, price_toman, stock_count, instructions, is_active, sort_order, created_at, updated_at
        FROM family_plans
        ${whereClause}
        ORDER BY sort_order ASC, id ASC
    `);

    const plans = res.length > 0 ? res[0].values.map(r => mapPlanRow(r, rate)) : [];
    const totalStock = plans
        .filter(p => p.isActive)
        .reduce((sum, p) => sum + p.stockCount, 0);

    return { plans, totalStock, rate };
}

async function getFamilyPlanById(planId) {
    const db = getDb();
    const rate = await paymentService.getWallexRate();
    const res = await db.exec(
        `SELECT id, slug, name, description, price_toman, stock_count, instructions, is_active, sort_order, created_at, updated_at
         FROM family_plans WHERE id = ?`,
        [parseInt(planId, 10)]
    );
    if (res.length === 0 || res[0].values.length === 0) return null;
    return mapPlanRow(res[0].values[0], rate);
}

async function getFamilyOrderByOrderId(orderId) {
    const db = getDb();
    const res = await db.exec(
        `SELECT ${ORDER_SELECT_COLS}
         FROM family_orders fo
         LEFT JOIN users u ON fo.user_id = u.id
         WHERE fo.order_id = ?`,
        [orderId]
    );
    if (res.length === 0 || res[0].values.length === 0) return null;
    return mapOrderRow(res[0].values[0]);
}

async function getLatestOrderByTelegramStatus(tgUserId, statuses = []) {
    if (!tgUserId || statuses.length === 0) return null;
    const db = getDb();
    const placeholders = statuses.map(() => '?').join(', ');
    const res = await db.exec(
        `SELECT ${ORDER_SELECT_COLS}
         FROM family_orders fo
         LEFT JOIN users u ON fo.user_id = u.id
         WHERE fo.telegram_user_id = ? AND fo.status IN (${placeholders})
         ORDER BY fo.updated_at DESC, fo.id DESC
         LIMIT 1`,
        [tgUserId, ...statuses]
    );
    if (res.length === 0 || res[0].values.length === 0) return null;
    return mapOrderRow(res[0].values[0]);
}

async function getCardAndCryptoInfo() {
    const db = getDb();
    const settingsRes = await db.exec("SELECT key, value FROM settings WHERE key LIKE 'card_%'");
    const settings = {};
    if (settingsRes.length > 0 && settingsRes[0].values) {
        settingsRes[0].values.forEach(([k, v]) => { settings[k] = v; });
    }
    const rate = await paymentService.getWallexRate();
    return {
        cardNumber: toEnglishDigits(settings.card_number || '6037-9979-1234-5678').replace(/\D/g, ''),
        rawCardNumber: settings.card_number || '6037-9979-1234-5678',
        cardHolder: settings.card_holder || 'مدیریت سیم‌جت',
        bankName: settings.card_bank || 'بانک ملی ایران',
        cardEnabled: settings.card_enabled !== 'false',
        bscAddress: process.env.WALLEX_USDT_BSC_ADDRESS || '0x19b3c81ffe912e995c20cef4db50f289379bd9c7',
        trc20Address: process.env.WALLEX_USDT_TRC20_ADDRESS || 'TD8ue5Ta8S9Hu1K1MwiVmRmKrcTsweD7xP',
        rate
    };
}

async function saveCardSetting(key, value) {
    const db = getDb();
    await db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        [key, String(value)]
    );
    saveDatabase();
}

async function adjustPlanStockByDelta(planId, delta) {
    const db = getDb();
    const numericPlanId = parseInt(planId, 10);
    const plan = await getFamilyPlanById(numericPlanId);
    if (!plan) return null;
    const nextStock = Math.max(0, plan.stockCount + (parseInt(delta, 10) || 0));
    await db.run(
        'UPDATE family_plans SET stock_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [nextStock, numericPlanId]
    );
    saveDatabase();
    return { ...plan, stockCount: nextStock };
}

async function setPlanStockExact(planId, exactStock) {
    const db = getDb();
    const numericPlanId = parseInt(planId, 10);
    const plan = await getFamilyPlanById(numericPlanId);
    if (!plan) return null;
    const nextStock = Math.max(0, parseInt(exactStock, 10) || 0);
    await db.run(
        'UPDATE family_plans SET stock_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [nextStock, numericPlanId]
    );
    saveDatabase();
    return { ...plan, stockCount: nextStock };
}

async function setOrderWaitingPayment(orderId, { setProApproved = false, adminNote = null } = {}) {
    const db = getDb();
    const deadlineIso = computePaymentDeadlineIso(PAYMENT_DEADLINE_HOURS);
    const reminderVal = isUsingPostgres() ? false : 0;

    if (setProApproved) {
        await db.run(
            `UPDATE family_orders
             SET status = 'WAITING_PAYMENT',
                 pro_approved_at = CURRENT_TIMESTAMP,
                 payment_deadline_at = ?,
                 payment_reminder_sent = ?,
                 payment_final_warning_sent = ?,
                 last_payment_warning_at = NULL,
                 payment_warning_count = 0,
                 updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [deadlineIso, reminderVal, reminderVal, orderId]
        );
    } else if (adminNote !== null) {
        await db.run(
            `UPDATE family_orders
             SET status = 'WAITING_PAYMENT',
                 admin_note = ?,
                 payment_deadline_at = ?,
                 payment_reminder_sent = ?,
                 payment_final_warning_sent = ?,
                 last_payment_warning_at = NULL,
                 payment_warning_count = 0,
                 updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [adminNote, deadlineIso, reminderVal, reminderVal, orderId]
        );
    } else {
        await db.run(
            `UPDATE family_orders
             SET status = 'WAITING_PAYMENT',
                 payment_deadline_at = ?,
                 payment_reminder_sent = ?,
                 payment_final_warning_sent = ?,
                 last_payment_warning_at = NULL,
                 payment_warning_count = 0,
                 updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ?`,
            [deadlineIso, reminderVal, reminderVal, orderId]
        );
    }
    saveDatabase();
    return await getFamilyOrderByOrderId(orderId);
}

async function getRecentFamilyOrders(limit = 100) {
    const db = getDb();
    const res = await db.exec(
        `SELECT ${ORDER_SELECT_COLS}
         FROM family_orders fo
         LEFT JOIN users u ON fo.user_id = u.id
         ORDER BY fo.id DESC
         LIMIT ?`,
        [limit]
    );
    return res.length > 0 ? res[0].values.map(mapOrderRow) : [];
}

/**
 * ایجاد سفارش اکانت فمیلی با رزرو اتمیک یک عدد از موجودی عددی پلن
 */
async function createFamilyOrder({
    userId,
    planId,
    email,
    source = 'telegram',
    telegramUserId = null,
    telegramChatId = null,
    telegramUsername = ''
}) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
        return { success: false, message: 'آدرس ایمیل وارد شده معتبر نیست. لطفاً یک ایمیل صحیح مانند example@gmail.com وارد کنید.' };
    }

    const numericPlanId = parseInt(planId, 10);
    if (!numericPlanId) {
        return { success: false, message: 'پلن انتخاب شده نامعتبر است.' };
    }

    const db = getDb();
    let planRow;

    if (isUsingPostgres()) {
        const decRes = await db.exec(
            `UPDATE family_plans
             SET stock_count = stock_count - 1, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND is_active = TRUE AND stock_count > 0
             RETURNING id, name, price_toman, stock_count`,
            [numericPlanId]
        );
        if (decRes.length === 0 || decRes[0].values.length === 0) {
            const exists = await getFamilyPlanById(numericPlanId);
            if (!exists || !exists.isActive) {
                return { success: false, message: 'این پلن در حال حاضر غیرفعال یا نامعتبر است.' };
            }
            return { success: false, message: `موجودی «${exists.name}» در حال حاضر به اتمام رسیده است.` };
        }
        planRow = decRes[0].values[0];
    } else {
        const existing = await getFamilyPlanById(numericPlanId);
        if (!existing || !existing.isActive) {
            return { success: false, message: 'این پلن در حال حاضر غیرفعال یا نامعتبر است.' };
        }
        if (existing.stockCount <= 0) {
            return { success: false, message: `موجودی «${existing.name}» در حال حاضر به اتمام رسیده است.` };
        }
        await db.run(
            `UPDATE family_plans SET stock_count = stock_count - 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND stock_count > 0`,
            [numericPlanId]
        );
        planRow = [existing.id, existing.name, existing.priceToman, existing.stockCount - 1];
    }

    const [pId, pName, pPrice] = planRow;
    const priceToman = Math.round(parseFloat(pPrice || 0));
    const orderId = 'FAM_' + Date.now().toString().slice(-6) + Math.floor(10 + Math.random() * 89);

    const stockReservedVal = isUsingPostgres() ? true : 1;

    await db.run(
        `INSERT INTO family_orders (
            order_id, user_id, plan_id, plan_name, price_toman, customer_email,
            status, stock_reserved, telegram_user_id, telegram_chat_id, telegram_username, source
         ) VALUES (?, ?, ?, ?, ?, ?, 'WAITING_ACTIVATION', ?, ?, ?, ?, ?)`,
        [
            orderId,
            userId || null,
            pId,
            pName,
            priceToman,
            cleanEmail,
            stockReservedVal,
            telegramUserId,
            telegramChatId,
            telegramUsername || '',
            source
        ]
    );
    saveDatabase();

    const order = await getFamilyOrderByOrderId(orderId);
    return { success: true, order };
}

/**
 * بازگرداندن موجودی رزروشده فقط یک‌بار (جلوگیری از دوباره‌افزایی)
 */
async function restoreOrderStock(orderId) {
    const db = getDb();
    if (isUsingPostgres()) {
        const res = await db.exec(
            `UPDATE family_orders
             SET stock_reserved = FALSE, updated_at = CURRENT_TIMESTAMP
             WHERE order_id = ? AND stock_reserved = TRUE
             RETURNING plan_id`,
            [orderId]
        );
        if (res.length > 0 && res[0].values.length > 0 && res[0].values[0][0]) {
            await db.run(
                `UPDATE family_plans SET stock_count = stock_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [res[0].values[0][0]]
            );
            return true;
        }
        return false;
    } else {
        const ord = await getFamilyOrderByOrderId(orderId);
        if (ord && ord.stockReserved && ord.planId) {
            await db.run(`UPDATE family_orders SET stock_reserved = 0, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`, [orderId]);
            await db.run(`UPDATE family_plans SET stock_count = stock_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [ord.planId]);
            saveDatabase();
            return true;
        }
        return false;
    }
}

module.exports = {
    DEFAULT_FAMILY_INSTRUCTIONS,
    STATUS_LABELS_FA,
    ORDER_SELECT_COLS,
    PAYMENT_DEADLINE_HOURS,
    SUPPORT_TELEGRAM_ID,
    SUPPORT_TELEGRAM_USERNAME,
    SUPPORT_TELEGRAM_URL,
    computePaymentDeadlineIso,
    formatTehranTime,
    formatTehranDateTime,
    formatRemainingTimeFa,
    escapeHtml,
    toEnglishDigits,
    formatCardDashed,
    parseNumericInput,
    formatToman,
    toBool,
    isValidEmail,
    mapPlanRow,
    mapOrderRow,
    getDefaultInstructions,
    getEffectiveInstructions,
    getFamilyPlans,
    getFamilyPlanById,
    getFamilyOrderByOrderId,
    getLatestOrderByTelegramStatus,
    getCardAndCryptoInfo,
    saveCardSetting,
    adjustPlanStockByDelta,
    setPlanStockExact,
    setOrderWaitingPayment,
    getRecentFamilyOrders,
    createFamilyOrder,
    restoreOrderStock
};
