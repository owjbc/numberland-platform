const { Markup } = require('telegraf');
const {
    escapeHtml,
    formatToman,
    getCardAndCryptoInfo
} = require('./familyService');

function getAdminId() {
    return process.env.TELEGRAM_ADMIN_ID ? parseInt(process.env.TELEGRAM_ADMIN_ID, 10) : 7725037224;
}

function getBotInstance() {
    // Lazy require avoids circular dependency with telegramBot.js
    const { getBot } = require('./telegramBot');
    return getBot();
}

/**
 * اطلاع‌رسانی به ادمین هنگام ثبت سفارش جدید اکانت فمیلی
 */
async function notifyAdminNewFamilyOrder(order) {
    const bot = getBotInstance();
    const adminId = getAdminId();
    if (!bot || !adminId) return false;

    const tgUserInfo = order.telegramUserId
        ? `${order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'بدون یوزرنیم'} (<code>${order.telegramUserId}</code>)`
        : '<i>ثبت‌شده از وب‌سایت (هنوز ربات را باز نکرده)</i>';

    const msg =
        `👨‍👩‍👧‍👦 <b>سفارش جدید اکانت فمیلی!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `💰 <b>مبلغ (پس از پرو شدن):</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `🌐 <b>منبع ثبت:</b> ${order.source === 'web' ? 'وب‌سایت' : 'ربات تلگرام'}\n` +
        `👤 <b>کاربر:</b> ${tgUserInfo}\n\n` +
        `📧 <b>ایمیل مشتری (برای کپی ضربه بزنید):</b>\n` +
        `👉 <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👇 <i>پس از فعال‌سازی/ارسال دعوت روی ایمیل بالا، یکی از دکمه‌های زیر را بزنید:</i>`;

    try {
        await bot.telegram.sendMessage(adminId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('✅ فعال شد — ارسال راهنما', `fam_adm_activate_${order.orderId}`)],
                [Markup.button.callback('✍️ فعال شد + راهنمای دلخواه', `fam_adm_custom_${order.orderId}`)],
                [Markup.button.callback('❌ لغو سفارش و برگشت موجودی', `fam_adm_cancel_${order.orderId}`)]
            ])
        });
        return true;
    } catch (err) {
        console.error('notifyAdminNewFamilyOrder error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام فعال‌سازی و راهنما به کاربر در تلگرام
 */
async function sendFamilyActivationMessage(order, guideText) {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const msg =
        `🎉 <b>اکانت جمنای فمیلی شما فعال‌سازی / دعوت شد!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `📌 <b>راهنمای فعال‌سازی و بررسی پرو شدن:</b>\n` +
        `${escapeHtml(guideText)}\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📸 <b>مرحله بعد (مهم):</b>\n` +
        `وارد <b>gemini.google.com</b> شوید، روی <b>نشان دایره‌ای اکانتتان</b> (گوشه بالا) بزنید و اسکرین‌شات واضحی که ایمیل و وضعیت <b>PRO</b> در آن دیده شود همینجا بفرستید.\n` +
        `پس از تایید ما که اکانت شما پرو شده، مبلغ (<b>${formatToman(order.priceToman)} تومان</b>) را کارت به کارت یا با تتر واریز می‌کنید.`;

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('📸 ارسال عکس پرو شدن اکانت', `fam_send_proof_${order.orderId}`)],
                [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
            ])
        });
        return true;
    } catch (err) {
        console.error('sendFamilyActivationMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام رد عکس پرو شدن اکانت و درخواست عکس جدید
 */
async function sendFamilyProRejectedMessage(order, reason = '') {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const reasonBlock = reason && reason.trim()
        ? `\n📝 <b>توضیح مدیریت:</b> ${escapeHtml(reason.trim())}\n`
        : '';

    const msg =
        `⚠️ <b>عکس پرو شدن اکانت نیاز به ارسال مجدد دارد</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `${reasonBlock}\n` +
        `📸 <b>نحوه گرفتن اسکرین‌شات صحیح:</b>\n` +
        `۱. وارد <b>gemini.google.com</b> یا اپلیکیشن جمنای شوید.\n` +
        `۲. گوشه بالا روی <b>نشان دایره‌ای اکانت خود</b> بزنید.\n` +
        `۳. عکسی بفرستید که هم <b>ایمیل/آواتار حساب</b> و هم وضعیت <b>PRO</b> کاملاً خوانا باشد.`;

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('📸 ارسال عکس جدید', `fam_send_proof_${order.orderId}`)],
                [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
            ])
        });
        return true;
    } catch (err) {
        console.error('sendFamilyProRejectedMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام «اکانتت پرو شده — حالا مبلغ رو واریز کن» همراه با روش‌های پرداخت
 */
async function sendFamilyPaymentRequestMessage(order) {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const payInfo = await getCardAndCryptoInfo();
    const priceUsd = payInfo.rate > 0 ? (order.priceToman / payInfo.rate).toFixed(2) : '0.00';

    const msg =
        `✅ <b>تایید شد! اکانت شما پرو شده است 🎉</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `💵 <b>مبلغ قابل واریز:</b>\n` +
        `👉 <b><code>${formatToman(order.priceToman)} تومان</code></b>\n` +
        `<i>(معادل تقریبی: ${priceUsd} USDT با نرخ لحظه‌ای ${formatToman(payInfo.rate)} تومان)</i>\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👇 <b>حالا لطفاً مبلغ را واریز کنید و روش پرداخت را انتخاب نمایید:</b>`;

    const buttons = [];
    if (payInfo.cardEnabled) {
        buttons.push([Markup.button.callback('💳 واریز کارت به کارت (شتاب)', `fam_pay_card_${order.orderId}`)]);
    }
    buttons.push([Markup.button.callback('🪙 پرداخت با تتر (USDT)', `fam_pay_crypto_${order.orderId}`)]);
    buttons.push([Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]);

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard(buttons)
        });
        return true;
    } catch (err) {
        console.error('sendFamilyPaymentRequestMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام رد رسید پرداخت و درخواست ارسال مجدد
 */
async function sendFamilyPaymentRejectedMessage(order, reason = '') {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const reasonBlock = reason && reason.trim()
        ? `\n📝 <b>توضیح مدیریت:</b> ${escapeHtml(reason.trim())}\n`
        : '';

    const msg =
        `⚠️ <b>رسید پرداخت تایید نشد</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `💵 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `${reasonBlock}\n` +
        `لطفاً اطلاعات واریز را بررسی کرده و مجدداً روش پرداخت و رسید/کد پیگیری معتبر را ارسال فرمایید.`;

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [
                    Markup.button.callback('💳 کارت به کارت', `fam_pay_card_${order.orderId}`),
                    Markup.button.callback('🪙 تتر (USDT)', `fam_pay_crypto_${order.orderId}`)
                ],
                [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
            ])
        });
        return true;
    } catch (err) {
        console.error('sendFamilyPaymentRejectedMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام تکمیل نهایی سفارش اکانت فمیلی
 */
async function sendFamilyCompletedMessage(order) {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const msg =
        `🎉 <b>پرداخت شما تایید و سفارش تکمیل شد!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل فعال‌شده:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `💰 <b>مبلغ تسویه‌شده:</b> <b>${formatToman(order.priceToman)} تومان</b>\n\n` +
        `✨ ممنون از اعتماد و خرید شما! در صورت نیاز به پشتیبانی در هر زمان با ما در ارتباط باشید.`;

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
            ])
        });
        return true;
    } catch (err) {
        console.error('sendFamilyCompletedMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال پیام لغو سفارش به کاربر
 */
async function sendFamilyCancelledMessage(order, reason = '') {
    const bot = getBotInstance();
    if (!bot || !order.telegramChatId) return false;

    const reasonBlock = reason && reason.trim()
        ? `\n📝 <b>دلیل:</b> ${escapeHtml(reason.trim())}\n`
        : '';

    const msg =
        `❌ <b>سفارش اکانت فمیلی لغو شد</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `${reasonBlock}\n` +
        `در صورت تمایل می‌توانید مجدداً از منوی «اکانت‌های فمیلی» سفارش ثبت کنید یا با پشتیبانی در تماس باشید.`;

    try {
        await bot.telegram.sendMessage(order.telegramChatId, msg, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('👨‍👩‍👧‍👦 مشاهده اکانت‌های فمیلی', 'action_family_menu')],
                [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
            ])
        });
        return true;
    } catch (err) {
        console.error('sendFamilyCancelledMessage error:', err.message);
        return false;
    }
}

/**
 * ارسال عکس پرو شدن اکانت برای ادمین جهت بررسی و تایید
 */
async function notifyAdminProProof(order, photoFileId, captionNote = '') {
    const bot = getBotInstance();
    const adminId = getAdminId();
    if (!bot || !adminId) return false;

    const userHandle = order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'ندارد';
    const noteBlock = captionNote ? `\n📝 <b>توضیح کاربر:</b> ${escapeHtml(captionNote)}` : '';

    const caption =
        `📸 <b>عکس پرو شدن اکانت فمیلی — نیازمند تایید</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `💰 <b>مبلغ قابل دریافت:</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `👤 <b>کاربر:</b> ${userHandle} (<code>${order.telegramUserId || ''}</code>)` +
        `${noteBlock}\n\n` +
        `👇 <i>اگر اکانت پرو شده است، تایید کنید تا پیام درخواست واریز برای کاربر ارسال شود:</i>`;

    try {
        await bot.telegram.sendPhoto(adminId, photoFileId, {
            caption,
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('✅ تایید پرو شدن و درخواست واریز', `fam_adm_approvepro_${order.orderId}`)],
                [Markup.button.callback('🔄 رد عکس — درخواست مجدد', `fam_adm_rejectpro_${order.orderId}`)],
                [Markup.button.callback('❌ لغو سفارش', `fam_adm_cancel_${order.orderId}`)]
            ])
        });
        return true;
    } catch (err) {
        console.error('notifyAdminProProof error:', err.message);
        return false;
    }
}

/**
 * ارسال رسید/کد پیگیری پرداخت اکانت فمیلی برای ادمین جهت تایید نهایی
 */
async function notifyAdminFamilyPaymentProof(order, { photoFileId = null, trackingCode = '', method = 'card', amountUsd = null } = {}) {
    const bot = getBotInstance();
    const adminId = getAdminId();
    if (!bot || !adminId) return false;

    const userHandle = order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'ندارد';
    const methodLabel = method === 'crypto' ? '🪙 تتر (USDT)' : '💳 کارت به کارت (شتاب)';
    const usdLine = amountUsd ? ` (≈ ${Number(amountUsd).toFixed(2)} USDT)` : '';

    const caption =
        `💰 <b>رسید پرداخت سفارش اکانت فمیلی!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `💵 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>${usdLine}\n` +
        `🏦 <b>روش پرداخت:</b> ${methodLabel}\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `👤 <b>کاربر:</b> ${userHandle} (<code>${order.telegramUserId || ''}</code>)\n` +
        `🔢 <b>کد پیگیری / TXID:</b>\n<code>${escapeHtml(trackingCode || 'دارای تصویر رسید')}</code>\n\n` +
        `👇 <i>پس از بررسی واریز، یکی از دکمه‌های زیر را بزنید:</i>`;

    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ تایید واریز و تکمیل سفارش', `fam_adm_approvepay_${order.orderId}`)],
        [Markup.button.callback('🔄 رد رسید — درخواست مجدد', `fam_adm_rejectpay_${order.orderId}`)]
    ]);

    try {
        if (photoFileId) {
            await bot.telegram.sendPhoto(adminId, photoFileId, {
                caption,
                parse_mode: 'HTML',
                ...kb
            });
        } else {
            await bot.telegram.sendMessage(adminId, caption, {
                parse_mode: 'HTML',
                ...kb
            });
        }
        return true;
    } catch (err) {
        console.error('notifyAdminFamilyPaymentProof error:', err.message);
        return false;
    }
}

module.exports = {
    notifyAdminNewFamilyOrder,
    sendFamilyActivationMessage,
    sendFamilyProRejectedMessage,
    sendFamilyPaymentRequestMessage,
    sendFamilyPaymentRejectedMessage,
    sendFamilyCompletedMessage,
    sendFamilyCancelledMessage,
    notifyAdminProProof,
    notifyAdminFamilyPaymentProof
};
