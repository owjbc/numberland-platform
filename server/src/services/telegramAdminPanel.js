const { Markup } = require('telegraf');
const { getDb, saveDatabase, isUsingPostgres } = require('../database');
const {
    STATUS_LABELS_FA,
    escapeHtml,
    formatToman,
    formatTehranTime,
    formatTehranDateTime,
    formatRemainingTimeFa,
    formatCardDashed,
    parseNumericInput,
    toEnglishDigits,
    getDefaultInstructions,
    getFamilyPlans,
    getFamilyPlanById,
    getFamilyOrderByOrderId,
    getRecentFamilyOrders,
    getCardAndCryptoInfo,
    saveCardSetting,
    adjustPlanStockByDelta,
    setPlanStockExact
} = require('./familyService');

function safeEditOrReply(ctx, html, keyboard, isEdit = false) {
    if (isEdit && ctx.callbackQuery) {
        return ctx.editMessageText(html, {
            parse_mode: 'HTML',
            ...keyboard
        }).catch(() => ctx.reply(html, { parse_mode: 'HTML', ...keyboard }));
    }
    return ctx.reply(html, { parse_mode: 'HTML', ...keyboard });
}

async function sendAdminHome(ctx, isEdit = false, { userStates, getMainKeyboard } = {}) {
    if (userStates && ctx.from?.id) userStates.delete(ctx.from.id);

    const { plans, totalStock } = await getFamilyPlans({ includeInactive: true });
    const orders = await getRecentFamilyOrders(200);
    const card = await getCardAndCryptoInfo();

    const waitingActivation = orders.filter(o => o.status === 'WAITING_ACTIVATION').length;
    const proReview = orders.filter(o => o.status === 'PRO_PROOF_PENDING_REVIEW').length;
    const payReview = orders.filter(o => o.status === 'PAYMENT_PENDING_REVIEW').length;
    const waitingPayOrders = orders
        .filter(o => o.status === 'WAITING_PAYMENT' && o.paymentDeadlineAt)
        .sort((a, b) => new Date(a.paymentDeadlineAt) - new Date(b.paymentDeadlineAt));
    const openCount = orders.filter(o => !['COMPLETED', 'CANCELLED'].includes(o.status)).length;
    const completed = orders.filter(o => o.status === 'COMPLETED').length;

    const nearestDeadlineLine = waitingPayOrders.length > 0
        ? `\n⏰ <b>نزدیک‌ترین ددلاین:</b> <code>${escapeHtml(waitingPayOrders[0].orderId)}</code> تا ساعت <b>${formatTehranTime(waitingPayOrders[0].paymentDeadlineAt)}</b> (${formatRemainingTimeFa(waitingPayOrders[0].paymentDeadlineAt)})`
        : '';

    const planSummary = plans.length > 0
        ? plans.map(p => `${p.isActive ? '🟢' : '🔴'} ${escapeHtml(p.name)}: <b>${p.stockCount} عدد</b> — ${formatToman(p.priceToman)} ت`).join('\n')
        : '<i>هیچ پلنی ثبت نشده است.</i>';

    const cardStatusBadge = card.cardEnabled ? '🟢 فعال' : '🔴 غیرفعال';

    const html =
        `👑 <b>پنل مدیریت جامع جمنای فمیلی</b>\n` +
        `──────────────\n\n` +
        `📦 <b>موجودی کل عددی (پلن‌های فعال):</b> <b>${totalStock} عدد</b>\n` +
        `${planSummary}\n\n` +
        `📊 <b>وضعیت سفارشات:</b>\n` +
        `├ ⏳ نیاز به فعال‌سازی: <b>${waitingActivation}</b>\n` +
        `├ 📸 عکس پرو در انتظار تایید: <b>${proReview}</b>\n` +
        `├ 💰 رسید واریز در انتظار تایید: <b>${payReview}</b>\n` +
        `├ ⏰ منتظر واریز (دارای ددلاین): <b>${waitingPayOrders.length}</b>\n` +
        `╰ ✅ تکمیل‌شده: <b>${completed}</b>${nearestDeadlineLine}\n\n` +
        `💳 <b>کارت به کارت:</b> ${cardStatusBadge}\n` +
        `▫️ <code>${escapeHtml(card.rawCardNumber)}</code> — ${escapeHtml(card.cardHolder)} (${escapeHtml(card.bankName)})`;

    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('\u200Fخریدها و ددلاین کاربران ⏰', 'adm_purchases')],
        [Markup.button.callback('\u200Fسفارشات باز (' + openCount + ') 📋', 'adm_orders')],
        [Markup.button.callback('\u200Fمدیریت موجودی و قیمت پلن‌ها 📦', 'adm_plans')],
        [Markup.button.callback('\u200Fافزودن پلن جدید ➕', 'adm_add_plan')],
        [Markup.button.callback('\u200Fتنظیمات شماره کارت به کارت 💳', 'adm_card')],
        [Markup.button.callback('\u200Fویرایش راهنمای فعال‌سازی 📝', 'adm_guide')],
        [
            Markup.button.callback('\u200Fبروزرسانی 🔄', 'adm_home'),
            Markup.button.callback('\u200Fمنوی اصلی 🏠', 'back_to_main')
        ]
    ]);

    if (!isEdit && getMainKeyboard) {
        return ctx.reply(html, {
            parse_mode: 'HTML',
            ...getMainKeyboard(true),
            ...kb
        });
    }
    return safeEditOrReply(ctx, html, kb, isEdit);
}

async function sendAdminPlansList(ctx, isEdit = true) {
    const { plans, totalStock } = await getFamilyPlans({ includeInactive: true });

    let html =
        `📦 <b>مدیریت موجودی و قیمت پلن‌های جمنای فمیلی</b>\n` +
        `──────────────\n` +
        `موجودی کل پلن‌های فعال: <b>${totalStock} عدد</b>\n\n` +
        `👇 <i>برای افزودن/کاستن اکانت، تغییر قیمت یا ویرایش هر پلن روی آن بزنید:</i>`;

    const RLM = '\u200F';
    const buttons = plans.map(p => [
        Markup.button.callback(
            `${RLM}${p.name} • ${p.stockCount} عدد • ${formatToman(p.priceToman)} ت ${p.isActive ? '🟢' : '🔴'}`,
            `adm_plan_${p.id}`
        )
    ]);
    buttons.push([Markup.button.callback('➕ افزودن پلن جدید', 'adm_add_plan')]);
    buttons.push([Markup.button.callback('🔙 بازگشت به پنل مدیریت', 'adm_home')]);

    return safeEditOrReply(ctx, html, Markup.inlineKeyboard(buttons), isEdit);
}

async function sendAdminPlanDetail(ctx, planId, isEdit = true) {
    const plan = await getFamilyPlanById(planId);
    if (!plan) {
        return safeEditOrReply(
            ctx,
            '⚠️ پلن مورد نظر یافت نشد.',
            Markup.inlineKeyboard([[Markup.button.callback('🔙 بازگشت', 'adm_plans')]]),
            isEdit
        );
    }

    const instrPreview = plan.instructions
        ? escapeHtml(plan.instructions.slice(0, 120)) + (plan.instructions.length > 120 ? '...' : '')
        : '<i>(از راهنمای پیش‌فرض استفاده می‌شود)</i>';

    const html =
        `⚙️ <b>ویرایش پلن #${plan.id}</b>\n` +
        `──────────────\n\n` +
        `📌 <b>نام:</b> <b>${escapeHtml(plan.name)}</b>\n` +
        `💰 <b>قیمت:</b> <b>${formatToman(plan.priceToman)} تومان</b> (≈ $${plan.priceUsd.toFixed(2)})\n` +
        `📦 <b>موجودی عددی فعلی:</b> <b>${plan.stockCount} عدد</b>\n` +
        `📍 <b>وضعیت نمایش:</b> ${plan.isActive ? '🟢 فعال (قابل نمایش)' : '🔴 مخفی (غیرفعال)'}\n` +
        `📝 <b>راهنمای اختصاصی:</b> ${instrPreview}\n\n` +
        `👇 <i>با دکمه‌های زیر تعداد اکانت را فوراً کم یا زیاد کنید یا قیمت/مشخصات را ویرایش نمایید:</i>`;

    const kb = Markup.inlineKeyboard([
        [
            Markup.button.callback('➖ ۵', `adm_stk_${plan.id}_-5`),
            Markup.button.callback('➖ ۱', `adm_stk_${plan.id}_-1`),
            Markup.button.callback('➕ ۱', `adm_stk_${plan.id}_1`),
            Markup.button.callback('➕ ۵', `adm_stk_${plan.id}_5`)
        ],
        [
            Markup.button.callback('🔢 تنظیم عدد دقیق موجودی', `adm_plan_setstock_${plan.id}`),
            Markup.button.callback('💰 تغییر قیمت', `adm_plan_price_${plan.id}`)
        ],
        [
            Markup.button.callback('✏️ تغییر نام', `adm_plan_name_${plan.id}`),
            Markup.button.callback('📝 راهنمای اختصاصی', `adm_plan_instr_${plan.id}`)
        ],
        [
            Markup.button.callback(plan.isActive ? '🔴 مخفی کردن پلن' : '🟢 فعال کردن پلن', `adm_plan_toggle_${plan.id}`),
            Markup.button.callback('🗑 حذف پلن', `adm_plan_del_${plan.id}`)
        ],
        [Markup.button.callback('🔙 بازگشت به لیست پلن‌ها', 'adm_plans')]
    ]);

    return safeEditOrReply(ctx, html, kb, isEdit);
}

async function sendAdminPurchases(ctx, filter = 'ALL', isEdit = true) {
    const orders = await getRecentFamilyOrders(150);
    const list = filter === 'ALL'
        ? orders
        : orders.filter(o => o.status === filter);

    const shown = list.slice(0, 12);
    const RLM = '\u200F';

    const filterTitles = {
        ALL: 'همه خریدها و سفارش‌ها',
        WAITING_PAYMENT: 'سفارش‌های دارای ددلاین واریز',
        COMPLETED: 'خریدهای تکمیل‌شده',
        CANCELLED: 'سفارش‌های لغو یا منقضی‌شده'
    };

    const statusIcon = {
        WAITING_ACTIVATION: '⏳',
        WAITING_PRO_PROOF: '📨',
        PRO_PROOF_PENDING_REVIEW: '📸',
        WAITING_PAYMENT: '⏰',
        PAYMENT_PENDING_REVIEW: '🧾',
        COMPLETED: '✅',
        CANCELLED: '❌'
    };

    const summaryLines = shown.map(o => {
        const icon = statusIcon[o.status] || '•';
        const userTag = o.telegramUsername ? `@${escapeHtml(o.telegramUsername)}` : (o.telegramUserId ? `<code>${o.telegramUserId}</code>` : 'وب');
        let timeLine = '';
        if (o.status === 'WAITING_PAYMENT' && o.paymentDeadlineAt) {
            timeLine = `\n   └ ⏰ ددلاین: تا ساعت <b>${formatTehranTime(o.paymentDeadlineAt)}</b> (${formatRemainingTimeFa(o.paymentDeadlineAt)})` +
                (o.paymentWarningCount > 0 ? ` · 🔔 ${o.paymentWarningCount} اخطار` : '');
        } else if (o.status === 'WAITING_PAYMENT' && o.paymentWarningCount > 0) {
            timeLine = `\n   └ 🔔 ${o.paymentWarningCount} اخطار ساعتی ارسال شده`;
        } else if (o.status === 'COMPLETED' && o.paidAt) {
            timeLine = `\n   └ ✅ تسویه: ${formatTehranDateTime(o.paidAt)}`;
        } else if (o.status === 'CANCELLED' && o.adminNote) {
            timeLine = `\n   └ 📝 ${escapeHtml(o.adminNote)}`;
        } else {
            timeLine = `\n   └ ثبت: ${formatTehranDateTime(o.createdAt)}`;
        }
        return `${RLM}${icon} <code>${escapeHtml(o.orderId)}</code> · <b>${escapeHtml(o.planName)}</b> · ${formatToman(o.priceToman)} ت\n` +
            `${RLM}   📧 <code>${escapeHtml(o.customerEmail)}</code> (${userTag})${timeLine}`;
    }).join('\n\n');

    const html =
        `${RLM}🛍 <b>${filterTitles[filter] || filterTitles.ALL} (${list.length} مورد)</b>\n` +
        `──────────────\n\n` +
        (shown.length > 0
            ? `<blockquote>${summaryLines}</blockquote>\n\n<i>برای مشاهده جزئیات، تمدید ددلاین یا تایید هر مورد روی دکمه آن بزنید:</i>`
            : `<i>موردی با این فیلتر یافت نشد.</i>`);

    const buttons = [
        [
            Markup.button.callback(`${RLM}${filter === 'ALL' ? '● ' : ''}همه`, 'adm_pur_ALL'),
            Markup.button.callback(`${RLM}${filter === 'WAITING_PAYMENT' ? '● ' : ''}ددلاین‌ها ⏰`, 'adm_pur_WAITING_PAYMENT')
        ],
        [
            Markup.button.callback(`${RLM}${filter === 'COMPLETED' ? '● ' : ''}تکمیل‌شده ✅`, 'adm_pur_COMPLETED'),
            Markup.button.callback(`${RLM}${filter === 'CANCELLED' ? '● ' : ''}لغو/منقضی ❌`, 'adm_pur_CANCELLED')
        ]
    ];

    for (const o of shown.slice(0, 6)) {
        const extra = o.status === 'WAITING_PAYMENT' && o.paymentDeadlineAt
            ? ` (${formatRemainingTimeFa(o.paymentDeadlineAt)})`
            : '';
        buttons.push([
            Markup.button.callback(
                `${RLM}${statusIcon[o.status] || '•'} ${o.orderId} • ${o.customerEmail.slice(0, 20)}${extra}`,
                `adm_ord_${o.orderId}`
            )
        ]);
    }

    buttons.push([Markup.button.callback(`${RLM}بازگشت به پنل مدیریت 🔙`, 'adm_home')]);

    return safeEditOrReply(ctx, html, Markup.inlineKeyboard(buttons), isEdit);
}

async function sendAdminOrdersList(ctx, isEdit = true) {
    const orders = await getRecentFamilyOrders(100);
    const priority = {
        PRO_PROOF_PENDING_REVIEW: 1,
        PAYMENT_PENDING_REVIEW: 2,
        WAITING_ACTIVATION: 3,
        WAITING_PRO_PROOF: 4,
        WAITING_PAYMENT: 5
    };
    const openOrders = orders
        .filter(o => !['COMPLETED', 'CANCELLED'].includes(o.status))
        .sort((a, b) => (priority[a.status] || 9) - (priority[b.status] || 9))
        .slice(0, 12);

    if (openOrders.length === 0) {
        return safeEditOrReply(
            ctx,
            `📋 <b>سفارشات باز جمنای فمیلی</b>\n──────────────\n\n✅ در حال حاضر هیچ سفارش بازی وجود ندارد!`,
            Markup.inlineKeyboard([[Markup.button.callback('🔙 بازگشت به پنل مدیریت', 'adm_home')]]),
            isEdit
        );
    }

    const iconMap = {
        WAITING_ACTIVATION: '⏳',
        WAITING_PRO_PROOF: '📨',
        PRO_PROOF_PENDING_REVIEW: '📸',
        WAITING_PAYMENT: '💳',
        PAYMENT_PENDING_REVIEW: '🧾'
    };

    const html =
        `📋 <b>سفارشات باز جمنای فمیلی (${openOrders.length} مورد)</b>\n` +
        `──────────────\n\n` +
        `👇 <i>برای مشاهده جزئیات و انجام اقدام روی هر سفارش بزنید:</i>`;

    const buttons = openOrders.map(o => [
        Markup.button.callback(
            `${iconMap[o.status] || '•'} ${o.orderId} | ${o.customerEmail.slice(0, 22)} | ${formatToman(o.priceToman)} ت`,
            `adm_ord_${o.orderId}`
        )
    ]);
    buttons.push([Markup.button.callback('🔄 بروزرسانی لیست', 'adm_orders')]);
    buttons.push([Markup.button.callback('🔙 بازگشت به پنل مدیریت', 'adm_home')]);

    return safeEditOrReply(ctx, html, Markup.inlineKeyboard(buttons), isEdit);
}

async function sendAdminOrderDetail(ctx, orderId, isEdit = true) {
    const order = await getFamilyOrderByOrderId(orderId);
    if (!order) {
        return safeEditOrReply(
            ctx,
            '⚠️ سفارش یافت نشد.',
            Markup.inlineKeyboard([[Markup.button.callback('🔙 بازگشت', 'adm_orders')]]),
            isEdit
        );
    }

    const tgLine = order.telegramUserId
        ? `${order.telegramUsername ? `@${escapeHtml(order.telegramUsername)}` : 'بدون یوزرنیم'} (<code>${order.telegramUserId}</code>)`
        : '<i>هنوز ربات را باز نکرده</i>';

    const html =
        `🔎 <b>جزئیات سفارش <code>${escapeHtml(order.orderId)}</code></b>\n` +
        `──────────────\n\n` +
        `📦 <b>پلن:</b> ${escapeHtml(order.planName)}\n` +
        `💰 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `📧 <b>ایمیل مشتری:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `👤 <b>تلگرام:</b> ${tgLine}\n` +
        `📌 <b>وضعیت:</b> <b>${escapeHtml(STATUS_LABELS_FA[order.status] || order.status)}</b>\n` +
        (order.status === 'WAITING_PAYMENT' && order.paymentDeadlineAt
            ? `⏰ <b>مهلت واریز:</b> تا ساعت <b>${formatTehranTime(order.paymentDeadlineAt)}</b> (${formatRemainingTimeFa(order.paymentDeadlineAt)})\n`
            : '') +
        (order.paymentWarningCount > 0
            ? `🔔 <b>اخطارهای ساعتی ارسالی:</b> <b>${order.paymentWarningCount} بار</b>` +
              (order.lastPaymentWarningAt ? ` (آخرین: ${formatTehranTime(order.lastPaymentWarningAt)})\n` : '\n')
            : '') +
        (order.paymentTrackingCode ? `🔢 <b>کد پیگیری/TXID:</b> <code>${escapeHtml(order.paymentTrackingCode)}</code>\n` : '');

    const buttons = [];
    if (order.proProofFileId) {
        buttons.push([Markup.button.callback('👁 مشاهده عکس پرو شدن', `adm_view_pro_${order.orderId}`)]);
    }
    if (order.paymentProofFileId) {
        buttons.push([Markup.button.callback('👁 مشاهده رسید پرداخت', `adm_view_pay_${order.orderId}`)]);
    }

    if (order.status === 'WAITING_ACTIVATION') {
        buttons.push([Markup.button.callback('✅ فعال شد — ارسال راهنما', `fam_adm_activate_${order.orderId}`)]);
        buttons.push([Markup.button.callback('✍️ فعال شد + راهنمای دلخواه', `fam_adm_custom_${order.orderId}`)]);
    } else if (order.status === 'PRO_PROOF_PENDING_REVIEW') {
        buttons.push([Markup.button.callback('✅ تایید پرو شدن و درخواست واریز', `fam_adm_approvepro_${order.orderId}`)]);
        buttons.push([Markup.button.callback('🔄 رد عکس — درخواست مجدد', `fam_adm_rejectpro_${order.orderId}`)]);
    } else if (order.status === 'PAYMENT_PENDING_REVIEW') {
        buttons.push([Markup.button.callback('✅ تایید واریز و تکمیل سفارش', `fam_adm_approvepay_${order.orderId}`)]);
        buttons.push([Markup.button.callback('🔄 رد رسید — درخواست مجدد', `fam_adm_rejectpay_${order.orderId}`)]);
    } else if (order.status === 'WAITING_PRO_PROOF') {
        buttons.push([Markup.button.callback('📤 ارسال مجدد راهنمای فعال‌سازی', `fam_adm_activate_${order.orderId}`)]);
    } else if (order.status === 'WAITING_PAYMENT') {
        buttons.push([Markup.button.callback('🔄 تمدید مهلت واریز (۲ ساعت)', `fam_adm_extend_${order.orderId}`)]);
        buttons.push([Markup.button.callback('📤 ارسال مجدد درخواست واریز', `fam_adm_approvepro_${order.orderId}`)]);
    } else if (order.status === 'CANCELLED' && order.stockReserved) {
        buttons.push([Markup.button.callback('🔄 تمدید ۲ ساعت دیگر', `fam_adm_extend_${order.orderId}`)]);
        buttons.push([Markup.button.callback('♻️ برگشت ۱ عدد به موجودی', `fam_adm_restock_${order.orderId}`)]);
    }

    if (!['COMPLETED', 'CANCELLED'].includes(order.status)) {
        buttons.push([Markup.button.callback('❌ لغو سفارش و برگشت موجودی', `fam_adm_cancel_${order.orderId}`)]);
    }
    buttons.push([Markup.button.callback('🔙 بازگشت به لیست سفارشات', 'adm_orders')]);

    return safeEditOrReply(ctx, html, Markup.inlineKeyboard(buttons), isEdit);
}

async function sendAdminCardPanel(ctx, isEdit = true) {
    const card = await getCardAndCryptoInfo();
    const html =
        `💳 <b>تنظیمات پرداخت کارت به کارت (شتاب)</b>\n` +
        `──────────────\n\n` +
        `📍 <b>وضعیت فعلی:</b> ${card.cardEnabled ? '🟢 <b>فعال</b>' : '🔴 <b>غیرفعال</b>'}\n` +
        `🔢 <b>شماره کارت:</b>\n👉 <code>${escapeHtml(card.rawCardNumber)}</code>\n` +
        `👤 <b>نام صاحب حساب:</b> <b>${escapeHtml(card.cardHolder)}</b>\n` +
        `🏦 <b>نام بانک:</b> <b>${escapeHtml(card.bankName)}</b>\n\n` +
        `👇 <i>برای ویرایش هر مورد روی دکمه مربوطه بزنید (بلافاصله روی بات و سایت اعمال می‌شود):</i>`;

    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('🔢 تغییر شماره کارت (۱۶ رقم)', 'adm_card_num')],
        [
            Markup.button.callback('👤 تغییر نام صاحب حساب', 'adm_card_holder'),
            Markup.button.callback('🏦 تغییر نام بانک', 'adm_card_bank')
        ],
        [Markup.button.callback(card.cardEnabled ? '🔴 غیرفعال کردن کارت به کارت' : '🟢 فعال کردن کارت به کارت', 'adm_card_toggle')],
        [Markup.button.callback('🔙 بازگشت به پنل مدیریت', 'adm_home')]
    ]);

    return safeEditOrReply(ctx, html, kb, isEdit);
}

async function sendAdminGuidePanel(ctx, isEdit = true) {
    const guide = await getDefaultInstructions();
    const html =
        `📝 <b>راهنمای پیش‌فرض فعال‌سازی جمنای فمیلی</b>\n` +
        `──────────────\n\n` +
        `${escapeHtml(guide)}\n\n` +
        `<i>این پیام هنگام زدن دکمه «فعال شد — ارسال راهنما» برای مشتری فرستاده می‌شود.</i>`;

    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✏️ ویرایش متن راهنما', 'adm_guide_edit')],
        [Markup.button.callback('🔙 بازگشت به پنل مدیریت', 'adm_home')]
    ]);

    return safeEditOrReply(ctx, html, kb, isEdit);
}

function registerAdminPanelHandlers(bot, { adminId, userStates, getMainKeyboard }) {
    const checkAdminCb = async (ctx) => {
        if (ctx.from?.id !== adminId) {
            await ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
            return false;
        }
        return true;
    };

    // ورود به پنل مدیریت
    bot.command(['admin', 'famadmin'], async (ctx) => {
        if (ctx.from?.id !== adminId) return ctx.reply('⛔️ شما دسترسی مدیریت ندارید.');
        return sendAdminHome(ctx, false, { userStates, getMainKeyboard });
    });
    bot.hears(/^(👑\s*)?(پنل مدیریت|مدیریت|ادمین)$/i, async (ctx) => {
        if (ctx.from?.id !== adminId) return;
        return sendAdminHome(ctx, false, { userStates, getMainKeyboard });
    });

    bot.action('adm_home', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminHome(ctx, true, { userStates, getMainKeyboard });
    });

    // لیست پلن‌ها
    bot.action('adm_plans', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminPlansList(ctx, true);
    });

    // جزئیات یک پلن
    bot.action(/^adm_plan_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminPlanDetail(ctx, parseInt(ctx.match[1], 10), true);
    });

    // افزایش / کاهش سریع موجودی عددی
    bot.action(/^adm_stk_(\d+)_(-?\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        const planId = parseInt(ctx.match[1], 10);
        const delta = parseInt(ctx.match[2], 10);
        const updated = await adjustPlanStockByDelta(planId, delta);
        if (!updated) return ctx.answerCbQuery('پلن یافت نشد.', { show_alert: true });
        await ctx.answerCbQuery(`موجودی جدید: ${updated.stockCount} عدد`);
        return sendAdminPlanDetail(ctx, planId, true);
    });

    // تنظیم دقیق موجودی
    bot.action(/^adm_plan_setstock_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const planId = parseInt(ctx.match[1], 10);
        const plan = await getFamilyPlanById(planId);
        if (!plan) return ctx.reply('⚠️ پلن یافت نشد.');
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_PLAN_STOCK', planId });
        return ctx.reply(
            `🔢 عدد دقیق موجودی جدید برای <b>${escapeHtml(plan.name)}</b> را ارسال کنید (فعلی: ${plan.stockCount}):\n<i>مثال: 5 یا 0</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
        );
    });

    // تغییر قیمت پلن
    bot.action(/^adm_plan_price_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const planId = parseInt(ctx.match[1], 10);
        const plan = await getFamilyPlanById(planId);
        if (!plan) return ctx.reply('⚠️ پلن یافت نشد.');
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_PLAN_PRICE', planId });
        return ctx.reply(
            `💰 قیمت جدید (به تومان) برای <b>${escapeHtml(plan.name)}</b> را ارسال کنید (فعلی: ${formatToman(plan.priceToman)} تومان):\n<i>مثال: 2500000</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
        );
    });

    // تغییر نام پلن
    bot.action(/^adm_plan_name_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const planId = parseInt(ctx.match[1], 10);
        const plan = await getFamilyPlanById(planId);
        if (!plan) return ctx.reply('⚠️ پلن یافت نشد.');
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_PLAN_NAME', planId });
        return ctx.reply(
            `✏️ نام جدید برای <b>${escapeHtml(plan.name)}</b> را ارسال کنید:`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
        );
    });

    // راهنمای اختصاصی پلن
    bot.action(/^adm_plan_instr_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const planId = parseInt(ctx.match[1], 10);
        const plan = await getFamilyPlanById(planId);
        if (!plan) return ctx.reply('⚠️ پلن یافت نشد.');
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_PLAN_INSTR', planId });
        return ctx.reply(
            `📝 متن راهنمای اختصاصی برای <b>${escapeHtml(plan.name)}</b> را ارسال کنید.\n<i>(برای حذف راهنمای اختصاصی و استفاده از راهنمای پیش‌فرض، فقط علامت <code>-</code> بفرستید)</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
        );
    });

    // فعال/مخفی کردن پلن
    bot.action(/^adm_plan_toggle_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        const planId = parseInt(ctx.match[1], 10);
        const plan = await getFamilyPlanById(planId);
        if (!plan) return ctx.answerCbQuery('پلن یافت نشد.', { show_alert: true });
        const nextActive = !plan.isActive;
        const dbVal = isUsingPostgres() ? nextActive : (nextActive ? 1 : 0);
        const db = getDb();
        await db.run('UPDATE family_plans SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [dbVal, planId]);
        saveDatabase();
        await ctx.answerCbQuery(nextActive ? '🟢 پلن فعال شد' : '🔴 پلن مخفی شد');
        return sendAdminPlanDetail(ctx, planId, true);
    });

    // حذف پلن
    bot.action(/^adm_plan_del_(\d+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        const planId = parseInt(ctx.match[1], 10);
        const db = getDb();
        const openRes = await db.exec(
            `SELECT count(*) FROM family_orders WHERE plan_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')`,
            [planId]
        );
        const openCount = parseInt(openRes[0]?.values[0]?.[0] || 0, 10);
        if (openCount > 0) {
            return ctx.answerCbQuery(`امکان حذف نیست؛ ${openCount} سفارش باز وجود دارد. پلن را مخفی کنید.`, { show_alert: true });
        }
        await db.run('DELETE FROM family_plans WHERE id = ?', [planId]);
        saveDatabase();
        await ctx.answerCbQuery('🗑 پلن حذف شد.');
        return sendAdminPlansList(ctx, true);
    });

    // افزودن پلن جدید
    bot.action('adm_add_plan', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        userStates.set(ctx.from.id, { action: 'ADMIN_NEW_PLAN_NAME' });
        return ctx.reply(
            `➕ <b>افزودن پلن جدید جمنای فمیلی</b>\n\nمرحله ۱ از ۳: <b>نام پلن</b> را ارسال کنید:\n<i>مثال: جمنای فمیلی (۳ میلیونی)</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
        );
    });

    // سفارشات باز و خریدها + ددلاین کاربران
    bot.action('adm_purchases', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminPurchases(ctx, 'ALL', true);
    });

    bot.action(/^adm_pur_(ALL|WAITING_PAYMENT|COMPLETED|CANCELLED)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminPurchases(ctx, ctx.match[1], true);
    });

    bot.action('adm_orders', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminOrdersList(ctx, true);
    });

    bot.action(/^adm_ord_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminOrderDetail(ctx, ctx.match[1], true);
    });

    bot.action(/^adm_view_pro_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const order = await getFamilyOrderByOrderId(ctx.match[1]);
        if (!order?.proProofFileId) return ctx.reply('عکس پرو ثبت نشده است.');
        return ctx.replyWithPhoto(order.proProofFileId, {
            caption: `📸 عکس پرو شدن سفارش ${order.orderId} (${order.customerEmail})`
        });
    });

    bot.action(/^adm_view_pay_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        const order = await getFamilyOrderByOrderId(ctx.match[1]);
        if (!order?.paymentProofFileId) return ctx.reply('تصویر رسید ثبت نشده است.');
        return ctx.replyWithPhoto(order.paymentProofFileId, {
            caption: `🧾 رسید پرداخت سفارش ${order.orderId} (${formatToman(order.priceToman)} تومان)`
        });
    });

    // تنظیمات کارت به کارت
    bot.action('adm_card', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminCardPanel(ctx, true);
    });

    bot.action('adm_card_num', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_CARD_NUMBER' });
        return ctx.reply(
            `🔢 <b>شماره کارت ۱۶ رقمی جدید</b> را ارسال کنید:\n<i>مثال: 6037997912345678 یا با خط تیره</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_card')]]) }
        );
    });

    bot.action('adm_card_holder', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_CARD_HOLDER' });
        return ctx.reply(
            `👤 <b>نام و نام خانوادگی صاحب حساب</b> را ارسال کنید:`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_card')]]) }
        );
    });

    bot.action('adm_card_bank', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_CARD_BANK' });
        return ctx.reply(
            `🏦 <b>نام بانک</b> را ارسال کنید:\n<i>مثال: بانک ملت / بانک ملی / بانک سامان / بلو بانک</i>`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_card')]]) }
        );
    });

    bot.action('adm_card_toggle', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        const card = await getCardAndCryptoInfo();
        const nextEnabled = !card.cardEnabled;
        await saveCardSetting('card_enabled', nextEnabled ? 'true' : 'false');
        await ctx.answerCbQuery(nextEnabled ? '🟢 کارت به کارت فعال شد!' : '🔴 کارت به کارت غیرفعال شد.');
        return sendAdminCardPanel(ctx, true);
    });

    // راهنمای پیش‌فرض فعال‌سازی
    bot.action('adm_guide', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        return sendAdminGuidePanel(ctx, true);
    });

    bot.action('adm_guide_edit', async (ctx) => {
        if (!(await checkAdminCb(ctx))) return;
        await ctx.answerCbQuery();
        userStates.set(ctx.from.id, { action: 'ADMIN_SET_DEFAULT_GUIDE' });
        return ctx.reply(
            `📝 متن جدید <b>راهنمای پیش‌فرض فعال‌سازی</b> را ارسال کنید:`,
            { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_guide')]]) }
        );
    });
}

/**
 * پردازش پیام‌های متنی ادمین در حالت‌های ویرایش پنل مدیریت
 * @returns {Promise<boolean>} true اگر پیام پردازش شد
 */
async function handleAdminTextInput(ctx, state, rawText, { adminId, userStates }) {
    if (!state || ctx.from?.id !== adminId) return false;
    if (!state.action?.startsWith('ADMIN_') || state.action === 'ADMIN_WAITING_FAM_GUIDE') {
        return false;
    }

    if (!rawText) {
        await ctx.reply('⚠️ لطفاً مقدار را به صورت متنی ارسال کنید.');
        return true;
    }

    const db = getDb();

    try {
        if (state.action === 'ADMIN_SET_PLAN_STOCK') {
            const val = parseNumericInput(rawText);
            if (isNaN(val) || val < 0) {
                await ctx.reply('⚠️ لطفاً یک عدد صحیح صفر یا مثبت وارد کنید (مثال: 4).');
                return true;
            }
            const updated = await setPlanStockExact(state.planId, val);
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ موجودی <b>${escapeHtml(updated.name)}</b> روی <b>${updated.stockCount} عدد</b> تنظیم شد.`, { parse_mode: 'HTML' });
            await sendAdminPlanDetail(ctx, state.planId, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_PLAN_PRICE') {
            const val = parseNumericInput(rawText);
            if (isNaN(val) || val < 1000) {
                await ctx.reply('⚠️ قیمت نامعتبر است. لطفاً مبلغ تومانی معتبر وارد کنید (مثال: 2500000).');
                return true;
            }
            await db.run('UPDATE family_plans SET price_toman = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [val, state.planId]);
            saveDatabase();
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ قیمت جدید روی <b>${formatToman(val)} تومان</b> تنظیم شد.`, { parse_mode: 'HTML' });
            await sendAdminPlanDetail(ctx, state.planId, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_PLAN_NAME') {
            await db.run('UPDATE family_plans SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [rawText, state.planId]);
            saveDatabase();
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ نام پلن به <b>${escapeHtml(rawText)}</b> تغییر یافت.`, { parse_mode: 'HTML' });
            await sendAdminPlanDetail(ctx, state.planId, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_PLAN_INSTR') {
            const instr = rawText === '-' ? '' : rawText;
            await db.run('UPDATE family_plans SET instructions = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [instr, state.planId]);
            saveDatabase();
            userStates.delete(ctx.from.id);
            await ctx.reply(instr ? '✅ راهنمای اختصاصی پلن ذخیره شد.' : '✅ راهنمای اختصاصی پاک شد؛ از راهنمای پیش‌فرض استفاده می‌شود.');
            await sendAdminPlanDetail(ctx, state.planId, false);
            return true;
        }

        if (state.action === 'ADMIN_NEW_PLAN_NAME') {
            userStates.set(ctx.from.id, { action: 'ADMIN_NEW_PLAN_PRICE', name: rawText });
            await ctx.reply(
                `مرحله ۲ از ۳: <b>قیمت تومانی</b> برای «${escapeHtml(rawText)}» را ارسال کنید:\n<i>مثال: 3000000</i>`,
                { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
            );
            return true;
        }

        if (state.action === 'ADMIN_NEW_PLAN_PRICE') {
            const price = parseNumericInput(rawText);
            if (isNaN(price) || price < 1000) {
                await ctx.reply('⚠️ قیمت تومانی نامعتبر است. مثال: 3000000');
                return true;
            }
            userStates.set(ctx.from.id, { action: 'ADMIN_NEW_PLAN_STOCK', name: state.name, priceToman: price });
            await ctx.reply(
                `مرحله ۳ از ۳: <b>تعداد موجودی عددی</b> برای «${escapeHtml(state.name)}» (${formatToman(price)} تومان) را ارسال کنید:\n<i>مثال: 3</i>`,
                { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'adm_home')]]) }
            );
            return true;
        }

        if (state.action === 'ADMIN_NEW_PLAN_STOCK') {
            const stock = parseNumericInput(rawText);
            if (isNaN(stock) || stock < 0) {
                await ctx.reply('⚠️ عدد موجودی نامعتبر است. لطفاً یک عدد صحیح (مثلاً 3) بفرستید.');
                return true;
            }
            const slug = 'family_' + Date.now().toString(36);
            const activeVal = isUsingPostgres() ? true : 1;
            await db.run(
                `INSERT INTO family_plans (slug, name, description, price_toman, stock_count, instructions, is_active, sort_order)
                 VALUES (?, ?, ?, ?, ?, '', ?, 10)`,
                [
                    slug,
                    state.name,
                    'فعال‌سازی روی ایمیل شخصی شما با راهنمای کامل در تلگرام — پرداخت فقط پس از پرو شدن اکانت',
                    state.priceToman,
                    stock,
                    activeVal
                ]
            );
            saveDatabase();
            userStates.delete(ctx.from.id);
            await ctx.reply(
                `✅ پلن جدید <b>${escapeHtml(state.name)}</b> با قیمت <b>${formatToman(state.priceToman)} تومان</b> و موجودی <b>${stock} عدد</b> اضافه شد!`,
                { parse_mode: 'HTML' }
            );
            await sendAdminPlansList(ctx, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_CARD_NUMBER') {
            const digits = toEnglishDigits(rawText).replace(/\D/g, '');
            if (digits.length !== 16) {
                await ctx.reply('⚠️ شماره کارت باید دقیقاً <b>۱۶ رقم</b> باشد. دوباره ارسال کنید:', { parse_mode: 'HTML' });
                return true;
            }
            const formatted = formatCardDashed(digits);
            await saveCardSetting('card_number', formatted);
            await saveCardSetting('card_enabled', 'true');
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ شماره کارت روی <code>${formatted}</code> ذخیره شد و پرداخت کارت‌به‌کارت فعال است.`, { parse_mode: 'HTML' });
            await sendAdminCardPanel(ctx, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_CARD_HOLDER') {
            await saveCardSetting('card_holder', rawText);
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ نام صاحب حساب روی <b>${escapeHtml(rawText)}</b> ذخیره شد.`, { parse_mode: 'HTML' });
            await sendAdminCardPanel(ctx, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_CARD_BANK') {
            await saveCardSetting('card_bank', rawText);
            userStates.delete(ctx.from.id);
            await ctx.reply(`✅ نام بانک روی <b>${escapeHtml(rawText)}</b> ذخیره شد.`, { parse_mode: 'HTML' });
            await sendAdminCardPanel(ctx, false);
            return true;
        }

        if (state.action === 'ADMIN_SET_DEFAULT_GUIDE') {
            await saveCardSetting('family_default_instructions', rawText);
            userStates.delete(ctx.from.id);
            await ctx.reply('✅ راهنمای پیش‌فرض فعال‌سازی جمنای فمیلی با موفقیت بروزرسانی شد.');
            await sendAdminGuidePanel(ctx, false);
            return true;
        }
    } catch (err) {
        console.error('handleAdminTextInput error:', err);
        await ctx.reply('خطا در ذخیره تغییر: ' + err.message);
        return true;
    }

    return false;
}

module.exports = {
    registerAdminPanelHandlers,
    handleAdminTextInput,
    sendAdminHome,
    sendAdminPlansList,
    sendAdminPlanDetail,
    sendAdminCardPanel
};
