const { Telegraf, Markup } = require('telegraf');
const { getDb, saveDatabase } = require('../database');
const paymentService = require('./paymentService');
const {
    STATUS_LABELS_FA,
    PAYMENT_DEADLINE_HOURS,
    SUPPORT_TELEGRAM_ID,
    SUPPORT_TELEGRAM_USERNAME,
    SUPPORT_TELEGRAM_URL,
    formatTehranTime,
    formatRemainingTimeFa,
    escapeHtml,
    formatToman,
    isValidEmail,
    getEffectiveInstructions,
    getFamilyPlans,
    getFamilyPlanById,
    getFamilyOrderByOrderId,
    getLatestOrderByTelegramStatus,
    getCardAndCryptoInfo,
    setOrderWaitingPayment,
    createFamilyOrder,
    restoreOrderStock
} = require('./familyService');
const {
    notifyAdminNewFamilyOrder,
    sendFamilyActivationMessage,
    sendFamilyProRejectedMessage,
    sendFamilyPaymentRequestMessage,
    sendFamilyPaymentRejectedMessage,
    sendFamilyCompletedMessage,
    sendFamilyCancelledMessage,
    notifyAdminProProof,
    notifyAdminFamilyPaymentProof
} = require('./familyNotifier');
const {
    registerAdminPanelHandlers,
    handleAdminTextInput
} = require('./telegramAdminPanel');

function getAdminTgId() {
    return process.env.TELEGRAM_ADMIN_ID ? parseInt(process.env.TELEGRAM_ADMIN_ID, 10) : 7725037224;
}

let bot = null;

// نگهداری وضعیت‌های موقت کاربران (State Management)
const userStates = new Map();

/**
 * دریافت یا ساخت کاربر در دیتابیس بر اساس شناسه تلگرام
 */
async function getOrCreateTelegramUser(ctx) {
    const db = getDb();
    const tgId = ctx.from.id;
    const tgUsername = ctx.from.username || '';
    const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'کاربر تلگرام';
    const adminTgId = process.env.TELEGRAM_ADMIN_ID ? parseInt(process.env.TELEGRAM_ADMIN_ID, 10) : 7725037224;
    const isAdmin = tgId === adminTgId;

    // ۱. بررسی بر اساس telegram_id
    const userRes = await db.exec('SELECT id, email, balance, is_admin FROM users WHERE telegram_id = ?', [tgId]);
    if (userRes.length > 0 && userRes[0].values.length > 0) {
        const [id, email, balance, dbIsAdmin] = userRes[0].values[0];
        if (isAdmin && !dbIsAdmin) {
            await db.run('UPDATE users SET is_admin = TRUE WHERE id = ?', [id]);
        }
        return { id, email, balance: parseFloat(balance || 0), isAdmin: isAdmin || !!dbIsAdmin };
    }

    // ۲. ساخت کاربر جدید
    const dummyEmail = `tg_${tgId}@telegram.local`;
    const dummyPass = 'TG_USER_AUTH_' + Date.now();

    await db.run(
        `INSERT INTO users (email, password, full_name, balance, is_admin, telegram_id, telegram_username)
         VALUES (?, ?, ?, 0, ?, ?, ?)
         ON CONFLICT (email) DO UPDATE
         SET telegram_id = EXCLUDED.telegram_id, telegram_username = EXCLUDED.telegram_username`,
        [dummyEmail, dummyPass, fullName, isAdmin, tgId, tgUsername]
    );
    saveDatabase();

    const createdRes = await db.exec('SELECT id, email, balance, is_admin FROM users WHERE telegram_id = ?', [tgId]);
    const [id, email, balance, dbIsAdmin] = createdRes[0].values[0];
    return { id, email, balance: parseFloat(balance || 0), isAdmin: !!dbIsAdmin };
}

/**
 * کیبورد اصلی ریپلای — فعلاً فقط محصول جمنای فمیلی (و دکمه پنل مدیریت فقط برای ادمین)
 */
function getMainKeyboard(isAdmin = false) {
    const firstRow = isAdmin
        ? ['💎 سفارش جمنای فمیلی', '👑 پنل مدیریت']
        : ['💎 سفارش جمنای فمیلی'];
    return Markup.keyboard([
        firstRow,
        ['📋 سوابق سفارش‌ها', '☎️ پشتیبانی و راهنما']
    ]).resize();
}

function getMainKeyboardForCtx(ctx) {
    return getMainKeyboard(ctx?.from?.id === getAdminTgId());
}

/**
 * نمایش امن نتیجه تصمیم ادمین روی پیام تلگرام و حذف دکمه‌ها برای جلوگیری از کلیک مجدد
 */
async function appendAdminDecision(ctx, noteHtml) {
    const isPhoto = !!ctx.callbackQuery?.message?.photo;
    if (isPhoto) {
        try {
            await ctx.editMessageCaption(
                `${escapeHtml(ctx.callbackQuery.message.caption || '')}${noteHtml}`,
                { parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } }
            );
            return;
        } catch (e) {}
    }
    try {
        await ctx.editMessageText(
            `${escapeHtml(ctx.callbackQuery?.message?.text || '')}${noteHtml}`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } }
        );
    } catch (e) {}
}

/**
 * تبدیل ارقام انگلیسی به فارسی برای نمایش تمیز و بدون به‌هم‌ریختگی BiDi در دکمه‌های تلگرام
 */
function toPersianDigits(input) {
    const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
    return String(input ?? '').replace(/\d/g, d => map[d]);
}

function formatTomanFa(amount) {
    const n = Math.round(Number(amount) || 0);
    return toPersianDigits(n.toLocaleString('en-US').replace(/,/g, '٬'));
}

/**
 * برچسب و آیکون جذاب برای پلن‌های ۳ / ۶ / ۱۲ ماهه (و پلن‌های سفارشی)
 */
function getPlanBadgeMeta(plan) {
    const name = String(plan?.name || '');
    if (/(۱۲|12)\s*ماه|سالانه|۱\s*سال|1\s*year/i.test(name)) {
        const monthly = Math.round(plan.priceToman / 12000);
        return { icon: '👑', tag: 'به‌صرفه‌ترین', monthlyNote: `ماهی حدود ${toPersianDigits(monthly)} هزار ت`, shortLabel: '۱۲ ماهه' };
    }
    if (/(۶|6)\s*ماه/i.test(name)) {
        const monthly = Math.round(plan.priceToman / 6000);
        return { icon: '⭐', tag: 'محبوب‌ترین', monthlyNote: `ماهی حدود ${toPersianDigits(monthly)} هزار ت`, shortLabel: '۶ ماهه' };
    }
    if (/(۳|3)\s*ماه/i.test(name)) {
        const monthly = Math.round(plan.priceToman / 3000);
        return { icon: '⚡', tag: 'شروع سریع', monthlyNote: `ماهی حدود ${toPersianDigits(monthly)} هزار ت`, shortLabel: '۳ ماهه' };
    }
    return { icon: '💎', tag: '', monthlyNote: '', shortLabel: name };
}

const BOT_SHORT_DESCRIPTION = '💎 جمنای فمیلی + پرو شدن کامل ورکسپیس گوگل | ۳، ۶ و ۱۲ ماهه | اول فعال‌سازی، بعد پرداخت! @Havaeiop';
const BOT_DESCRIPTION =
    '💎 جمنای فمیلی | ارتقای کامل ورکسپیس گوگل به Pro\n\n' +
    'با فعال‌سازی روی ایمیل شخصی شما، کل اکوسیستم گوگل پرو می‌شود:\n' +
    '🧠 دسترسی به مدل‌های پیشرفته Gemini Pro\n' +
    '📧 هوش مصنوعی داخل Gmail، Docs، Sheets، Slides و Meet\n' +
    '☁️ فضای ابری بالا در Google Drive + امکانات حرفه‌ای NotebookLM\n\n' +
    '⚡ ۳ ماهه (۲م) · ⭐ ۶ ماهه (۴م) · 👑 ۱۲ ماهه (۶.۵م)\n\n' +
    '🛡 بدون پیش‌پرداخت:\n' +
    'اول ایمیل ← فعال‌سازی و تایید پرو شدن ← بعد واریز (کارت‌به‌کارت یا تتر)\n\n' +
    '💬 پشتیبانی: @Havaeiop';

function getWorkspaceProPerksBlock(RLM = '\u200F') {
    return (
        `${RLM}🚀 <b>با این اکانت، کل Google Workspace شما پرو می‌شود!</b>\n` +
        `<blockquote>` +
        `${RLM}🧠 <b>Gemini Pro:</b> دسترسی به مدل‌های پیشرفته و تحلیل عمیق\n` +
        `${RLM}📧 <b>Gmail Pro:</b> نوشتن، خلاصه‌سازی و پاسخ هوشمند ایمیل‌ها\n` +
        `${RLM}📝 <b>Docs • 📊 Sheets • 🎞 Slides:</b> هوش مصنوعی داخل همه ابزارها\n` +
        `${RLM}🎥 <b>Google Meet:</b> امکانات هوشمند جلسات و یادداشت‌برداری\n` +
        `${RLM}☁️ <b>Google Drive:</b> ارتقای فضای ابری روی اکانت شخصی شما\n` +
        `${RLM}📚 <b>NotebookLM Pro:</b> تحقیق و مطالعه حرفه‌ای با سقف بالاتر\n` +
        `${RLM}🔒 <b>فعال‌سازی روی جیمیل شخصی شما</b> (بدون نیاز به رمز عبور)` +
        `</blockquote>`
    );
}

/**
 * نمایش منوی خرید جمنای فمیلی با فرمت لوکس و موجودی عددی زنده
 */
async function handleFamilyMenu(ctx) {
    try {
        userStates.delete(ctx.from.id);
        const { plans, totalStock } = await getFamilyPlans({ includeInactive: false });

        const RLM = '\u200F';
        const planLines = plans.map(plan => {
            const meta = getPlanBadgeMeta(plan);
            const stockText = plan.stockCount > 0 ? `<b>${toPersianDigits(plan.stockCount)} عدد</b> موجود` : 'ناموجود';
            const tagText = meta.tag ? ` <i>(${meta.tag})</i>` : '';
            const monthlyText = meta.monthlyNote ? ` · ${meta.monthlyNote}` : '';
            return `${RLM}${meta.icon} <b>${escapeHtml(plan.name)}</b>${tagText}\n` +
                `${RLM}    └ <b>${formatTomanFa(plan.priceToman)} تومان</b>${monthlyText}  |  ${stockText}`;
        }).join('\n\n');

        let msg =
            `${RLM}💎 <b>جمنای فمیلی | Google Workspace Pro</b>\n` +
            `──────────────\n` +
            `${RLM}🟢 <b>موجودی آماده فعلی:</b> <b>${toPersianDigits(totalStock)} اکانت</b>\n\n` +
            `${getWorkspaceProPerksBlock(RLM)}\n\n` +
            (plans.length > 0 ? `${RLM}💰 <b>پلن‌ها و موجودی زنده:</b>\n<blockquote>${planLines}</blockquote>\n\n` : '') +
            `${RLM}🛡 <b>خرید بدون ریسک (اول فعال‌سازی، بعد پرداخت):</b>\n` +
            `<blockquote>` +
            `${RLM}▸ <b>۱.</b> پلن را انتخاب کنید و <b>ایمیل</b> خود را بفرستید.\n` +
            `${RLM}▸ <b>۲.</b> اکانت فعال می‌شود و <b>راهنمای کامل</b> ارسال می‌گردد.\n` +
            `${RLM}▸ <b>۳.</b> بعد از پرو شدن، از <b>نشان دایره‌ای اکانت</b> در جمنای عکس می‌فرستید.\n` +
            `${RLM}▸ <b>۴.</b> پس از تایید، مبلغ را <b>کارت به کارت یا با تتر</b> واریز می‌کنید ✅` +
            `</blockquote>\n\n` +
            `${RLM}👇 <i>پلن مورد نظرتان را انتخاب کنید:</i>`;

        if (plans.length === 0) {
            msg += `\n\n⚠️ در حال حاضر هیچ پلن فعالی تعریف نشده است.`;
            return ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboardForCtx(ctx),
                ...Markup.inlineKeyboard([[Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]])
            });
        }

        const buttons = plans.map(plan => {
            const meta = getPlanBadgeMeta(plan);
            const label = plan.stockCount > 0
                ? `${RLM}پلن ${meta.shortLabel} • ${formatTomanFa(plan.priceToman)} تومان (${toPersianDigits(plan.stockCount)} موجود) ${meta.icon}`
                : `${RLM}پلن ${meta.shortLabel} • ناموجود`;
            return [Markup.button.callback(label, `fam_plan_${plan.id}`)];
        });
        buttons.push([Markup.button.callback(`${RLM}بازگشت به منوی اصلی 🔙`, 'back_to_main')]);

        await ctx.reply(msg, {
            parse_mode: 'HTML',
            ...getMainKeyboardForCtx(ctx),
            ...Markup.inlineKeyboard(buttons)
        });
    } catch (err) {
        console.error('handleFamilyMenu error:', err);
        ctx.reply('خطا در دریافت لیست اکانت‌های جمنای فمیلی.');
    }
}

/**
 * شروع فرآیند دریافت ایمیل برای یک پلن فمیلی
 */
async function startFamilyEmailPrompt(ctx, planId) {
    try {
        const plan = await getFamilyPlanById(planId);
        if (!plan || !plan.isActive) {
            return ctx.reply('⚠️ این پلن در حال حاضر غیرفعال یا نامعتبر است.', getMainKeyboard());
        }
        if (plan.stockCount <= 0) {
            return ctx.reply(
                `⚠️ موجودی <b>${escapeHtml(plan.name)}</b> در حال حاضر به اتمام رسیده است.\nمی‌توانید پلن دیگری را انتخاب کنید.`,
                {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('👨‍👩‍👧‍👦 مشاهده سایر پلن‌های فمیلی', 'action_family_menu')],
                        [Markup.button.callback('🏠 منوی اصلی', 'back_to_main')]
                    ])
                }
            );
        }

        userStates.set(ctx.from.id, {
            action: 'WAITING_FAMILY_EMAIL',
            planId: plan.id,
            planName: plan.name,
            priceToman: plan.priceToman
        });

        const msg =
            `📦 <b>${escapeHtml(plan.name)}</b>\n` +
            `💰 مبلغ (پس از پرو شدن اکانت): <b>${formatToman(plan.priceToman)} تومان</b>\n` +
            `📊 موجودی فعلی این پلن: <b>${plan.stockCount} عدد</b>\n` +
            `──────────────\n\n` +
            `📧 <b>لطفاً ایمیل (Gmail) خود را ارسال فرمایید:</b>\n` +
            `<i>مثال: example@gmail.com</i>\n\n` +
            `💡 <i>فعلاً هیچ مبلغی واریز نمی‌کنید! پس از فعال‌سازی و ارسال عکس پرو شدن اکانت، هزینه دریافت می‌شود.</i>`;

        await ctx.reply(msg, {
            parse_mode: 'HTML',
            ...getMainKeyboardForCtx(ctx),
            ...Markup.inlineKeyboard([
                [Markup.button.callback('❌ انصراف و بازگشت', 'cancel_invoice')]
            ])
        });
    } catch (err) {
        console.error('startFamilyEmailPrompt error:', err);
        ctx.reply('خطا در شروع سفارش فمیلی.');
    }
}

/**
 * نمایش وضعیت فعلی یک سفارش فمیلی و دکمه اقدام متناسب (مثلاً پس از لینک دیپ‌لینک از سایت)
 */
async function showFamilyOrderCurrentStep(ctx, order) {
    const statusLabel = STATUS_LABELS_FA[order.status] || order.status;
    let body =
        `👨‍👩‍👧‍👦 <b>وضعیت سفارش اکانت فمیلی</b>\n` +
        `──────────────\n\n` +
        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
        `📧 <b>ایمیل:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
        `💰 <b>مبلغ:</b> <b>${formatToman(order.priceToman)} تومان</b>\n` +
        `📌 <b>وضعیت:</b> <b>${escapeHtml(statusLabel)}</b>\n`;

    const buttons = [];

    if (order.status === 'WAITING_ACTIVATION') {
        body += `\n⏳ سفارش شما ثبت شده است. به محض فعال‌سازی، راهنمای فعال‌سازی همینجا ارسال می‌شود. فعلاً نیازی به پرداخت نیست!`;
    } else if (order.status === 'WAITING_PRO_PROOF') {
        if (order.activationGuideSent) {
            body += `\n📌 <b>راهنمای فعال‌سازی:</b>\n${escapeHtml(order.activationGuideSent)}\n`;
        }
        body += `\n📸 <b>پس از پرو شدن اکانت، عکس (اسکرین‌شات) پرو شدن را همینجا ارسال کنید.</b>`;
        buttons.push([Markup.button.callback('📸 ارسال عکس پرو شدن اکانت', `fam_send_proof_${order.orderId}`)]);
    } else if (order.status === 'PRO_PROOF_PENDING_REVIEW') {
        body += `\n⏳ عکس پرو شدن اکانت دریافت شده و در حال بررسی توسط مدیریت است. پس از تایید، مشخصات پرداخت ارسال می‌شود.`;
    } else if (order.status === 'WAITING_PAYMENT') {
        const payInfo = await getCardAndCryptoInfo();
        const priceUsd = payInfo.rate > 0 ? (order.priceToman / payInfo.rate).toFixed(2) : '0.00';
        const remText = order.paymentDeadlineAt ? formatRemainingTimeFa(order.paymentDeadlineAt) : '';
        const clockText = order.paymentDeadlineAt ? formatTehranTime(order.paymentDeadlineAt) : '';
        const deadlineLine = clockText
            ? `\n⏰ <b>مهلت واریز:</b> تا ساعت <b>${clockText}</b> (${remText} باقی‌مانده)`
            : `\n⏰ <b>مهلت واریز:</b> ${PAYMENT_DEADLINE_HOURS} ساعت`;
        body += `\n✅ <b>اکانت شما پرو شده است!</b> لطفاً مبلغ <b>${formatToman(order.priceToman)} تومان</b> (≈ ${priceUsd} USDT) را از یکی از روش‌های زیر واریز نمایید:${deadlineLine}`;
        if (payInfo.cardEnabled) {
            buttons.push([Markup.button.callback('💳 واریز کارت به کارت (شتاب)', `fam_pay_card_${order.orderId}`)]);
        }
        buttons.push([Markup.button.callback('🪙 پرداخت با تتر (USDT)', `fam_pay_crypto_${order.orderId}`)]);
    } else if (order.status === 'PAYMENT_PENDING_REVIEW') {
        body += `\n⏳ رسید پرداخت شما در صف بررسی و تایید نهایی مدیریت قرار دارد.`;
    } else if (order.status === 'COMPLETED') {
        body += `\n🎉 این سفارش با موفقیت تایید و تکمیل شده است!`;
    } else if (order.status === 'CANCELLED') {
        body += `\n❌ این سفارش لغو شده است.`;
    }

    buttons.push([Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]);

    await ctx.reply(body, {
        parse_mode: 'HTML',
        ...getMainKeyboardForCtx(ctx),
        ...Markup.inlineKeyboard(buttons)
    });
}

/**
 * فرمت‌بندی زیبای شماره کارت بانکی (۴ رقم ۴ رقم)
 */
function formatCardDisplay(num) {
    if (!num) return '';
    const clean = num.replace(/\D/g, '');
    return clean.match(/.{1,4}/g)?.join('  -  ') || num;
}

/**
 * نمایش منوی اصلی و پیام خوش‌آمد
 */
async function sendMainMenu(ctx, isEdit = false) {
    try {
        const user = await getOrCreateTelegramUser(ctx);
        userStates.delete(ctx.from.id);
        const isAdm = ctx.from.id === getAdminTgId();
        const { plans, totalStock } = await getFamilyPlans({ includeInactive: false });

        const RLM = '\u200F';
        const planSummary = plans.map(p => {
            const meta = getPlanBadgeMeta(p);
            return `${RLM}${meta.icon} <b>${escapeHtml(meta.shortLabel)}:</b> ${formatTomanFa(p.priceToman)} ت  <i>(${toPersianDigits(p.stockCount)} موجود)</i>`;
        }).join('\n');

        const name = ctx.from.first_name || 'کاربر گرامی';
        const welcomeHtml =
            `${RLM}✨ <b>به ربات رسمی سیم‌جت خوش آمدید</b>\n` +
            `──────────────\n` +
            `${RLM}سلام <b>${escapeHtml(name)}</b> عزیز! 👋\n\n` +
            `${getWorkspaceProPerksBlock(RLM)}\n\n` +
            `${RLM}💎 <b>اشتراک‌های جمنای فمیلی (موجودی: ${toPersianDigits(totalStock)} عدد)</b>\n` +
            (plans.length > 0 ? `<blockquote>${planSummary}</blockquote>\n` : '') +
            `${RLM}🛡 <b>اول فعال‌سازی و تایید پرو شدن، بعد پرداخت!</b>\n` +
            `${RLM}<i>💳 کارت به کارت (شتاب) یا 🪙 تتر (USDT) · مهلت واریز ۲ ساعت</i>\n\n` +
            `${RLM}👇 <i>از دکمه زیر سفارش خود را ثبت کنید:</i>`;

        const inlineRows = [
            [Markup.button.callback(`${RLM}سفارش جمنای فمیلی (${toPersianDigits(totalStock)} موجود) 💎`, 'action_family_menu')],
            [Markup.button.callback(`${RLM}سوابق سفارش‌های من 📋`, 'action_orders_menu')]
        ];
        if (isAdm) {
            inlineRows.push([Markup.button.callback('👑 ورود به پنل مدیریت', 'adm_home')]);
        }

        if (isEdit && ctx.callbackQuery) {
            try {
                await ctx.editMessageText(welcomeHtml, {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard(inlineRows)
                });
                return;
            } catch (e) {
                // fall through
            }
        }

        await ctx.reply(welcomeHtml, {
            parse_mode: 'HTML',
            ...getMainKeyboard(isAdm),
            ...Markup.inlineKeyboard(inlineRows)
        });
    } catch (err) {
        console.error('sendMainMenu error:', err);
        ctx.reply('خطایی رخ داد، لطفاً دوباره تلاش فرمایید.', getMainKeyboardForCtx(ctx));
    }
}

/**
 * نمایش صفحه خرید ویندسکرایب
 */
async function handleBuyWindscribe(ctx) {
    try {
        const db = getDb();
        const user = await getOrCreateTelegramUser(ctx);

        // دریافت قیمت از دیتابیس
        const priceRow = await db.exec("SELECT value FROM settings WHERE key = 'windscribe_monthly_price'");
        const priceUsd = priceRow.length > 0 && priceRow[0].values.length > 0 ? parseFloat(priceRow[0].values[0][0]) || 4.0 : 4.0;

        // موجودی انبار
        const countRow = await db.exec("SELECT count(*) FROM windscribe_accounts WHERE status = 'AVAILABLE'");
        const availableCount = countRow.length > 0 && countRow[0].values.length > 0 ? parseInt(countRow[0].values[0][0], 10) : 0;

        // نرخ روز تومان
        const rate = await paymentService.getWallexRate();
        const priceToman = Math.round(priceUsd * rate);

        let msg = `🛡 <b>پلن پرمیوم ۱ ماهه ویندسکرایب (ترافیک نامحدود)</b>\n` +
            `──────────────\n\n` +
            `🔥 <b>ویژگی طلایی و اختصاصی:</b>\n` +
            `👥 <b>بدون محدودیت کاربر: امکان استفاده همزمان ۱۰ الی ۱۵ نفر</b>\n` +
            `<i>(ایده‌آل برای استفاده مشترک بین اعضای خانواده، دوستان یا همکاران بدون افت سرعت)</i>\n\n` +
            `💎 <b>مشخصات فنی سرویس:</b>\n` +
            `▫️ قابلیت اتصال همزمان ۱۰ تا ۱۵ کاربر و دستگاه\n` +
            `▫️ ترافیک کاملاً نامحدود و پرسرعت (سرورهای ۱۰ گیگابیتی)\n` +
            `▫️ دسترسی به معتبرترین لوکیشن‌ها و آی‌پی‌های ثابت\n` +
            `▫️ پروتکل‌های قدرتمند WireGuard, Stealth, Wstunnel\n` +
            `▫️ بدون قطعی و سازگار با تمامی اپراتورهای ایران\n\n` +
            `╭ 💵 <b>قیمت پلن:</b> <b>${priceUsd.toFixed(2)} دلار</b>\n` +
            `├ 🇮🇷 <b>معادل تومانی:</b> <b>${priceToman.toLocaleString()} تومان</b>\n` +
            `├ 📦 <b>موجودی انبار:</b> <b>${availableCount} اکانت آماده تحویل</b>\n` +
            `╰ 👛 <b>موجودی کیف‌پول شما:</b> <b>${user.balance.toFixed(2)} دلار</b>\n\n`;

        if (availableCount === 0) {
            msg += `⚠️ <b>در حال حاضر موجودی انبار به اتمام رسیده است.</b>\nبه زودی توسط مدیریت شارژ خواهد شد.`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
            return;
        }

        if (user.balance >= priceUsd) {
            msg += `✅ <i>موجودی شما برای خرید کافی است. برای تحویل آنی روی دکمه زیر بزنید:</i>`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('⚡️ تأیید خرید و دریافت آنی اکانت', `buy_ws_${priceUsd}`)],
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
        } else {
            const deficit = (priceUsd - user.balance).toFixed(2);
            msg += `⚠️ <i>موجودی کیف‌پول شما کافی نیست (کسری: ${deficit} دلار).</i>\n` +
                `👇 <i>لطفاً ابتدا از یکی از روش‌های زیر حساب خود را شارژ فرمایید:</i>`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('💳 شارژ کارت به کارت (شتاب)', 'charge_card')],
                    [Markup.button.callback('🪙 شارژ با تتر (USDT)', 'charge_crypto')],
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
        }
    } catch (err) {
        console.error('Buy hears error:', err);
        ctx.reply('خطا در دریافت اطلاعات پلن.');
    }
}

/**
 * نمایش صفحه خرید جمنای پرو ۱۸ ماهه
 */
async function handleBuyGemini(ctx) {
    try {
        const db = getDb();
        const user = await getOrCreateTelegramUser(ctx);

        // دریافت قیمت از دیتابیس
        const priceRow = await db.exec("SELECT value FROM settings WHERE key = 'gemini_18m_price'");
        const priceUsd = priceRow.length > 0 && priceRow[0].values.length > 0 ? parseFloat(priceRow[0].values[0][0]) || 12.0 : 12.0;

        // موجودی انبار لینک‌ها
        const countRow = await db.exec("SELECT count(*) FROM gemini_links WHERE status = 'AVAILABLE'");
        const availableCount = countRow.length > 0 && countRow[0].values.length > 0 ? parseInt(countRow[0].values[0][0], 10) : 0;

        // نرخ روز تومان
        const rate = await paymentService.getWallexRate();
        const priceToman = Math.round(priceUsd * rate);

        let msg = `💎 <b>اشتراک ۱۸ ماهه گوگل جمنای پرو (Gemini Advanced)</b>\n` +
            `──────────────\n\n` +
            `🤖 <b>مدل‌های نسل جدید هوش مصنوعی در دسترس:</b>\n` +
            `▫️ <b>4 Argon:</b> حل وظایف بسیار پیچیده و سنگین (Complex tasks)\n` +
            `▫️ <b>3.1 Pro:</b> استدلال عمیق و منطق محاسباتی (Advanced reasoning)\n` +
            `▫️ <b>3.8 Flash:</b> دستیار جامع همه‌فن‌حریف (All-around help)\n` +
            `▫️ <b>3.5 Flash-Lite:</b> سریع‌ترین سرعت پاسخ‌دهی (Fastest answers)\n` +
            `▫️ <b>Thinking Level:</b> قابلیت تنظیم عمق تفکر و استدلال مدل\n\n` +
            `☁️ <b>فضای ابری اختصاصی:</b>\n` +
            `▫️ <b>۲ الی ۵ ترابایت (2TB تا 5TB)</b> فضای Google Drive و Google One\n` +
            `▫️ فعال‌سازی قانونی ۱۸ ماهه روی اکانت شخصی جیمیل شما\n` +
            `▫️ تحویل ۱۰۰٪ خودکار لینک فعال‌سازی\n\n` +
            `╭ 💵 <b>قیمت اشتراک ۱۸ ماهه:</b> <b>${priceUsd.toFixed(2)} دلار</b>\n` +
            `├ 🇮🇷 <b>معادل تومانی:</b> <b>${priceToman.toLocaleString()} تومان</b>\n` +
            `├ 📦 <b>موجودی انبار:</b> <b>${availableCount} لینک آماده تحویل</b>\n` +
            `╰ 👛 <b>موجودی کیف‌پول شما:</b> <b>${user.balance.toFixed(2)} دلار</b>\n\n`;

        if (availableCount === 0) {
            msg += `⚠️ <b>در حال حاضر موجودی انبار لینک‌ها به اتمام رسیده است.</b>\nبه زودی توسط مدیریت شارژ خواهد شد.`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
            return;
        }

        if (user.balance >= priceUsd) {
            msg += `✅ <i>موجودی شما کافی است. جهت صدور آنی لینک، دکمه زیر را لمس نمایید:</i>`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('⚡️ تأیید خرید و دریافت آنی لینک', `buy_gemini_${priceUsd}`)],
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
        } else {
            const deficit = (priceUsd - user.balance).toFixed(2);
            msg += `⚠️ <i>موجودی کیف‌پول شما کافی نیست (کسری: ${deficit} دلار).</i>\n` +
                `👇 <i>لطفاً ابتدا از یکی از روش‌های زیر حساب خود را شارژ فرمایید:</i>`;
            await ctx.reply(msg, {
                parse_mode: 'HTML',
                ...getMainKeyboard(),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('💳 شارژ کارت به کارت (شتاب)', 'charge_card')],
                    [Markup.button.callback('🪙 شارژ با تتر (USDT)', 'charge_crypto')],
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
        }
    } catch (err) {
        console.error('Buy Gemini error:', err);
        ctx.reply('خطا در دریافت اطلاعات پلن جمنای.');
    }
}

/**
 * نمایش صفحه موجودی و کیف‌پول
 */
async function handleWallet(ctx) {
    try {
        const user = await getOrCreateTelegramUser(ctx);
        const rate = await paymentService.getWallexRate();
        const tomanBalance = Math.round(user.balance * rate);

        const msg = `💼 <b>کیف‌پول و حساب مالی شما</b>\n` +
            `──────────────\n\n` +
            `╭ 💰 <b>موجودی دلاری:</b> <b>${user.balance.toFixed(2)} دلار</b>\n` +
            `├ 🇮🇷 <b>معادل تومانی:</b> <b>${tomanBalance.toLocaleString()} تومان</b>\n` +
            `╰ 📈 <b>نرخ روز هر تتر:</b> <b>${rate.toLocaleString()} تومان</b>\n\n` +
            `👇 <i>جهت افزایش موجودی، یکی از روش‌های زیر را انتخاب کنید:</i>`;

        await ctx.reply(msg, {
            parse_mode: 'HTML',
            ...getMainKeyboard(),
            ...Markup.inlineKeyboard([
                [Markup.button.callback('💳 واریز کارت به کارت (شتاب)', 'charge_card')],
                [Markup.button.callback('🪙 شارژ با تتر (USDT)', 'charge_crypto')],
                [
                    Markup.button.callback('🔄 بروزرسانی', 'refresh_balance'),
                    Markup.button.callback('🔙 بازگشت به منو', 'back_to_main')
                ]
            ])
        });
    } catch (err) {
        console.error('Balance error:', err);
        ctx.reply('خطا در دریافت موجودی.');
    }
}

/**
 * نمایش سوابق سفارشات (ویندسکرایب و جمنای)
 */
async function handleOrders(ctx) {
    try {
        const db = getDb();
        const user = await getOrCreateTelegramUser(ctx);

        const wsOrdersRes = await db.exec(
            'SELECT order_id, username, password, plan_name, price_usd, created_at FROM windscribe_orders WHERE user_id = ? ORDER BY id DESC LIMIT 5',
            [user.id]
        );

        const geminiOrdersRes = await db.exec(
            'SELECT order_id, invite_link, plan_name, price_usd, created_at FROM gemini_orders WHERE user_id = ? ORDER BY id DESC LIMIT 5',
            [user.id]
        );

        const familyOrdersRes = await db.exec(
            'SELECT order_id, plan_name, customer_email, price_toman, status, created_at FROM family_orders WHERE user_id = ? OR telegram_user_id = ? ORDER BY id DESC LIMIT 5',
            [user.id, ctx.from.id]
        );

        const hasWs = wsOrdersRes.length > 0 && wsOrdersRes[0].values.length > 0;
        const hasGemini = geminiOrdersRes.length > 0 && geminiOrdersRes[0].values.length > 0;
        const hasFamily = familyOrdersRes.length > 0 && familyOrdersRes[0].values.length > 0;

        if (!hasWs && !hasGemini && !hasFamily) {
            return ctx.reply('شما هنوز هیچ سفارشی در سیستم ثبت نکرده‌اید.', {
                ...getMainKeyboardForCtx(ctx),
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('💎 سفارش جمنای فمیلی', 'action_family_menu')],
                    [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                ])
            });
        }

        let msg = `📋 <b>سوابق سفارش‌های شما</b>\n` +
            `──────────────\n\n`;

        if (hasFamily) {
            msg += `💎 <b>سفارش‌های جمنای فمیلی:</b>\n`;
            for (const order of familyOrdersRes[0].values) {
                const [orderId, planName, customerEmail, priceToman, status, createdAt] = order;
                const dateStr = new Date(createdAt).toLocaleDateString('fa-IR');
                const statusLabel = STATUS_LABELS_FA[status] || status;
                msg += `🔖 <code>${escapeHtml(orderId)}</code> (${dateStr})\n` +
                    `📦 <b>پلن:</b> ${escapeHtml(planName)}\n` +
                    `📧 <b>ایمیل:</b> <code>${escapeHtml(customerEmail)}</code>\n` +
                    `💰 <b>مبلغ:</b> <b>${formatToman(priceToman)} تومان</b>\n` +
                    `📌 <b>وضعیت:</b> ${escapeHtml(statusLabel)}\n` +
                    `▫️▫️▫️▫️▫️▫️▫️▫️▫️▫️\n\n`;
            }
        }

        if (hasGemini) {
            msg += `💎 <b>اکانت‌های جمنای پرو ۱۸ ماهه:</b>\n`;
            for (const order of geminiOrdersRes[0].values) {
                const [orderId, inviteLink, planName, priceUsd, createdAt] = order;
                const dateStr = new Date(createdAt).toLocaleDateString('fa-IR');
                msg += `🔖 <code>${orderId}</code> (${dateStr})\n` +
                    `🔗 <b>لینک فعال‌سازی:</b>\n<code>${inviteLink}</code>\n` +
                    `💵 <b>مبلغ:</b> <b>${parseFloat(priceUsd).toFixed(2)} دلار</b>\n` +
                    `▫️▫️▫️▫️▫️▫️▫️▫️▫️▫️\n\n`;
            }
        }

        if (hasWs) {
            msg += `🛡 <b>اکانت‌های ویندسکرایب Pro:</b>\n`;
            for (const order of wsOrdersRes[0].values) {
                const [orderId, username, password, planName, priceUsd, createdAt] = order;
                const dateStr = new Date(createdAt).toLocaleDateString('fa-IR');
                msg += `🔖 <code>${orderId}</code> (${dateStr})\n` +
                    `👤 <b>یوزرنیم:</b> <code>${username}</code>\n` +
                    `🔑 <b>رمز:</b> <code>${password}</code>\n` +
                    `💵 <b>مبلغ:</b> <b>${parseFloat(priceUsd).toFixed(2)} دلار</b>\n` +
                    `▫️▫️▫️▫️▫️▫️▫️▫️▫️▫️\n\n`;
            }
        }

        await ctx.reply(msg, {
            parse_mode: 'HTML',
            ...getMainKeyboardForCtx(ctx),
            ...Markup.inlineKeyboard([
                [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
            ])
        });
    } catch (err) {
        console.error('My orders error:', err);
        ctx.reply('خطا در دریافت سوابق سفارشات.');
    }
}

/**
 * نمایش صفحه راهنما و پشتیبانی
 */
async function handleSupport(ctx) {
    const RLM = '\u200F';
    const helpMsg = `${RLM}☎️ <b>مرکز پشتیبانی مستقیم سیم‌جت</b>\n` +
        `──────────────\n\n` +
        `در صورت نیاز به راهنمایی، فعال‌سازی سریع، پیگیری سفارش یا تمدید مهلت واریز:\n\n` +
        `<blockquote>` +
        `${RLM}👤 <b>اکانت پشتیبانی تلگرام:</b> @${SUPPORT_TELEGRAM_USERNAME}\n` +
        `${RLM}🆔 <b>شناسه عددی:</b> <code>${SUPPORT_TELEGRAM_ID}</code>\n` +
        `${RLM}⏱ <b>پاسخگویی:</b> همه‌روزه — پیگیری سریع سفارش‌های جمنای فمیلی` +
        `</blockquote>`;

    await ctx.reply(helpMsg, {
        parse_mode: 'HTML',
        ...getMainKeyboardForCtx(ctx),
        ...Markup.inlineKeyboard([
            [Markup.button.url(`${RLM}پیام مستقیم به پشتیبانی (@${SUPPORT_TELEGRAM_USERNAME}) 💬`, SUPPORT_TELEGRAM_URL)],
            [Markup.button.callback(`${RLM}سفارش جمنای فمیلی 💎`, 'action_family_menu')],
            [Markup.button.callback(`${RLM}بازگشت به منوی اصلی 🔙`, 'back_to_main')]
        ])
    });
}

/**
 * راه‌اندازی ربات تلگرام
 */
function initTelegramBot() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const adminId = process.env.TELEGRAM_ADMIN_ID ? parseInt(process.env.TELEGRAM_ADMIN_ID, 10) : 7725037224;

    if (!token) {
        console.log('⚠️ TELEGRAM_BOT_TOKEN not configured. Skipping Telegram bot.');
        return null;
    }

    try {
        bot = new Telegraf(token);

        // مدیریت خطاهای سراسری ربات برای جلوگیری از کرش
        bot.catch((err, ctx) => {
            console.error(`❌ Telegram bot unhandled error on ${ctx?.updateType || 'unknown'}:`, err?.message || err);
        });

        // تنظیم بیو و توضیحات صفحه شروع ربات در تلگرام (به صورت خودکار)
        bot.telegram.setMyShortDescription(BOT_SHORT_DESCRIPTION).catch((err) => {
            console.warn('Could not set telegram short description:', err.message);
        });
        bot.telegram.setMyDescription(BOT_DESCRIPTION).catch((err) => {
            console.warn('Could not set telegram description:', err.message);
        });

        // تنظیم دستورات رسمی تلگرام (فعلاً فقط جمنای فمیلی + پنل مدیریت)
        bot.telegram.setMyCommands([
            { command: 'start', description: '🏠 منوی اصلی' },
            { command: 'family', description: '💎 سفارش جمنای فمیلی (پرداخت پس از پرو)' },
            { command: 'orders', description: '📋 سوابق سفارش‌های من' },
            { command: 'support', description: '☎️ پشتیبانی و راهنما' },
            { command: 'admin', description: '👑 پنل مدیریت (مخصوص ادمین)' },
            { command: 'cancel', description: '❌ لغو عملیات و بازگشت' }
        ]).catch((err) => {
            console.warn('Could not set telegram commands:', err.message);
        });

        // ۱. دستورات شروع و منوی اصلی (با پشتیبانی از دیپ‌لینک اکانت فمیلی از وب‌سایت)
        bot.start(async (ctx) => {
            const payload = (ctx.startPayload || ((ctx.message?.text || '').split(' ')[1]) || '').trim();
            if (payload.startsWith('famplan_')) {
                await getOrCreateTelegramUser(ctx);
                const planId = parseInt(payload.replace('famplan_', ''), 10);
                if (planId) {
                    return startFamilyEmailPrompt(ctx, planId);
                }
            } else if (payload.startsWith('fam_')) {
                const tgUser = await getOrCreateTelegramUser(ctx);
                const orderId = payload.replace('fam_', '').trim();
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) {
                    await ctx.reply('⚠️ سفارش مورد نظر یافت نشد.', getMainKeyboard());
                    return sendMainMenu(ctx);
                }
                // امنیت: اتصال سفارش فقط اگر قبلاً متصل نشده یا متعلق به همین کاربر/ادمین باشد
                if (order.telegramUserId && String(order.telegramUserId) !== String(ctx.from.id) && ctx.from.id !== adminId) {
                    await ctx.reply('⛔️ این سفارش متعلق به حساب تلگرام دیگری است.', getMainKeyboard());
                    return sendMainMenu(ctx);
                }
                if (!order.telegramChatId) {
                    const db = getDb();
                    await db.run(
                        `UPDATE family_orders
                         SET telegram_user_id = ?, telegram_chat_id = ?, telegram_username = ?, updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ?`,
                        [ctx.from.id, ctx.chat.id, ctx.from.username || '', orderId]
                    );
                    saveDatabase();
                    const updated = await getFamilyOrderByOrderId(orderId);
                    return showFamilyOrderCurrentStep(ctx, updated);
                }
                return showFamilyOrderCurrentStep(ctx, order);
            }
            return sendMainMenu(ctx);
        });
        bot.command('menu', (ctx) => sendMainMenu(ctx));
        bot.hears(/^(🏠\s*)?(بازگشت به منوی اصلی|منوی اصلی|استارت|شروع)$/i, (ctx) => sendMainMenu(ctx));
        bot.action('back_to_main', async (ctx) => {
            await ctx.answerCbQuery();
            userStates.delete(ctx.from.id);
            return sendMainMenu(ctx);
        });

        // ۲. لغو عملیات (Cancel)
        bot.command('cancel', async (ctx) => {
            userStates.delete(ctx.from.id);
            await ctx.reply('❌ عملیات جاری لغو گردید.', getMainKeyboardForCtx(ctx));
            return sendMainMenu(ctx);
        });
        bot.action('cancel_invoice', async (ctx) => {
            await ctx.answerCbQuery('عملیات لغو شد');
            userStates.delete(ctx.from.id);
            await ctx.reply('❌ عملیات لغو شد و به منوی اصلی بازگشتید.', getMainKeyboardForCtx(ctx));
            return sendMainMenu(ctx);
        });

        const menuGuard = (handler) => (ctx, next) => {
            const st = userStates.get(ctx.from?.id);
            const txt = (ctx.message?.text || '').trim();
            const isExactButton = /^(👨‍👩‍👧‍👦|👑|🛡|💎|💰|📋|☎️|🏠)/.test(txt);
            const inTextInputState = st?.action === 'WAITING_FAMILY_EMAIL' || st?.action?.startsWith('ADMIN_');
            if (!isExactButton && inTextInputState) {
                return next();
            }
            return handler(ctx);
        };

        // ثبت هندلرهای پنل مدیریت کامل داخل ربات (مخصوص ادمین)
        registerAdminPanelHandlers(bot, {
            adminId,
            userStates,
            getMainKeyboard
        });

        // دکمه inline سوابق سفارش‌ها
        bot.action('action_orders_menu', async (ctx) => {
            await ctx.answerCbQuery();
            return handleOrders(ctx);
        });

        // ۲.۵ جمنای فمیلی (۲، ۴ و ۶ میلیونی — پرداخت پس از پرو شدن)
        bot.hears(/(فمیلی|family)/i, menuGuard(handleFamilyMenu));
        bot.command(['family', 'buy_family'], handleFamilyMenu);
        bot.action('action_family_menu', async (ctx) => {
            await ctx.answerCbQuery();
            return handleFamilyMenu(ctx);
        });

        // انتخاب یک پلن فمیلی و درخواست ایمیل
        bot.action(/^fam_plan_(\d+)$/, async (ctx) => {
            await ctx.answerCbQuery();
            await getOrCreateTelegramUser(ctx);
            const planId = parseInt(ctx.match[1], 10);
            return startFamilyEmailPrompt(ctx, planId);
        });

        // کاربر دکمه «ارسال عکس پرو شدن» را می‌زند
        bot.action(/^fam_send_proof_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.reply('⚠️ سفارش یافت نشد.', getMainKeyboard());
                if (order.telegramUserId && String(order.telegramUserId) !== String(ctx.from.id) && ctx.from.id !== adminId) {
                    return ctx.reply('⛔️ دسترسی غیرمجاز.', getMainKeyboard());
                }
                if (order.status !== 'WAITING_PRO_PROOF') {
                    return showFamilyOrderCurrentStep(ctx, order);
                }

                userStates.set(ctx.from.id, {
                    action: 'WAITING_FAMILY_PRO_PHOTO',
                    orderId
                });

                await ctx.reply(
                    `📸 <b>ارسال عکس تایید پرو شدن اکانت</b>\n` +
                    `──────────────\n\n` +
                    `🔖 سفارش: <code>${escapeHtml(orderId)}</code>\n` +
                    `📧 ایمیل: <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
                    `🔍 <b>راهنمای سریع بررسی و عکس‌گرفتن:</b>\n` +
                    `۱. وارد سایت یا اپلیکیشن <b>جمنای</b> (<code>gemini.google.com</code>) شوید.\n` +
                    `۲. مطمئن شوید با همین ایمیل وارد شده‌اید، سپس در گوشه بالا روی <b>نشان دایره‌ای اکانت</b> خود بزنید.\n` +
                    `۳. طوری اسکرین‌شات بگیرید که هم <b>ایمیل/نشان دایره‌ای حساب</b> و هم عبارت <b>PRO / Gemini Advanced</b> دیده شود.\n\n` +
                    `👇 <i>همینجا تصویر اسکرین‌شات را ارسال کنید:</i>`,
                    {
                        parse_mode: 'HTML',
                        ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                    }
                );
            } catch (err) {
                console.error('fam_send_proof error:', err);
            }
        });

        // کاربر پس از تایید پرو شدن، پرداخت کارت به کارت را انتخاب می‌کند
        bot.action(/^fam_pay_card_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.reply('⚠️ سفارش یافت نشد.', getMainKeyboard());
                if (order.telegramUserId && String(order.telegramUserId) !== String(ctx.from.id) && ctx.from.id !== adminId) {
                    return ctx.reply('⛔️ دسترسی غیرمجاز.', getMainKeyboard());
                }
                if (order.status !== 'WAITING_PAYMENT') {
                    return showFamilyOrderCurrentStep(ctx, order);
                }

                const payInfo = await getCardAndCryptoInfo();
                if (!payInfo.cardEnabled) {
                    return ctx.reply('⚠️ واریز کارت به کارت موقتاً غیرفعال است. لطفاً از پرداخت تتر (USDT) استفاده فرمایید.');
                }

                const db = getDb();
                await db.run(
                    "UPDATE family_orders SET payment_method = 'card', updated_at = CURRENT_TIMESTAMP WHERE order_id = ?",
                    [orderId]
                );
                saveDatabase();

                userStates.set(ctx.from.id, {
                    action: 'WAITING_FAMILY_PAYMENT_PROOF',
                    orderId,
                    method: 'card',
                    priceToman: order.priceToman
                });

                const remCard = order.paymentDeadlineAt ? formatRemainingTimeFa(order.paymentDeadlineAt) : '';
                const clockCard = order.paymentDeadlineAt ? formatTehranTime(order.paymentDeadlineAt) : '';
                const deadlineCardLine = clockCard
                    ? `⏰ <b>مهلت واریز:</b> تا ساعت <b>${clockCard}</b> (${remCard} باقی‌مانده)\n\n`
                    : '';

                const msg =
                    `💳 <b>پرداخت کارت به کارت سفارش جمنای فمیلی</b>\n` +
                    `──────────────\n\n` +
                    `🔖 سفارش: <code>${escapeHtml(orderId)}</code>\n` +
                    `${deadlineCardLine}` +
                    `💵 <b>مبلغ دقیق قابل انتقال:</b>\n` +
                    `👉 <b><code>${formatToman(order.priceToman)} تومان</code></b>\n\n` +
                    `🏦 <b>مشخصات حساب مقصد:</b>\n` +
                    `▫️ بانک: <b>${escapeHtml(payInfo.bankName)}</b>\n` +
                    `▫️ به نام: <b>${escapeHtml(payInfo.cardHolder)}</b>\n` +
                    `▫️ شماره کارت (لمس برای کپی):\n` +
                    `👉 <code>${payInfo.cardNumber}</code>\n\n` +
                    `──────────────\n` +
                    `📸 پس از واریز، <b>عکس رسید</b> یا <b>کد پیگیری بانکی</b> را همینجا ارسال فرمایید.`;

                await ctx.reply(msg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                });
            } catch (err) {
                console.error('fam_pay_card error:', err);
                ctx.reply('خطا در نمایش اطلاعات کارت.');
            }
        });

        // کاربر پس از تایید پرو شدن، پرداخت تتر (USDT) را انتخاب می‌کند
        bot.action(/^fam_pay_crypto_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.reply('⚠️ سفارش یافت نشد.', getMainKeyboard());
                if (order.telegramUserId && String(order.telegramUserId) !== String(ctx.from.id) && ctx.from.id !== adminId) {
                    return ctx.reply('⛔️ دسترسی غیرمجاز.', getMainKeyboard());
                }
                if (order.status !== 'WAITING_PAYMENT') {
                    return showFamilyOrderCurrentStep(ctx, order);
                }

                const payInfo = await getCardAndCryptoInfo();
                const amountUsd = payInfo.rate > 0 ? parseFloat((order.priceToman / payInfo.rate).toFixed(2)) : 0;

                const db = getDb();
                await db.run(
                    "UPDATE family_orders SET payment_method = 'crypto', payment_amount_usd = ?, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?",
                    [amountUsd, orderId]
                );
                saveDatabase();

                userStates.set(ctx.from.id, {
                    action: 'WAITING_FAMILY_PAYMENT_PROOF',
                    orderId,
                    method: 'crypto',
                    priceToman: order.priceToman,
                    amountUsd
                });

                const remCrypto = order.paymentDeadlineAt ? formatRemainingTimeFa(order.paymentDeadlineAt) : '';
                const clockCrypto = order.paymentDeadlineAt ? formatTehranTime(order.paymentDeadlineAt) : '';
                const deadlineCryptoLine = clockCrypto
                    ? `⏰ <b>مهلت واریز:</b> تا ساعت <b>${clockCrypto}</b> (${remCrypto} باقی‌مانده)\n\n`
                    : '';

                const msg =
                    `🪙 <b>پرداخت با تتر (USDT) سفارش جمنای فمیلی</b>\n` +
                    `──────────────\n\n` +
                    `🔖 سفارش: <code>${escapeHtml(orderId)}</code>\n` +
                    `${deadlineCryptoLine}` +
                    `💵 <b>مبلغ قابل انتقال:</b> <b><code>${amountUsd.toFixed(2)} USDT</code></b>\n` +
                    `<i>(معادل ${formatToman(order.priceToman)} تومان با نرخ لحظه‌ای ${formatToman(payInfo.rate)} تومان)</i>\n\n` +
                    `⚡️ <b>شبکه BSC (BEP20 - کارمزد کم):</b>\n👉 <code>${payInfo.bscAddress}</code>\n\n` +
                    `🌐 <b>شبکه ترون (TRC20):</b>\n👉 <code>${payInfo.trc20Address}</code>\n\n` +
                    `──────────────\n` +
                    `📸 پس از انتقال، <b>هش تراکنش (TXID)</b> یا <b>عکس رسید</b> را همینجا ارسال فرمایید.`;

                await ctx.reply(msg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                });
            } catch (err) {
                console.error('fam_pay_crypto error:', err);
                ctx.reply('خطا در نمایش آدرس تتر.');
            }
        });

        // اکشن‌های ادمین روی سفارشات فمیلی
        bot.action(/^fam_adm_activate_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('این سفارش بسته شده است.', { show_alert: true });
                }

                const guideText = await getEffectiveInstructions('', order.planId);
                const db = getDb();
                await db.run(
                    `UPDATE family_orders SET status = 'WAITING_PRO_PROOF', activation_guide_sent = ?, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                    [guideText, orderId]
                );
                saveDatabase();

                const updated = await getFamilyOrderByOrderId(orderId);
                const sent = await sendFamilyActivationMessage(updated, guideText);

                await ctx.answerCbQuery(sent ? '✅ راهنما برای کاربر ارسال شد!' : 'وضعیت ثبت شد (کاربر هنوز ربات را باز نکرده).');
                await appendAdminDecision(ctx, `\n\n✅ <b>فعال شد و راهنما ${sent ? 'برای کاربر ارسال گردید' : 'ذخیره شد (منتظر ورود کاربر به ربات)'}.</b>`);
            } catch (err) {
                console.error('fam_adm_activate error:', err);
                ctx.answerCbQuery('خطا: ' + err.message, { show_alert: true });
            }
        });

        bot.action(/^fam_adm_custom_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                await ctx.answerCbQuery();
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.reply('⚠️ سفارش یافت نشد.');
                if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
                    return ctx.reply('⚠️ این سفارش بسته شده است.');
                }

                userStates.set(ctx.from.id, {
                    action: 'ADMIN_WAITING_FAM_GUIDE',
                    orderId
                });

                await ctx.reply(
                    `✍️ <b>ارسال راهنمای دلخواه برای سفارش <code>${escapeHtml(orderId)}</code></b>\n` +
                    `📧 ایمیل مشتری: <code>${escapeHtml(order.customerEmail)}</code>\n\n` +
                    `لطفاً متن راهنما یا لینک دعوت اختصاصی را همینجا ارسال نمایید. به محض ارسال، برای کاربر فرستاده می‌شود و منتظر عکس پرو شدن او می‌مانیم.`,
                    {
                        parse_mode: 'HTML',
                        ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                    }
                );
            } catch (err) {
                console.error('fam_adm_custom error:', err);
            }
        });

        bot.action(/^fam_adm_approvepro_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('این سفارش بسته شده است.', { show_alert: true });
                }

                const updated = await setOrderWaitingPayment(orderId, { setProApproved: true });
                const sent = await sendFamilyPaymentRequestMessage(updated);
                const deadlineClock = formatTehranTime(updated.paymentDeadlineAt);

                await ctx.answerCbQuery(sent ? '✅ تایید شد و مهلت ۲ ساعته آغاز شد!' : 'تایید ثبت شد.');
                await appendAdminDecision(ctx, `\n\n✅ <b>پرو شدن اکانت تایید شد و پیام درخواست واریز (مهلت ۲ ساعت تا ${deadlineClock}) ارسال گردید.</b>`);
            } catch (err) {
                console.error('fam_adm_approvepro error:', err);
                ctx.answerCbQuery('خطا: ' + err.message, { show_alert: true });
            }
        });

        bot.action(/^fam_adm_rejectpro_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('این سفارش بسته شده است.', { show_alert: true });
                }

                const db = getDb();
                await db.run(
                    `UPDATE family_orders SET status = 'WAITING_PRO_PROOF', updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                    [orderId]
                );
                saveDatabase();

                const updated = await getFamilyOrderByOrderId(orderId);
                await sendFamilyProRejectedMessage(updated);

                await ctx.answerCbQuery('🔄 درخواست عکس جدید ارسال شد.');
                await appendAdminDecision(ctx, `\n\n🔄 <b>عکس پرو رد شد و از کاربر عکس واضح‌تر خواسته شد.</b>`);
            } catch (err) {
                console.error('fam_adm_rejectpro error:', err);
            }
        });

        bot.action(/^fam_adm_approvepay_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED') {
                    return ctx.answerCbQuery('این سفارش قبلاً تکمیل شده است.', { show_alert: true });
                }
                if (order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('سفارش لغو شده است.', { show_alert: true });
                }

                const db = getDb();
                await db.run(
                    `UPDATE family_orders SET status = 'COMPLETED', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                    [orderId]
                );
                saveDatabase();

                const updated = await getFamilyOrderByOrderId(orderId);
                await sendFamilyCompletedMessage(updated);

                await ctx.answerCbQuery('✅ واریز تایید و سفارش تکمیل شد!');
                await appendAdminDecision(ctx, `\n\n✅ <b>واریز تایید شد و سفارش ${escapeHtml(orderId)} تکمیل گردید.</b>`);
            } catch (err) {
                console.error('fam_adm_approvepay error:', err);
                ctx.answerCbQuery('خطا: ' + err.message, { show_alert: true });
            }
        });

        bot.action(/^fam_adm_rejectpay_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('این سفارش بسته شده است.', { show_alert: true });
                }

                const updated = await setOrderWaitingPayment(orderId);
                await sendFamilyPaymentRejectedMessage(updated);

                await ctx.answerCbQuery('🔄 رسید رد شد و مهلت ۲ ساعته تمدید شد.');
                await appendAdminDecision(ctx, `\n\n🔄 <b>رسید پرداخت رد شد و مهلت ۲ ساعته جدید به کاربر اطلاع داده شد.</b>`);
            } catch (err) {
                console.error('fam_adm_rejectpay error:', err);
            }
        });

        // تمدید ۲ ساعته مهلت واریز (برای سفارش‌های در انتظار واریز یا منقضی‌شده)
        bot.action(/^fam_adm_extend_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED') {
                    return ctx.answerCbQuery('این سفارش قبلاً تسویه شده است.', { show_alert: true });
                }

                const updated = await setOrderWaitingPayment(orderId, { adminNote: '' });
                await sendFamilyPaymentRequestMessage(updated);
                const deadlineClock = formatTehranTime(updated.paymentDeadlineAt);

                await ctx.answerCbQuery(`🔄 مهلت تا ساعت ${deadlineClock} تمدید شد.`);
                await appendAdminDecision(ctx, `\n\n🔄 <b>مهلت واریز ۲ ساعت دیگر (تا ساعت ${deadlineClock}) تمدید شد.</b>`);
            } catch (err) {
                console.error('fam_adm_extend error:', err);
            }
        });

        // بازگرداندن دستی ۱ عدد موجودی پس از حذف ایمیل منقضی‌شده از گروه فمیلی
        bot.action(/^fam_adm_restock_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const restored = await restoreOrderStock(orderId);
                await ctx.answerCbQuery(restored ? '♻️ ۱ عدد به موجودی برگشت.' : 'موجودی قبلاً برگشت داده شده بود.', { show_alert: !restored });
                if (restored) {
                    await appendAdminDecision(ctx, `\n\n♻️ <b>۱ عدد به موجودی پلن بازگردانده شد.</b>`);
                }
            } catch (err) {
                console.error('fam_adm_restock error:', err);
            }
        });

        bot.action(/^fam_adm_cancel_(FAM_[A-Za-z0-9]+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                const orderId = ctx.match[1];
                const order = await getFamilyOrderByOrderId(orderId);
                if (!order) return ctx.answerCbQuery('سفارش یافت نشد.', { show_alert: true });
                if (order.status === 'COMPLETED') {
                    return ctx.answerCbQuery('سفارش تکمیل‌شده قابل لغو نیست.', { show_alert: true });
                }
                if (order.status === 'CANCELLED') {
                    return ctx.answerCbQuery('قبلاً لغو شده است.', { show_alert: true });
                }

                const db = getDb();
                await db.run(
                    `UPDATE family_orders SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                    [orderId]
                );
                const restored = await restoreOrderStock(orderId);
                saveDatabase();

                const updated = await getFamilyOrderByOrderId(orderId);
                await sendFamilyCancelledMessage(updated);

                await ctx.answerCbQuery(restored ? '❌ لغو شد و موجودی برگشت.' : '❌ لغو شد.');
                await appendAdminDecision(ctx, `\n\n❌ <b>سفارش لغو شد${restored ? ' و ۱ عدد به موجودی پلن بازگردانده شد' : ''}.</b>`);
            } catch (err) {
                console.error('fam_adm_cancel error:', err);
            }
        });

        // ۳. خرید ویندسکرایب
        bot.hears(/خرید.*ویندسکرایب/i, menuGuard(handleBuyWindscribe));
        bot.command(['windscribe', 'buy_windscribe'], handleBuyWindscribe);
        bot.action('action_buy_menu', async (ctx) => {
            await ctx.answerCbQuery();
            return handleBuyWindscribe(ctx);
        });

        // ۴. خرید جمنای → فعلاً فقط محصول جمنای فمیلی فعال است
        bot.hears(/(جمنای|gemini)/i, menuGuard(handleFamilyMenu));
        bot.command(['gemini', 'buy_gemini'], handleFamilyMenu);
        bot.action('action_buy_gemini', async (ctx) => {
            await ctx.answerCbQuery();
            return handleFamilyMenu(ctx);
        });

        // ۵. اکشن نهایی تأیید خرید اکانت ویندسکرایب (`buy_ws_...`)
        bot.action(/^buy_ws_([\d.]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery('در حال پردازش و تحویل سفارش...');
                const db = getDb();
                const user = await getOrCreateTelegramUser(ctx);

                const priceRow = await db.exec("SELECT value FROM settings WHERE key = 'windscribe_monthly_price'");
                const priceUsd = priceRow.length > 0 && priceRow[0].values.length > 0 ? parseFloat(priceRow[0].values[0][0]) || 4.0 : 4.0;

                if (user.balance < priceUsd) {
                    return ctx.reply('⚠️ موجودی کیف‌پول شما کافی نیست.', {
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('💳 افزایش موجودی', 'charge_card')],
                            [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }

                const accRow = await db.exec("SELECT id, username, password FROM windscribe_accounts WHERE status = 'AVAILABLE' ORDER BY id ASC LIMIT 1");
                if (accRow.length === 0 || accRow[0].values.length === 0) {
                    return ctx.reply('⚠️ متاسفانه موجودی انبار به اتمام رسیده است.', {
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }

                const [accountId, username, password] = accRow[0].values[0];
                const orderId = 'WS_TG_' + Date.now().toString().slice(-8);

                const rate = await paymentService.getWallexRate();
                const priceToman = Math.round(priceUsd * rate);

                await db.run('UPDATE users SET balance = balance - ? WHERE id = ?', [priceUsd, user.id]);
                await db.run(
                    "UPDATE windscribe_accounts SET status = 'SOLD', sold_to_user_id = ?, sold_at = CURRENT_TIMESTAMP, order_id = ? WHERE id = ?",
                    [user.id, orderId, accountId]
                );
                await db.run(
                    `INSERT INTO windscribe_orders (user_id, order_id, account_id, username, password, plan_name, price_usd, price_toman)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [user.id, orderId, accountId, username, password, 'پلن ۱ ماهه نامحدود تلگرام', priceUsd, priceToman]
                );
                saveDatabase();

                const newBalance = user.balance - priceUsd;

                const successMsg = `🎉 <b>اکانت ویندسکرایب شما با موفقیت صادر شد!</b>\n` +
                    `──────────────\n\n` +
                    `🔖 <b>شماره سفارش:</b> <code>${orderId}</code>\n` +
                    `💵 <b>مبلغ پرداختی:</b> <b>${priceUsd.toFixed(2)} دلار</b> (${priceToman.toLocaleString()} تومان)\n\n` +
                    `👤 <b>نام کاربری (Username):</b>\n` +
                    `<code>${username}</code>\n` +
                    `<i>(جهت کپی نام‌کاربری لمس فرمایید)</i>\n\n` +
                    `🔑 <b>رمز عبور (Password):</b>\n` +
                    `<code>${password}</code>\n` +
                    `<i>(جهت کپی رمز عبور لمس فرمایید)</i>\n\n` +
                    `──────────────\n` +
                    `💰 <b>موجودی باقی‌مانده کیف‌پول:</b> <b>${newBalance.toFixed(2)} دلار</b>\n\n` +
                    `💡 <b>راهنمای اتصال:</b> نرم‌افزار رسمی Windscribe را باز کنید، مشخصات فوق را در بخش لاگین وارد کرده و از پروتکل <b>WireGuard</b> یا <b>Stealth</b> استفاده نمایید.`;

                await ctx.reply(successMsg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                    ])
                });
            } catch (err) {
                console.error('Buy action error:', err);
                ctx.reply('خطا در تکمیل خرید اکانت: ' + err.message);
            }
        });

        // ۶. اکشن نهایی تأیید خرید اکانت جمنای پرو (`buy_gemini_...`)
        bot.action(/^buy_gemini_([\d.]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery('در حال پردازش و صدور لینک...');
                const db = getDb();
                const user = await getOrCreateTelegramUser(ctx);

                const priceRow = await db.exec("SELECT value FROM settings WHERE key = 'gemini_18m_price'");
                const priceUsd = priceRow.length > 0 && priceRow[0].values.length > 0 ? parseFloat(priceRow[0].values[0][0]) || 12.0 : 12.0;

                if (user.balance < priceUsd) {
                    return ctx.reply('⚠️ موجودی کیف‌پول شما کافی نیست.', {
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('💳 افزایش موجودی', 'charge_card')],
                            [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }

                // گرفتن ۱ لینک موجود از انبار
                const linkRow = await db.exec("SELECT id, invite_link FROM gemini_links WHERE status = 'AVAILABLE' ORDER BY id ASC LIMIT 1");
                if (linkRow.length === 0 || linkRow[0].values.length === 0) {
                    return ctx.reply('⚠️ متاسفانه موجودی لینک‌های جمنای به اتمام رسیده است.', {
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }

                const [linkId, inviteLink] = linkRow[0].values[0];
                const orderId = 'GEM_TG_' + Date.now().toString().slice(-8);

                const instrRow = await db.exec("SELECT value FROM settings WHERE key = 'gemini_instructions'");
                const instructions = instrRow.length > 0 && instrRow[0].values.length > 0 
                    ? instrRow[0].values[0][0] 
                    : 'روی لینک فعال‌سازی بزنید و با اکانت جیمیل خود وارد شوید تا پلن فعال شود.';

                const rate = await paymentService.getWallexRate();
                const priceToman = Math.round(priceUsd * rate);

                // کسر موجودی و ثبت سفارش
                await db.run('UPDATE users SET balance = balance - ? WHERE id = ?', [priceUsd, user.id]);
                await db.run(
                    "UPDATE gemini_links SET status = 'SOLD', sold_to_user_id = ?, sold_at = CURRENT_TIMESTAMP, order_id = ? WHERE id = ?",
                    [user.id, orderId, linkId]
                );
                await db.run(
                    `INSERT INTO gemini_orders (user_id, order_id, link_id, invite_link, plan_name, price_usd, price_toman, instructions)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [user.id, orderId, linkId, inviteLink, 'اکانت جمنای پرو ۱۸ ماهه', priceUsd, priceToman, instructions]
                );
                saveDatabase();

                const newBalance = user.balance - priceUsd;

                const successMsg = `🎉 <b>اشتراک ۱۸ ماهه جمنای پرو با موفقیت صادر شد!</b>\n` +
                    `──────────────\n\n` +
                    `🔖 <b>شماره سفارش:</b> <code>${orderId}</code>\n` +
                    `💵 <b>مبلغ پرداختی:</b> <b>${priceUsd.toFixed(2)} دلار</b> (${priceToman.toLocaleString()} تومان)\n\n` +
                    `🔗 <b>لینک اختصاصی فعال‌سازی:</b>\n` +
                    `<code>${inviteLink}</code>\n` +
                    `<i>(جهت کپی لینک روی آن ضربه بزنید یا از دکمه زیر مستقیماً باز فرمایید)</i>\n\n` +
                    `📌 <b>راهنمای فعال‌سازی:</b>\n` +
                    `${instructions}\n\n` +
                    `──────────────\n` +
                    `💰 <b>موجودی باقی‌مانده کیف‌پول:</b> <b>${newBalance.toFixed(2)} دلار</b>`;

                const buttons = [];
                if (inviteLink.startsWith('http://') || inviteLink.startsWith('https://')) {
                    buttons.push([Markup.button.url('🚀 ورود به لینک فعال‌سازی', inviteLink)]);
                }
                buttons.push([Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]);

                await ctx.reply(successMsg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard(buttons)
                });
            } catch (err) {
                console.error('Buy Gemini action error:', err);
                ctx.reply('خطا در تکمیل سفارش جمنای: ' + err.message);
            }
        });

        // ۷. موجودی و شارژ کیف‌پول
        bot.hears(/موجودی/i, menuGuard(handleWallet));
        bot.command('wallet', handleWallet);

        // ۸. اکشن انتخاب شارژ کارت به کارت
        bot.action('charge_card', async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const rate = await paymentService.getWallexRate();

                const msg = `💳 <b>افزایش موجودی با کارت به کارت (شتاب)</b>\n` +
                    `──────────────\n\n` +
                    `📊 نرخ روز: هر دلار معادل <b>${rate.toLocaleString()} تومان</b>\n\n` +
                    `👇 <i>مبلغ مورد نظر جهت شارژ را انتخاب فرمایید:</i>`;

                await ctx.reply(msg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [
                            Markup.button.callback('۴ دلار (ویندسکرایب)', 'init_card_4'),
                            Markup.button.callback('۱۲ دلار (جمنای پرو)', 'init_card_12')
                        ],
                        [
                            Markup.button.callback('۲۰ دلار', 'init_card_20'),
                            Markup.button.callback('۵۰ دلار', 'init_card_50')
                        ],
                        [
                            Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')
                        ]
                    ])
                });
            } catch (err) {
                console.error('charge_card error:', err);
            }
        });

        // ۹. تولید فاکتور کارت به کارت برای مبلغ خاص
        bot.action(/^init_card_(\d+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const usd = parseInt(ctx.match[1], 10);
                const db = getDb();
                const user = await getOrCreateTelegramUser(ctx);

                // دریافت تنظیمات کارت
                const settingsRes = await db.exec("SELECT key, value FROM settings WHERE key LIKE 'card_%'");
                const settings = {};
                if (settingsRes.length > 0 && settingsRes[0].values) {
                    settingsRes[0].values.forEach(([k, v]) => { settings[k] = v; });
                }

                if (settings.card_enabled === 'false') {
                    return ctx.reply('⚠️ واریز کارت به کارت موقتاً غیرفعال است.', {
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }

                const rate = await paymentService.getWallexRate();
                const amountToman = Math.round(usd * rate);
                const invoiceId = 'CARD_TG_' + Date.now().toString().slice(-8);

                // ذخیره در جدول تراکنش‌ها
                await db.run(
                    `INSERT INTO transactions (user_id, invoice_id, amount_usd, amount_toman, gateway, status, telegram_chat_id)
                     VALUES (?, ?, ?, ?, 'card', 'PENDING', ?)`,
                    [user.id, invoiceId, usd, amountToman, ctx.chat.id]
                );
                saveDatabase();

                // ذخیره وضعیت کاربر
                userStates.set(ctx.from.id, {
                    action: 'WAITING_CARD_RECEIPT',
                    invoiceId,
                    amountUsd: usd,
                    amountToman
                });

                const rawCardNumber = settings.card_number || '6037-9979-5555-4444';
                const cardHolder = settings.card_holder || 'مدیریت سیم‌جت';
                const bankName = settings.card_bank || 'بانک پاسارگاد';
                const cleanCard = rawCardNumber.replace(/\D/g, '');

                const invoiceHtml = `🧾 <b>فاکتور پرداخت کارت به کارت</b>\n` +
                    `──────────────\n\n` +
                    `💎 <b>مبلغ دقیق قابل انتقال:</b>\n` +
                    `👉 <b><code>${amountToman.toLocaleString()} تومان</code></b>\n` +
                    `<i>(معادل ${usd}.00 دلار)</i>\n\n` +
                    `🏦 <b>مشخصات حساب بانکی مقصد:</b>\n` +
                    `▫️ بانک صادرکننده: <b>${bankName}</b>\n` +
                    `▫️ به نام: <b>${cardHolder}</b>\n` +
                    `▫️ شماره کارت (جهت کپی لمس کنید):\n` +
                    `👉 <code>${cleanCard}</code>\n\n` +
                    `🔖 شناسه فاکتور: <code>${invoiceId}</code>\n` +
                    `──────────────\n` +
                    `📸 <b>مرحله بعد:</b>\n` +
                    `پس از واریز وجه، لطفاً <b>عکس اسکرین‌شات رسید</b> یا <b>کد پیگیری</b> را همینجا ارسال فرمایید.\n\n` +
                    `❌ <i>در صورت تمایل به لغو، روی دکمه زیر بزنید:</i>`;

                await ctx.reply(invoiceHtml, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('❌ لغو فاکتور و بازگشت به منو', 'cancel_invoice')]
                    ])
                });
            } catch (err) {
                console.error('init_card error:', err);
                ctx.reply('خطا در صدور فاکتور.');
            }
        });

        // ۱۰. اکشن انتخاب شارژ با ارز دیجیتال تتر (USDT)
        bot.action('charge_crypto', async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const db = getDb();
                const user = await getOrCreateTelegramUser(ctx);
                const bscAddress = process.env.WALLEX_USDT_BSC_ADDRESS || '0x19b3c81ffe912e995c20cef4db50f289379bd9c7';
                const trc20Address = process.env.WALLEX_USDT_TRC20_ADDRESS || 'TD8ue5Ta8S9Hu1K1MwiVmRmKrcTsweD7xP';
                const rate = await paymentService.getWallexRate();

                const invoiceId = 'USDT_TG_' + Date.now().toString().slice(-8);

                // ثبت اولیه فاکتور در دیتابیس
                await db.run(
                    `INSERT INTO transactions (user_id, invoice_id, amount_usd, gateway, status, telegram_chat_id)
                     VALUES (?, ?, 0, 'crypto', 'PENDING', ?)`,
                    [user.id, invoiceId, ctx.chat.id]
                );
                saveDatabase();

                // فعال‌سازی حالت انتظار دریافت هش تراکنش
                userStates.set(ctx.from.id, {
                    action: 'WAITING_CRYPTO_TXID',
                    invoiceId,
                    amountUsd: 0
                });

                const msg = `🪙 <b>شارژ حساب با ارز دیجیتال تتر (USDT)</b>\n` +
                    `──────────────\n` +
                    `📊 نرخ لحظه‌ای تتر: <b>${rate.toLocaleString()} تومان</b>\n\n` +
                    `⚡️ <b>شبکه BSC (BEP20 - کارمزد کم):</b>\n` +
                    `👉 <code>${bscAddress}</code>\n` +
                    `<i>(جهت کپی آدرس لمس کنید)</i>\n\n` +
                    `🌐 <b>شبکه ترون (TRC20):</b>\n` +
                    `👉 <code>${trc20Address}</code>\n` +
                    `<i>(جهت کپی آدرس لمس کنید)</i>\n\n` +
                    `──────────────\n` +
                    `🔖 شناسه فاکتور: <code>${invoiceId}</code>\n\n` +
                    `👇 <i>یکی از مبالغ زیر را انتخاب فرمایید یا مستقیماً <b>کد رهگیری هش (TXID)</b> یا <b>عکس رسید</b> را همینجا ارسال نمایید:</i>`;

                await ctx.reply(msg, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [
                            Markup.button.callback('۴ دلار (ویندسکرایب)', `init_crypto_4_${invoiceId}`),
                            Markup.button.callback('۱۲ دلار (جمنای پرو)', `init_crypto_12_${invoiceId}`)
                        ],
                        [
                            Markup.button.callback('۲۰ دلار', `init_crypto_20_${invoiceId}`),
                            Markup.button.callback('۵۰ دلار', `init_crypto_50_${invoiceId}`)
                        ],
                        [
                            Markup.button.callback('❌ لغو فاکتور و بازگشت', 'cancel_invoice')
                        ]
                    ])
                });
            } catch (err) {
                console.error('charge_crypto error:', err);
                ctx.reply('خطا در صدور فاکتور کریپتو.');
            }
        });

        // ۱۰.۱ اکشن تعیین مبلغ فاکتور کریپتو
        bot.action(/^init_crypto_(\d+)_([A-Za-z0-9_]+)$/, async (ctx) => {
            try {
                await ctx.answerCbQuery();
                const usd = parseInt(ctx.match[1], 10);
                const invoiceId = ctx.match[2];
                const db = getDb();

                await db.run('UPDATE transactions SET amount_usd = ? WHERE invoice_id = ?', [usd, invoiceId]);
                saveDatabase();

                userStates.set(ctx.from.id, {
                    action: 'WAITING_CRYPTO_TXID',
                    invoiceId,
                    amountUsd: usd
                });

                const bscAddress = process.env.WALLEX_USDT_BSC_ADDRESS || '0x19b3c81ffe912e995c20cef4db50f289379bd9c7';
                const trc20Address = process.env.WALLEX_USDT_TRC20_ADDRESS || 'TD8ue5Ta8S9Hu1K1MwiVmRmKrcTsweD7xP';

                const planHtml = `🧾 <b>فاکتور شارژ ${usd}.00 دلار با تتر (USDT)</b>\n` +
                    `──────────────\n\n` +
                    `💵 <b>مبلغ قابل انتقال:</b> <code>${usd}.00 USDT</code>\n` +
                    `🔖 شناسه فاکتور: <code>${invoiceId}</code>\n\n` +
                    `⚡️ <b>آدرس شبکه BSC (BEP20):</b>\n👉 <code>${bscAddress}</code>\n\n` +
                    `🌐 <b>آدرس شبکه ترون (TRC20):</b>\n👉 <code>${trc20Address}</code>\n\n` +
                    `──────────────\n` +
                    `📸 <b>مرحله بعد:</b>\n` +
                    `لطفاً پس از انتقال وجه، <b>کد رهگیری هش (TXID)</b> یا <b>تصویر اسکرین‌شات تراکنش</b> را همینجا ارسال فرمایید.`;

                await ctx.reply(planHtml, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('❌ لغو فاکتور', 'cancel_invoice')]
                    ])
                });
            } catch (err) {
                console.error('init_crypto error:', err);
            }
        });

        // ۱۱. دریافت ایمیل/عکس پرو/رسید فمیلی، راهنمای دلخواه ادمین، فیش کارت به کارت و هش کریپتو (TXID)
        bot.on(['photo', 'text'], async (ctx, next) => {
            const rawText = ctx.message?.text ? ctx.message.text.trim() : '';

            let state = userStates.get(ctx.from.id);

            // خروج سریع در صورت ارسال دستورات عمومی یا دکمه‌های منو
            if (rawText) {
                const isCancelWord = /^(انصراف|لغو|بازگشت|منوی اصلی)$/i.test(rawText) || rawText === '/cancel';
                const isMenuBtn = rawText.startsWith('/') || /^(🏠|👑|👨‍👩‍👧‍👦|🛡|💎|💰|📋|☎️)/.test(rawText);
                const inFreeTextState = state && (state.action === 'WAITING_FAMILY_EMAIL' || state.action?.startsWith('ADMIN_'));
                const isMenuKeyword = !inFreeTextState
                    ? /^(انصراف|لغو|بازگشت|منوی اصلی|شروع|خرید|موجودی|سوابق|سفارش|پشتیبانی|جمنای|ویندسکرایب|فمیلی)/i.test(rawText)
                    : false;

                if (isCancelWord || isMenuBtn || isMenuKeyword) {
                    if (state) {
                        userStates.delete(ctx.from.id);
                        if (isCancelWord) {
                            await ctx.reply('❌ عملیات جاری لغو شد.', getMainKeyboardForCtx(ctx));
                            return sendMainMenu(ctx);
                        }
                    }
                    return next();
                }
            }

            // ۱۱.۰.صف) پردازش ورودی‌های متنی پنل مدیریت ادمین (افزودن/کاستن موجودی، قیمت، شماره کارت، راهنما)
            if (state?.action?.startsWith('ADMIN_') && state.action !== 'ADMIN_WAITING_FAM_GUIDE') {
                const handled = await handleAdminTextInput(ctx, state, rawText, { adminId, userStates });
                if (handled) return;
            }

            // پشتیبانی ضد-ری‌استارت (مثلاً پس از خوابیدن و بیدار شدن Render):
            // اگر state در حافظه نبود، سفارش باز فمیلی کاربر را از دیتابیس بررسی می‌کنیم
            if (!state && ctx.from?.id) {
                try {
                    const hasPhoto = !!(ctx.message?.photo && ctx.message.photo.length > 0);
                    const isTxidLike = rawText && /^(0x)?[a-fA-F0-9]{32,80}$/.test(rawText);

                    if (hasPhoto) {
                        const waitingPayOrder = await getLatestOrderByTelegramStatus(ctx.from.id, ['WAITING_PAYMENT']);
                        if (waitingPayOrder) {
                            state = {
                                action: 'WAITING_FAMILY_PAYMENT_PROOF',
                                orderId: waitingPayOrder.orderId,
                                method: waitingPayOrder.paymentMethod || 'card',
                                priceToman: waitingPayOrder.priceToman,
                                amountUsd: waitingPayOrder.paymentAmountUsd
                            };
                        } else {
                            const waitingProOrder = await getLatestOrderByTelegramStatus(ctx.from.id, ['WAITING_PRO_PROOF']);
                            if (waitingProOrder) {
                                state = {
                                    action: 'WAITING_FAMILY_PRO_PHOTO',
                                    orderId: waitingProOrder.orderId
                                };
                            }
                        }
                    } else if (isTxidLike) {
                        const waitingPayOrder = await getLatestOrderByTelegramStatus(ctx.from.id, ['WAITING_PAYMENT']);
                        if (waitingPayOrder) {
                            state = {
                                action: 'WAITING_FAMILY_PAYMENT_PROOF',
                                orderId: waitingPayOrder.orderId,
                                method: 'crypto',
                                priceToman: waitingPayOrder.priceToman,
                                amountUsd: waitingPayOrder.paymentAmountUsd
                            };
                        }
                    }
                } catch (fbErr) {
                    console.error('Family DB fallback state check error:', fbErr.message);
                }
            }

            // ۱۱.۰.الف) ادمین در حال ارسال راهنمای دلخواه برای سفارش اکانت فمیلی
            if (state?.action === 'ADMIN_WAITING_FAM_GUIDE' && ctx.from.id === adminId) {
                try {
                    const guideText = rawText || (ctx.message?.caption || '').trim();
                    if (!guideText) {
                        return ctx.reply('⚠️ لطفاً متن راهنما یا لینک دعوت را به صورت متنی ارسال کنید.');
                    }
                    const { orderId } = state;
                    const db = getDb();
                    await db.run(
                        `UPDATE family_orders SET status = 'WAITING_PRO_PROOF', activation_guide_sent = ?, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                        [guideText, orderId]
                    );
                    saveDatabase();
                    userStates.delete(ctx.from.id);

                    const updated = await getFamilyOrderByOrderId(orderId);
                    const sent = updated ? await sendFamilyActivationMessage(updated, guideText) : false;

                    return ctx.reply(
                        sent
                            ? `✅ راهنمای دلخواه برای سفارش <code>${escapeHtml(orderId)}</code> به کاربر ارسال شد و وضعیت روی «منتظر عکس پرو شدن» قرار گرفت.`
                            : `✅ راهنما ذخیره شد اما کاربر هنوز ربات تلگرام را باز نکرده است (به محض ورود، این راهنما را می‌بیند).`,
                        { parse_mode: 'HTML', ...getMainKeyboard() }
                    );
                } catch (err) {
                    console.error('ADMIN_WAITING_FAM_GUIDE error:', err);
                    return ctx.reply('خطا در ارسال راهنما: ' + err.message);
                }
            }

            // ۱۱.۰.ب) کاربر ایمیل خود را برای سفارش اکانت فمیلی ارسال کرده
            if (state?.action === 'WAITING_FAMILY_EMAIL') {
                if (!rawText) {
                    return ctx.reply('📧 لطفاً ایمیل خود را به صورت متن ارسال کنید. مثال: example@gmail.com');
                }
                if (!isValidEmail(rawText)) {
                    return ctx.reply(
                        '⚠️ فرمت ایمیل وارد شده صحیح نیست!\nلطفاً یک آدرس ایمیل معتبر مانند <code>example@gmail.com</code> ارسال فرمایید (یا /cancel بزنید).',
                        {
                            parse_mode: 'HTML',
                            ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                        }
                    );
                }

                try {
                    const user = await getOrCreateTelegramUser(ctx);
                    const result = await createFamilyOrder({
                        userId: user.id,
                        planId: state.planId,
                        email: rawText,
                        source: 'telegram',
                        telegramUserId: ctx.from.id,
                        telegramChatId: ctx.chat.id,
                        telegramUsername: ctx.from.username || ''
                    });

                    userStates.delete(ctx.from.id);

                    if (!result.success) {
                        return ctx.reply(`⚠️ ${result.message}`, {
                            ...getMainKeyboard(),
                            ...Markup.inlineKeyboard([[Markup.button.callback('👨‍👩‍👧‍👦 مشاهده اکانت‌های فمیلی', 'action_family_menu')]])
                        });
                    }

                    const order = result.order;
                    await notifyAdminNewFamilyOrder(order);

                    const confirmMsg =
                        `✅ <b>سفارش اکانت فمیلی شما ثبت شد!</b>\n` +
                        `──────────────\n\n` +
                        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(order.orderId)}</code>\n` +
                        `📦 <b>پلن:</b> <b>${escapeHtml(order.planName)}</b>\n` +
                        `📧 <b>ایمیل ثبت‌شده:</b> <code>${escapeHtml(order.customerEmail)}</code>\n` +
                        `💰 <b>مبلغ (بعد از پرو شدن اکانت):</b> <b>${formatToman(order.priceToman)} تومان</b>\n\n` +
                        `⏳ <b>فعلاً نیازی به واریز وجه نیست!</b>\n` +
                        `به محض فعال‌سازی، راهنما همینجا برای شما ارسال می‌شود و بعد از اینکه اکانتتان پرو شد، یک عکس می‌فرستید و پس از تایید، مبلغ را واریز می‌کنید.`;

                    return ctx.reply(confirmMsg, {
                        parse_mode: 'HTML',
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([[Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]])
                    });
                } catch (err) {
                    console.error('WAITING_FAMILY_EMAIL error:', err);
                    userStates.delete(ctx.from.id);
                    return ctx.reply('خطا در ثبت سفارش اکانت فمیلی. لطفاً دوباره تلاش کنید.');
                }
            }

            // ۱۱.۰.ج) کاربر عکس پرو شدن اکانت فمیلی را ارسال کرده
            if (state?.action === 'WAITING_FAMILY_PRO_PHOTO') {
                if (!ctx.message?.photo || ctx.message.photo.length === 0) {
                    return ctx.reply(
                        '📸 لطفاً یک <b>عکس (اسکرین‌شات)</b> بفرستید:\n' +
                        'وارد <b>gemini.google.com</b> شوید ← روی <b>نشان دایره‌ای اکانتتان</b> بزنید ← طوری عکس بگیرید که ایمیل و وضعیت <b>PRO</b> دیده شود.',
                        {
                            parse_mode: 'HTML',
                            ...Markup.inlineKeyboard([[Markup.button.callback('❌ انصراف', 'cancel_invoice')]])
                        }
                    );
                }
                try {
                    const { orderId } = state;
                    const photoFileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
                    const captionNote = (ctx.message.caption || '').trim();
                    const db = getDb();

                    await db.run(
                        `UPDATE family_orders
                         SET status = 'PRO_PROOF_PENDING_REVIEW', pro_proof_file_id = ?, pro_proof_note = ?, pro_proof_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ?`,
                        [photoFileId, captionNote, orderId]
                    );
                    saveDatabase();
                    userStates.delete(ctx.from.id);

                    const updated = await getFamilyOrderByOrderId(orderId);
                    if (updated) {
                        await notifyAdminProProof(updated, photoFileId, captionNote);
                    }

                    return ctx.reply(
                        `✅ <b>عکس پرو شدن اکانت شما دریافت شد!</b>\n` +
                        `──────────────\n\n` +
                        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(orderId)}</code>\n\n` +
                        `⏳ تصویر شما برای مدیریت ارسال شد. پس از بررسی و تایید اینکه اکانتتان پرو شده، پیام و مشخصات پرداخت (<b>${updated ? formatToman(updated.priceToman) : ''} تومان</b>) همینجا برایتان ارسال می‌شود.`,
                        {
                            parse_mode: 'HTML',
                            ...getMainKeyboard(),
                            ...Markup.inlineKeyboard([[Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]])
                        }
                    );
                } catch (err) {
                    console.error('WAITING_FAMILY_PRO_PHOTO error:', err);
                    return ctx.reply('خطا در ثبت عکس پرو شدن اکانت.');
                }
            }

            // ۱۱.۰.د) کاربر رسید یا کد پیگیری پرداخت سفارش فمیلی را ارسال کرده
            if (state?.action === 'WAITING_FAMILY_PAYMENT_PROOF') {
                try {
                    const { orderId } = state;
                    let photoFileId = null;
                    let trackingCode = '';

                    if (ctx.message?.photo && ctx.message.photo.length > 0) {
                        photoFileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
                        trackingCode = (ctx.message.caption || 'دارای تصویر رسید پرداخت').trim();
                    } else if (rawText) {
                        trackingCode = rawText;
                    }

                    const method = state.method || ((rawText && /^(0x)?[a-fA-F0-9]{32,80}$/.test(rawText)) ? 'crypto' : 'card');
                    const db = getDb();

                    await db.run(
                        `UPDATE family_orders
                         SET status = 'PAYMENT_PENDING_REVIEW', payment_method = ?, payment_proof_file_id = ?, payment_tracking_code = ?, payment_submitted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                         WHERE order_id = ?`,
                        [method, photoFileId, trackingCode, orderId]
                    );
                    saveDatabase();
                    userStates.delete(ctx.from.id);

                    const updated = await getFamilyOrderByOrderId(orderId);
                    if (updated) {
                        await notifyAdminFamilyPaymentProof(updated, {
                            photoFileId,
                            trackingCode,
                            method,
                            amountUsd: state.amountUsd || updated.paymentAmountUsd
                        });
                    }

                    return ctx.reply(
                        `✅ <b>رسید پرداخت سفارش اکانت فمیلی دریافت شد!</b>\n` +
                        `──────────────\n\n` +
                        `🔖 <b>شماره سفارش:</b> <code>${escapeHtml(orderId)}</code>\n` +
                        `💰 <b>مبلغ:</b> <b>${updated ? formatToman(updated.priceToman) : ''} تومان</b>\n\n` +
                        `⏳ رسید شما در صف بررسی مدیریت قرار گرفت. پس از تایید واریز، تکمیل سفارش همینجا اطلاع‌رسانی خواهد شد.`,
                        {
                            parse_mode: 'HTML',
                            ...getMainKeyboard(),
                            ...Markup.inlineKeyboard([[Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]])
                        }
                    );
                } catch (err) {
                    console.error('WAITING_FAMILY_PAYMENT_PROOF error:', err);
                    return ctx.reply('خطا در ثبت رسید پرداخت.');
                }
            }

            // اگر کاربر در هیچ وضعیتی نیست ولی یک هش تراکنش کریپتو (کد طولانی هگز مثل 0x...) فرستاده:
            if (!state || (state.action !== 'WAITING_CARD_RECEIPT' && state.action !== 'WAITING_CRYPTO_TXID')) {
                if (rawText) {
                    const isTxidLike = /^(0x)?[a-fA-F0-9]{32,80}$/.test(rawText);
                    if (isTxidLike) {
                        try {
                            const db = getDb();
                            const user = await getOrCreateTelegramUser(ctx);
                            const invoiceId = 'USDT_TG_' + Date.now().toString().slice(-8);

                            await db.run(
                                `INSERT INTO transactions (user_id, invoice_id, amount_usd, gateway, status, tracking_code, txid, telegram_chat_id)
                                 VALUES (?, ?, 0, 'crypto', 'PENDING_APPROVAL', ?, ?, ?)`,
                                [user.id, invoiceId, rawText, rawText, ctx.chat.id]
                            );
                            saveDatabase();

                            await ctx.reply(
                                `✅ <b>کد رهگیری تراکنش تتر (TXID) شما با موفقیت دریافت شد!</b>\n` +
                                `──────────────\n\n` +
                                `🔢 هش تراکنش:\n<code>${rawText}</code>\n\n` +
                                `🔖 شناسه پیگیری: <code>${invoiceId}</code>\n\n` +
                                `⏳ تراکنش جهت بررسی و شارژ حساب در صف تایید مدیریت قرار گرفت.`,
                                {
                                    parse_mode: 'HTML',
                                    ...getMainKeyboard(),
                                    ...Markup.inlineKeyboard([
                                        [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                                    ])
                                }
                            );

                            if (adminId) {
                                const userName = ctx.from.first_name || 'کاربر';
                                const userHandle = ctx.from.username ? `@${ctx.from.username}` : 'ندارد';
                                const adminMsg = `🔔 <b>واریز مستقیم تتر (TXID) - نیازمند تایید</b>\n` +
                                    `──────────────\n\n` +
                                    `👤 <b>کاربر:</b> ${userName} (${userHandle})\n` +
                                    `🆔 <b>شناسه تلگرام:</b> <code>${ctx.from.id}</code>\n` +
                                    `🔢 <b>هش تراکنش (TXID):</b>\n<code>${rawText}</code>\n\n` +
                                    `🔖 <b>شناسه فاکتور:</b> <code>${invoiceId}</code>\n` +
                                    `──────────────\n` +
                                    `👇 <i>جهت شارژ حساب، مبلغ تایید شده را انتخاب فرمایید:</i>`;

                                await ctx.telegram.sendMessage(adminId, adminMsg, {
                                    parse_mode: 'HTML',
                                    ...Markup.inlineKeyboard([
                                        [
                                            Markup.button.callback('✅ تایید ۴ دلار (ویندسکرایب)', `admin_approve_${invoiceId}_usd_4`),
                                            Markup.button.callback('✅ تایید ۱۲ دلار (جمنای)', `admin_approve_${invoiceId}_usd_12`)
                                        ],
                                        [
                                            Markup.button.callback('✅ تایید ۲۰ دلار', `admin_approve_${invoiceId}_usd_20`),
                                            Markup.button.callback('✅ تایید ۵۰ دلار', `admin_approve_${invoiceId}_usd_50`)
                                        ],
                                        [
                                            Markup.button.callback('❌ رد درخواست', `admin_reject_${invoiceId}`)
                                        ]
                                    ])
                                });
                            }
                            return;
                        } catch (err) {
                            console.error('Direct TXID error:', err);
                        }
                    }
                }
                return next();
            }

            // ۱۱.الف) پردازش کد رهگیری هش تتر (WAITING_CRYPTO_TXID)
            if (state.action === 'WAITING_CRYPTO_TXID') {
                try {
                    const db = getDb();
                    const { invoiceId, amountUsd } = state;

                    let trackingCode = '';
                    let photoFileId = null;

                    if (ctx.message.photo && ctx.message.photo.length > 0) {
                        photoFileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
                        trackingCode = ctx.message.caption || 'دارای تصویر رسید تتر';
                    } else if (ctx.message.text) {
                        trackingCode = ctx.message.text.trim();
                    }

                    await db.run(
                        `UPDATE transactions 
                         SET tracking_code = ?, status = 'PENDING_APPROVAL', txid = ?, receipt_image = ?
                         WHERE invoice_id = ?`,
                        [trackingCode, trackingCode, photoFileId, invoiceId]
                    );
                    saveDatabase();
                    userStates.delete(ctx.from.id);

                    // پاسخ فوری و قطعی به کاربر
                    const userConfirmHtml = `✅ <b>کد رهگیری تراکنش تتر شما با موفقیت ثبت شد!</b>\n` +
                        `──────────────\n\n` +
                        `🔖 شناسه فاکتور: <code>${invoiceId}</code>\n` +
                        `🔢 <b>هش تراکنش (TXID):</b>\n<code>${trackingCode}</code>\n\n` +
                        (amountUsd > 0 ? `💵 مبلغ درخواستی: <b>${amountUsd}.00 دلار</b>\n\n` : '') +
                        `⏳ تراکنش در صف بررسی و تایید قرار گرفت. پس از استعلام شبکه، موجودی کیف‌پول شما به‌صورت خودکار افزایش می‌یابد.`;

                    await ctx.reply(userConfirmHtml, {
                        parse_mode: 'HTML',
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });

                    // اطلاع‌رسانی به ادمین همراه با دکمه‌های تایید و شارژ
                    if (adminId) {
                        const userName = ctx.from.first_name || 'کاربر';
                        const userHandle = ctx.from.username ? `@${ctx.from.username}` : 'ندارد';

                        const adminMsg = `🔔 <b>واریز جدید تتر (USDT) - نیازمند بررسی و شارژ</b>\n` +
                            `──────────────\n\n` +
                            `👤 <b>کاربر:</b> ${userName} (${userHandle})\n` +
                            `🆔 <b>شناسه تلگرام:</b> <code>${ctx.from.id}</code>\n` +
                            `🔢 <b>کد پیگیری (TXID):</b>\n<code>${trackingCode}</code>\n\n` +
                            `🔖 <b>شناسه فاکتور:</b> <code>${invoiceId}</code>\n` +
                            (amountUsd > 0 ? `💵 <b>مبلغ انتخابی کاربر:</b> <b>${amountUsd}.00 دلار</b>\n` : '') +
                            `──────────────\n` +
                            `👇 <i>جهت شارژ حساب کاربر روی مبلغ مورد نظر بزنید:</i>`;

                        let adminKeyboard;
                        if (amountUsd > 0) {
                            adminKeyboard = Markup.inlineKeyboard([
                                [
                                    Markup.button.callback(`✅ تأیید و شارژ (${amountUsd} دلار)`, `admin_approve_${invoiceId}`),
                                    Markup.button.callback('❌ رد درخواست', `admin_reject_${invoiceId}`)
                                ]
                            ]);
                        } else {
                            adminKeyboard = Markup.inlineKeyboard([
                                [
                                    Markup.button.callback('✅ تایید ۴ دلار (ویندسکرایب)', `admin_approve_${invoiceId}_usd_4`),
                                    Markup.button.callback('✅ تایید ۱۲ دلار (جمنای)', `admin_approve_${invoiceId}_usd_12`)
                                ],
                                [
                                    Markup.button.callback('✅ تایید ۲۰ دلار', `admin_approve_${invoiceId}_usd_20`),
                                    Markup.button.callback('✅ تایید ۵۰ دلار', `admin_approve_${invoiceId}_usd_50`)
                                ],
                                [
                                    Markup.button.callback('❌ رد درخواست', `admin_reject_${invoiceId}`)
                                ]
                            ]);
                        }

                        if (photoFileId) {
                            await ctx.telegram.sendPhoto(adminId, photoFileId, {
                                caption: adminMsg,
                                parse_mode: 'HTML',
                                ...adminKeyboard
                            });
                        } else {
                            await ctx.telegram.sendMessage(adminId, adminMsg, {
                                parse_mode: 'HTML',
                                ...adminKeyboard
                            });
                        }
                    }
                } catch (err) {
                    console.error('Handle crypto txid error:', err);
                    ctx.reply('خطا در ثبت کد رهگیری تتر.');
                }
                return;
            }

            // ۱۱.ب) پردازش رسید کارت به کارت (WAITING_CARD_RECEIPT)
            try {
                const db = getDb();
                const { invoiceId, amountUsd, amountToman } = state;

                let trackingCode = '';
                let photoFileId = null;

                if (ctx.message.photo && ctx.message.photo.length > 0) {
                    photoFileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
                    trackingCode = ctx.message.caption || 'دارای تصویر فیش';
                } else if (ctx.message.text) {
                    trackingCode = ctx.message.text.trim();
                }

                await db.run(
                    `UPDATE transactions 
                     SET tracking_code = ?, status = 'PENDING_APPROVAL', txid = ?, receipt_image = ?
                     WHERE invoice_id = ?`,
                    [trackingCode, trackingCode, photoFileId, invoiceId]
                );
                saveDatabase();

                userStates.delete(ctx.from.id);

                const userConfirmHtml = `✅ <b>رسید پرداخت شما با موفقیت دریافت شد!</b>\n` +
                    `──────────────\n\n` +
                    `🔖 شناسه فاکتور: <code>${invoiceId}</code>\n` +
                    `💵 مبلغ: <b>${amountUsd}.00 دلار</b> (${amountToman.toLocaleString()} تومان)\n\n` +
                    `⏳ فیش واریزی در صف بررسی بخش مدیریت قرار گرفت. پس از استعلام بانکی، حساب شما به‌صورت خودکار شارژ خواهد شد.`;

                await ctx.reply(userConfirmHtml, {
                    parse_mode: 'HTML',
                    ...getMainKeyboard(),
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                    ])
                });

                if (adminId) {
                    const userName = ctx.from.first_name || 'کاربر';
                    const userHandle = ctx.from.username ? `@${ctx.from.username}` : 'ندارد';

                    const adminMsg = `🔔 <b>فیش واریز جدید کارت به کارت (نیازمند تایید)</b>\n` +
                        `──────────────\n\n` +
                        `👤 <b>کاربر:</b> ${userName} (${userHandle})\n` +
                        `🆔 <b>شناسه تلگرام:</b> <code>${ctx.from.id}</code>\n` +
                        `💵 <b>مبلغ فاکتور:</b> <b>${amountToman.toLocaleString()} تومان</b> (${amountUsd}.00 دلار)\n` +
                        `🔢 <b>کد پیگیری / توضیحات:</b>\n<code>${trackingCode}</code>\n\n` +
                        `🔖 <b>شناسه فاکتور:</b> <code>${invoiceId}</code>\n` +
                        `──────────────\n` +
                        `👇 <i>جهت تعیین وضعیت، روی یکی از دکمه‌های زیر بزنید:</i>`;

                    const adminKeyboard = Markup.inlineKeyboard([
                        [
                            Markup.button.callback(`✅ تأیید و شارژ (${amountUsd} دلار)`, `admin_approve_${invoiceId}`),
                            Markup.button.callback('❌ رد درخواست', `admin_reject_${invoiceId}`)
                        ]
                    ]);

                    if (photoFileId) {
                        await ctx.telegram.sendPhoto(adminId, photoFileId, {
                            caption: adminMsg,
                            parse_mode: 'HTML',
                            ...adminKeyboard
                        });
                    } else {
                        await ctx.telegram.sendMessage(adminId, adminMsg, {
                            parse_mode: 'HTML',
                            ...adminKeyboard
                        });
                    }
                }
            } catch (err) {
                console.error('Handle receipt error:', err);
                ctx.reply('خطا در ثبت رسید.');
            }
        });

        // ۱۲. تأیید فیش یا هش کریپتو توسط ادمین در تلگرام (`admin_approve_...`)
        bot.action(/^admin_approve_(.+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) {
                    return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                }

                let param = ctx.match[1];
                let customUsd = null;
                if (param.includes('_usd_')) {
                    const parts = param.split('_usd_');
                    param = parts[0];
                    customUsd = parseFloat(parts[1]);
                }

                const invoiceId = param;
                const db = getDb();

                const txRes = await db.exec(
                    'SELECT user_id, amount_usd, status, telegram_chat_id FROM transactions WHERE invoice_id = ?',
                    [invoiceId]
                );

                if (txRes.length === 0 || txRes[0].values.length === 0) {
                    return ctx.answerCbQuery('فاکتور یافت نشد.', { show_alert: true });
                }

                const [userId, amountUsd, status, tgChatId] = txRes[0].values[0];

                if (status === 'SUCCESS') {
                    return ctx.answerCbQuery('این فاکتور قبلاً تایید و شارژ شده است.', { show_alert: true });
                }

                const usd = customUsd !== null ? customUsd : parseFloat(amountUsd || 0);

                await db.run("UPDATE transactions SET status = 'SUCCESS', amount_usd = ? WHERE invoice_id = ?", [usd, invoiceId]);
                await db.run('UPDATE users SET balance = balance + ? WHERE id = ?', [usd, userId]);
                saveDatabase();

                await ctx.answerCbQuery('✅ حساب کاربر با موفقیت شارژ شد.');

                const adminApprovedNote = `\n\n✅ <b>این فاکتور توسط شما تأیید شد و مبلغ ${usd.toFixed(2)} دلار به حساب کاربر افزوده گردید.</b>`;
                try {
                    await ctx.editMessageCaption(
                        `${ctx.callbackQuery.message.caption || ''}${adminApprovedNote}`,
                        { parse_mode: 'HTML' }
                    );
                } catch (e) {
                    try {
                        await ctx.editMessageText(
                            `${ctx.callbackQuery.message.text || ''}${adminApprovedNote}`,
                            { parse_mode: 'HTML' }
                        );
                    } catch (e2) {}
                }

                if (tgChatId) {
                    const userBalanceRes = await db.exec('SELECT balance FROM users WHERE id = ?', [userId]);
                    const newBal = parseFloat(userBalanceRes[0].values[0][0]);

                    const userNotice = `🎉 <b>واریز شما با موفقیت تأیید شد!</b>\n` +
                        `──────────────\n\n` +
                        `✅ مبلغ <b>${usd.toFixed(2)} دلار</b> به کیف‌پول شما اضافه شد.\n` +
                        `💰 <b>موجودی جدید شما:</b> <b>${newBal.toFixed(2)} دلار</b>\n\n` +
                        `👇 <i>اکنون می‌توانید سرویس مورد نظرتان (ویندسکرایب یا جمنای پرو) را آنی خریداری فرمایید:</i>`;

                    await bot.telegram.sendMessage(tgChatId, userNotice, {
                        parse_mode: 'HTML',
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [
                                Markup.button.callback('🛡 ویندسکرایب', 'action_buy_menu'),
                                Markup.button.callback('💎 جمنای پرو ۱۸ ماهه', 'action_buy_gemini')
                            ],
                            [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }
            } catch (err) {
                console.error('admin_approve error:', err);
                ctx.answerCbQuery('خطا در تایید: ' + err.message);
            }
        });

        // ۱۳. رد فیش توسط ادمین در تلگرام (`admin_reject_...`)
        bot.action(/^admin_reject_(.+)$/, async (ctx) => {
            try {
                if (ctx.from.id !== adminId) {
                    return ctx.answerCbQuery('⛔️ شما دسترسی مدیریت ندارید.', { show_alert: true });
                }

                const invoiceId = ctx.match[1];
                const db = getDb();

                const txRes = await db.exec(
                    'SELECT user_id, status, telegram_chat_id FROM transactions WHERE invoice_id = ?',
                    [invoiceId]
                );

                if (txRes.length === 0 || txRes[0].values.length === 0) {
                    return ctx.answerCbQuery('فاکتور یافت نشد.', { show_alert: true });
                }

                const [userId, status, tgChatId] = txRes[0].values[0];

                if (status === 'SUCCESS') {
                    return ctx.answerCbQuery('فاکتور قبلاً تایید شده است.', { show_alert: true });
                }

                await db.run("UPDATE transactions SET status = 'REJECTED' WHERE invoice_id = ?", [invoiceId]);
                saveDatabase();

                await ctx.answerCbQuery('❌ فیش رد شد.');

                const adminRejectNote = `\n\n❌ <b>این فیش توسط شما رد شد.</b>`;
                try {
                    await ctx.editMessageCaption(
                        `${ctx.callbackQuery.message.caption || ''}${adminRejectNote}`,
                        { parse_mode: 'HTML' }
                    );
                } catch (e) {
                    try {
                        await ctx.editMessageText(
                            `${ctx.callbackQuery.message.text || ''}${adminRejectNote}`,
                            { parse_mode: 'HTML' }
                        );
                    } catch (e2) {}
                }

                if (tgChatId) {
                    const rejectNotice = `⚠️ <b>عدم تایید واریز</b>\n` +
                        `──────────────\n\n` +
                        `متاسفانه فیش ارسالی شما برای فاکتور <code>${invoiceId}</code> از سوی بخش مالی تأیید نشد.\n\n` +
                        `▫️ در صورت کسر وجه از حساب، با پشتیبانی در ارتباط باشید.`;

                    await bot.telegram.sendMessage(tgChatId, rejectNotice, {
                        parse_mode: 'HTML',
                        ...getMainKeyboard(),
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('🏠 بازگشت به منوی اصلی', 'back_to_main')]
                        ])
                    });
                }
            } catch (err) {
                console.error('admin_reject error:', err);
            }
        });

        // ۱۴. سوابق خریدها
        bot.hears(/(سوابق|سفارش)/i, handleOrders);
        bot.command('orders', handleOrders);

        // ۱۵. پشتیبانی
        bot.hears(/پشتیبانی/i, handleSupport);
        bot.command('support', handleSupport);

        // ۱۶. به‌روزرسانی موجودی
        bot.action('refresh_balance', async (ctx) => {
            try {
                await ctx.answerCbQuery('موجودی به‌روز شد');
                const user = await getOrCreateTelegramUser(ctx);
                await ctx.reply(`💰 <b>موجودی به‌روزرسانی‌شده شما:</b> <b>${user.balance.toFixed(2)} دلار</b>`, {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🔙 بازگشت به منوی اصلی', 'back_to_main')]
                    ])
                });
            } catch (e) {}
        });

        // تشخیص محیط اجرا (روی Render از وبهوک استفاده می‌کنیم تا سرور با پیام کاربر بیدار شود)
        const isRender = process.env.RENDER === 'true' || !!process.env.RENDER_EXTERNAL_URL || process.env.NODE_ENV === 'production';
        const rawDomain = process.env.RENDER_EXTERNAL_URL || process.env.BASE_URL || 'https://simjet.onrender.com';
        const webhookUrl = `${rawDomain.replace(/\/$/, '')}/api/telegram-webhook`;

        bot.telegram.getMe().then((me) => {
            console.log(`🤖 Telegram Bot (@${me.username}) connected and online!`);
        }).catch((err) => {
            console.error('❌ Telegram Bot getMe error:', err.message);
        });

        if (isRender) {
            console.log(`📡 Configuring Telegram Webhook on Render: ${webhookUrl}`);
            bot.telegram.setWebhook(webhookUrl, {
                drop_pending_updates: false
            }).then(() => {
                console.log(`✅ Telegram Webhook successfully registered: ${webhookUrl}`);
            }).catch((err) => {
                console.error('❌ Failed to set Telegram webhook:', err.message);
            });
        } else {
            console.log('🔄 Telegram Bot starting in polling mode (Local Dev)...');
            bot.launch({
                dropPendingUpdates: false
            }).catch((e) => {
                console.error('❌ Telegram Bot polling error:', e.message);
            });
        }

        process.once('SIGINT', () => bot && bot.stop('SIGINT'));
        process.once('SIGTERM', () => bot && bot.stop('SIGTERM'));

        return bot;
    } catch (err) {
        console.error('Telegram bot init error:', err.message);
        return null;
    }
}

module.exports = { initTelegramBot, getBot: () => bot };
