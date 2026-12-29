const { Markup } = require('telegraf');
const {
    escapeHtml,
    formatToman,
    formatTehranTime,
    PAYMENT_DEADLINE_HOURS,
    SUPPORT_TELEGRAM_USERNAME,
    SUPPORT_TELEGRAM_URL,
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
        `──────────────\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `💰 <b>مبلغ (پس از پرو شدن):</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `🌐 <b>منبع ثبت:</b> ${order.source === 'web' ? 'وب‌سایت' : 'ربات تلگرام'}\n` +
        `👤 <b>کاربر:</b> ${tgUserInfo}\n\n` +
        `📧 <b>ایمیل مشتری (برای کپی ضربه بزنید):</b>\n` +
        `👉 <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `──────────────\n` +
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
        `──────────────\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `📌 <b>راهنمای فعال‌سازی و بررسی پرو شدن:</b>\n` +
        `${escapeHtml(guideText)}\n\n` +
        `──────────────\n` +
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
        `──────────────\n\n` +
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
    const deadlineClock = formatTehranTime(order.paymentDeadlineAt);
    const deadlineLine = deadlineClock
        ? `⏰ <b>مهلت واریز: ${PAYMENT_DEADLINE_HOURS} ساعت</b> (تا ساعت <b>${deadlineClock}</b> به وقت تهران)\n⚠️ <i>تا زمان ارسال رسید پرداخت، هر یک ساعت اخطار یادآوری برای شما ارسال می‌شود.</i>\n\n`
        : `⏰ <b>مهلت واریز: ${PAYMENT_DEADLINE_HOURS} ساعت</b>\n⚠️ <i>تا زمان ارسال رسید پرداخت، هر یک ساعت اخطار یادآوری برای شما ارسال می‌شود.</i>\n\n`;

    const msg =
        `✅ <b>تایید شد! اکانت شما پرو شده است 🎉</b>\n` +
        `──────────────\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
        `💵 <b>مبلغ قابل واریز:</b>\n` +
        `👉 <b><code>${formatToman(order.priceToman)} تومان</code></b>\n` +
        `<i>(معادل تقریبی: ${priceUsd} USDT با نرخ لحظه‌ای ${formatToman(payInfo.rate)} تومان)</i>\n\n` +
        `${deadlineLine}` +
        `──────────────\n` +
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

    const deadlineClock = formatTehranTime(order.paymentDeadlineAt);
    const deadlineNote = deadlineClock
        ? `\n⏰ <b>مهلت جدید واریز: ${PAYMENT_DEADLINE_HOURS} ساعت</b> (تا ساعت <b>${deadlineClock}</b> به وقت تهران)\n`
        : '';

    const msg =
        `⚠️ <b>رسید پرداخت تایید نشد</b>\n` +
        `──────────────\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `💵 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `${reasonBlock}${deadlineNote}\n` +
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
        `──────────────\n\n` +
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
        `──────────────\n\n` +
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
        `──────────────\n\n` +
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
        `──────────────\n\n` +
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

/**
 * یادآوری ۳۰ دقیقه‌ای و هشدار نهایی ۱۰ دقیقه‌ای قبل از پایان مهلت ۲ ساعته پرداخت
 */
async function sendFamilyPaymentReminderMessage(order, minsLeft, isFinalWarning = false) {
    const bot = getBotInstance();
    if (!bot) return false;
    const adminId = getAdminId();

    const payInfo = await getCardAndCryptoInfo();
    const deadlineClock = formatTehranTime(order.paymentDeadlineAt);
    const minsFa = String(minsLeft).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

    if (order.telegramChatId) {
        const msg = isFinalWarning
            ? `🚨 <b>اخطار نهایی! مهلت واریز رو به پایان است</b>\n` +
              `──────────────\n\n` +
              `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
              `💵 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n\n` +
              `⚠️ تنها حدود <b>${minsFa} دقیقه</b>${deadlineClock ? ` (تا ساعت <b>${deadlineClock}</b>)` : ''} فرصت باقی مانده است!\n` +
              `در صورت عدم واریز و ارسال رسید، سفارش شما به‌صورت خودکار لغو خواهد شد.`
            : `⏰ <b>یادآوری مهلت واریز سفارش جمنای فمیلی</b>\n` +
              `──────────────\n\n` +
              `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
              `💵 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n\n` +
              `تنها حدود <b>${minsFa} دقیقه</b>${deadlineClock ? ` (تا ساعت <b>${deadlineClock}</b>)` : ''} از مهلت ۲ ساعته پرداخت باقی مانده است.\n` +
              `لطفاً برای جلوگیری از لغو خودکار سفارش، مبلغ را واریز و رسید را ارسال فرمایید:`;

        const buttons = [];
        if (payInfo.cardEnabled) {
            buttons.push([Markup.button.callback('💳 واریز کارت به کارت (شتاب)', `fam_pay_card_${order.orderId}`)]);
        }
        buttons.push([Markup.button.callback('🪙 پرداخت با تتر (USDT)', `fam_pay_crypto_${order.orderId}`)]);
        buttons.push([Markup.button.url(`💬 پشتیبانی مستقیم (@${SUPPORT_TELEGRAM_USERNAME})`, SUPPORT_TELEGRAM_URL)]);

        try {
            await bot.telegram.sendMessage(order.telegramChatId, msg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard(buttons)
            });
        } catch (err) {
            console.error('sendFamilyPaymentReminderMessage user error:', err.message);
        }
    }

    if (isFinalWarning && adminId) {
        const userHandle = order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'ندارد';
        const adminMsg =
            `🚨 <b>نزدیک شدن به ددلاین واریز (کمتر از ${minsFa} دقیقه)</b>\n` +
            `──────────────\n\n` +
            `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
            `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
            `👤 <b>کاربر:</b> ${userHandle} (<code>${order.telegramUserId || ''}</code>)\n` +
            `💵 <b>مبلغ:</b> ${formatToman(order.priceToman)} تومان\n` +
            (deadlineClock ? `⏰ <b>ددلاین:</b> ساعت <b>${deadlineClock}</b>\n` : '') +
            `\n<i>اخطار نهایی برای کاربر ارسال شد.</i>`;
        try {
            await bot.telegram.sendMessage(adminId, adminMsg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔄 تمدید ۲ ساعت دیگر', `fam_adm_extend_${order.orderId}`)]
                ])
            });
        } catch (err) {
            console.error('sendFamilyPaymentReminderMessage admin error:', err.message);
        }
    }

    return true;
}

/**
 * اطلاع‌رسانی انقضای مهلت ۲ ساعته به مشتری و ادمین
 */
async function sendFamilyPaymentExpiredMessages(order) {
    const bot = getBotInstance();
    if (!bot) return false;
    const adminId = getAdminId();

    if (order.telegramChatId) {
        const userMsg =
            `⏰ <b>پایان مهلت ۲ ساعته واریز</b>\n` +
            `──────────────\n\n` +
            `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
            `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
            `مهلت ۲ ساعته واریز برای این سفارش به پایان رسید و سفارش به‌صورت خودکار لغو گردید.\n` +
            `اگر همچنان قصد فعال‌سازی دارید یا مبلغ را واریز کرده‌اید، با پشتیبانی (<b>@${SUPPORT_TELEGRAM_USERNAME}</b>) در ارتباط باشید تا مهلت شما تمدید شود.`;
        try {
            await bot.telegram.sendMessage(order.telegramChatId, userMsg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.url(`💬 پشتیبانی مستقیم (@${SUPPORT_TELEGRAM_USERNAME})`, SUPPORT_TELEGRAM_URL)],
                    [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
                ])
            });
        } catch (err) {
            console.error('sendFamilyPaymentExpiredMessages user error:', err.message);
        }
    }

    if (adminId) {
        const userHandle = order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'ندارد';
        const adminMsg =
            `⏰ <b>انقضای مهلت ۲ ساعته پرداخت (لغو خودکار)</b>\n` +
            `──────────────\n\n` +
            `🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
            `📦 <b>پلن:</b> ${escapeHtml(order.planName)}\n` +
            `💰 <b>مبلغ:</b> ${formatToman(order.priceToman)} تومان\n` +
            `📧 <b>ایمیل (در صورت نیاز از گروه فمیلی حذف کنید):</b>\n👉 <code>${escapeHtml(order.customerEmail)}</code>\n` +
            `👤 <b>کاربر:</b> ${userHandle} (<code>${order.telegramUserId || ''}</code>)\n\n` +
            `⚠️ موجودی تا تایید حذف ایمیل توسط شما برگردانده نشده است:`;
        try {
            await bot.telegram.sendMessage(adminId, adminMsg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔄 تمدید ۲ ساعت دیگر', `fam_adm_extend_${order.orderId}`)],
                    [Markup.button.callback('♻️ حذف شد — برگشت ۱ عدد به موجودی', `fam_adm_restock_${order.orderId}`)]
                ])
            });
        } catch (err) {
            console.error('sendFamilyPaymentExpiredMessages admin error:', err.message);
        }
    }

    return true;
}

/**
 * ارسال اخطار ساعتی عدم پرداخت پس از فعال‌سازی تا زمان ارسال رسید پرداخت
 */
async function sendFamilyHourlyPaymentWarning(order, { warningCount = 1, isOverdue = false, notifyAdmin = false } = {}) {
    const bot = getBotInstance();
    if (!bot) return { sent: false, blocked: false };
    const adminId = getAdminId();
    const RLM = '\u200F';
    const toFa = s => String(s).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

    const payInfo = await getCardAndCryptoInfo();
    const priceUsd = payInfo.rate > 0 ? (order.priceToman / payInfo.rate).toFixed(2) : '0.00';
    const deadlineClock = formatTehranTime(order.paymentDeadlineAt);

    let userSent = false;
    let blocked = false;

    if (order.telegramChatId) {
        const header = isOverdue
            ? `${RLM}🚨 <b>اخطار عدم پرداخت (شماره ${toFa(warningCount)}) — گذشته از مهلت ۲ ساعته!</b>`
            : `${RLM}⏰ <b>یادآوری و اخطار عدم پرداخت (شماره ${toFa(warningCount)})</b>`;

        const statusNote = isOverdue
            ? `${RLM}⚠️ اکانت جمنای فمیلی شما فعال شده، اما هنوز رسید پرداخت ارسال نکرده‌اید و از مهلت ۲ ساعته گذشته است.\n` +
              `${RLM}لطفاً هرچه سریع‌تر مبلغ را واریز کرده و <b>عکس رسید یا کد پیگیری</b> را همینجا ارسال فرمایید تا دسترسی شما قطع نشود.`
            : `${RLM}⏳ اکانت جمنای فمیلی شما فعال شده و هنوز رسید پرداخت ارسال نکرده‌اید.` +
              (deadlineClock ? `\n${RLM}⏰ مهلت پرداخت: تا ساعت <b>${deadlineClock}</b> به وقت تهران.` : '') +
              `\n${RLM}تا زمان ارسال رسید، این یادآوری هر یک ساعت ارسال می‌شود.`;

        const msg =
            `${header}\n` +
            `──────────────\n\n` +
            `${RLM}🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
            `${RLM}📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
            `${RLM}📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
            `${RLM}💵 <b>مبلغ قابل واریز:</b> <b>${formatToman(order.priceToman)} تومان</b> <i>(≈ ${priceUsd} USDT)</i>\n\n` +
            `${statusNote}`;

        const buttons = [];
        if (payInfo.cardEnabled) {
            buttons.push([Markup.button.callback(`${RLM}واریز کارت به کارت (شتاب) 💳`, `fam_pay_card_${order.orderId}`)]);
        }
        buttons.push([Markup.button.callback(`${RLM}پرداخت با تتر (USDT) 🪙`, `fam_pay_crypto_${order.orderId}`)]);
        buttons.push([Markup.button.url(`${RLM}پشتیبانی مستقیم (@${SUPPORT_TELEGRAM_USERNAME}) 💬`, SUPPORT_TELEGRAM_URL)]);

        try {
            await bot.telegram.sendMessage(order.telegramChatId, msg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard(buttons)
            });
            userSent = true;
        } catch (err) {
            const code = err?.response?.error_code;
            if (code === 403) {
                blocked = true;
            }
            console.error(`sendFamilyHourlyPaymentWarning user error (${order.orderId}):`, err.message);
        }
    }

    if (notifyAdmin && adminId) {
        const userHandle = order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'ندارد';
        const adminMsg =
            `${RLM}🚨 <b>عدم پرداخت سفارش پس از فعال‌سازی (اخطار #${toFa(warningCount)})</b>\n` +
            `──────────────\n\n` +
            `${RLM}🔖 <b>سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
            `${RLM}📦 <b>پلن:</b> ${escapeHtml(order.planName)}\n` +
            `${RLM}💰 <b>مبلغ:</b> ${formatToman(order.priceToman)} تومان\n` +
            `${RLM}📧 <b>ایمیل مشتری:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
            `${RLM}👤 <b>کاربر:</b> ${userHandle} (<code>${order.telegramUserId || ''}</code>)\n` +
            (blocked ? `${RLM}⚠️ <i>کاربر ربات را بلاک کرده است؛ پیام به او نرسید.</i>\n` : '') +
            `\n${RLM}<i>تا ارسال رسید توسط کاربر، هر یک ساعت اخطار برای او ارسال می‌شود.</i>`;
        try {
            await bot.telegram.sendMessage(adminId, adminMsg, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback(`${RLM}تایید تسویه و تکمیل ✅`, `fam_adm_approvepay_${order.orderId}`)],
                    [Markup.button.callback(`${RLM}لغو سفارش و برگشت موجودی ❌`, `fam_adm_cancel_${order.orderId}`)]
                ])
            });
        } catch (err) {
            console.error('sendFamilyHourlyPaymentWarning admin error:', err.message);
        }
    }

    return { sent: userSent, blocked };
}

module.exports = {
    notifyAdminNewFamilyOrder,
    sendFamilyActivationMessage,
    sendFamilyProRejectedMessage,
    sendFamilyPaymentRequestMessage,
    sendFamilyPaymentRejectedMessage,
    sendFamilyPaymentReminderMessage,
    sendFamilyHourlyPaymentWarning,
    sendFamilyPaymentExpiredMessages,
    sendFamilyCompletedMessage,
    sendFamilyCancelledMessage,
    notifyAdminProProof,
    notifyAdminFamilyPaymentProof
};
