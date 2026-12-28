import React from 'react';

const SUPPORT_USERNAME = 'Havaeiop';
const SUPPORT_URL = `https://t.me/${SUPPORT_USERNAME}`;

export default function Sidebar({ activeTab, onSwitchTab, familyTotalStock = null, user = null }) {
  return (
    <aside className="lg:col-span-3 space-y-4">
      {/* Navigation Card */}
      <nav className="glass-panel rounded-2xl p-2.5 border border-white/10 shadow-xl space-y-1">
        {/* Gemini Family (ONLY Active Product) */}
        <button
          onClick={() => onSwitchTab('family')}
          className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl font-medium text-xs sm:text-sm transition-all duration-200 cursor-pointer ${
            activeTab === 'family'
              ? 'bg-gradient-to-r from-amber-500/20 via-orange-500/15 to-transparent text-amber-300 font-bold border-r-3 border-amber-400 shadow-md shadow-amber-950/30'
              : 'text-slate-300 hover:text-white hover:bg-white/5'
          }`}
        >
          <div className="flex items-center gap-3">
            <i className={`fa-solid fa-wand-magic-sparkles text-base ${activeTab === 'family' ? 'text-amber-400' : 'text-amber-400/80'}`}></i>
            <span>جمنای فمیلی</span>
          </div>
          <span className="text-[10px] bg-gradient-to-r from-emerald-500/20 to-teal-500/20 border border-emerald-400/40 text-emerald-300 font-black px-2 py-0.5 rounded-full font-mono">
            {familyTotalStock !== null ? `${familyTotalStock} موجود` : '۳/۶/۱۲ ماهه'}
          </span>
        </button>

        {/* Other Products (Visible, open "فعلاً موجود نیست" view) */}
        <button
          onClick={() => onSwitchTab('buy')}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-xs transition-all duration-200 cursor-pointer ${
            activeTab === 'buy'
              ? 'bg-white/10 text-slate-200 font-bold border-r-2 border-slate-400'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
          }`}
        >
          <div className="flex items-center gap-3">
            <i className="fa-solid fa-sim-card text-sm text-slate-500"></i>
            <span>شماره مجازی</span>
          </div>
          <span className="text-[9px] bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold px-2 py-0.5 rounded-full">
            ناموجود
          </span>
        </button>

        <button
          onClick={() => onSwitchTab('windscribe')}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-xs transition-all duration-200 cursor-pointer ${
            activeTab === 'windscribe'
              ? 'bg-white/10 text-slate-200 font-bold border-r-2 border-slate-400'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
          }`}
        >
          <div className="flex items-center gap-3">
            <i className="fa-solid fa-shield-halved text-sm text-slate-500"></i>
            <span>ویندسکرایب Pro</span>
          </div>
          <span className="text-[9px] bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold px-2 py-0.5 rounded-full">
            ناموجود
          </span>
        </button>

        <button
          onClick={() => onSwitchTab('gemini')}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-xs transition-all duration-200 cursor-pointer ${
            activeTab === 'gemini'
              ? 'bg-white/10 text-slate-200 font-bold border-r-2 border-slate-400'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
          }`}
        >
          <div className="flex items-center gap-3">
            <i className="fa-solid fa-sparkles text-sm text-slate-500"></i>
            <span>جمنای پرو ۱۸ ماهه</span>
          </div>
          <span className="text-[9px] bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold px-2 py-0.5 rounded-full">
            ناموجود
          </span>
        </button>

        {/* Transactions History */}
        <button
          onClick={() => onSwitchTab('history')}
          className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl font-medium text-xs sm:text-sm transition-all duration-200 cursor-pointer ${
            activeTab === 'history'
              ? 'bg-gradient-to-r from-cyan-500/20 via-blue-500/15 to-transparent text-cyan-300 font-bold border-r-3 border-cyan-400 shadow-md shadow-cyan-950/30'
              : 'text-slate-300 hover:text-white hover:bg-white/5'
          }`}
        >
          <div className="flex items-center gap-3">
            <i className={`fa-solid fa-receipt text-base ${activeTab === 'history' ? 'text-cyan-400' : 'text-slate-400'}`}></i>
            <span>تاریخچه تراکنش‌ها</span>
          </div>
          <i className="fa-solid fa-chevron-left text-[10px] text-slate-500"></i>
        </button>

        {/* Admin Panel */}
        {user?.isAdmin && (
          <div className="pt-3 mt-2 border-t border-white/10 space-y-1">
            <div className="text-[10px] font-bold text-amber-400/80 px-3 py-1 uppercase tracking-wider flex items-center gap-1.5">
              <i className="fa-solid fa-crown text-[10px] text-amber-400"></i>
              <span>پنل مدیریت ارشد</span>
            </div>

            <button
              onClick={() => onSwitchTab('family_admin')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-medium text-xs transition cursor-pointer ${
                activeTab === 'family_admin'
                  ? 'bg-amber-500/25 text-amber-200 font-bold border-r-2 border-amber-400'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-sliders text-amber-400 text-xs"></i>
                <span>مدیریت جمنای فمیلی</span>
              </div>
              <span className="bg-amber-400/20 text-amber-300 text-[9px] px-1.5 py-0.5 rounded font-bold">
                {familyTotalStock !== null ? `${familyTotalStock} عدد` : 'ادمین'}
              </span>
            </button>

            <button
              onClick={() => onSwitchTab('card_admin')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-medium text-xs transition cursor-pointer ${
                activeTab === 'card_admin'
                  ? 'bg-indigo-500/20 text-indigo-300 font-bold border-r-2 border-indigo-400'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-credit-card text-indigo-400 text-xs"></i>
                <span>کارت به کارت و فیش‌ها</span>
              </div>
              <span className="bg-emerald-500/20 text-emerald-300 text-[9px] px-1.5 py-0.5 rounded font-bold">
                فعال
              </span>
            </button>
          </div>
        )}
      </nav>

      {/* Telegram Bot & Direct Support Card */}
      <div className="relative overflow-hidden rounded-2xl p-4 bg-gradient-to-br from-[#0c2340] via-[#0e325a] to-[#07182c] border border-sky-400/30 shadow-xl space-y-3 group">
        <div className="absolute -top-12 -left-12 w-28 h-28 bg-sky-500/20 rounded-full blur-2xl pointer-events-none"></div>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-sky-400 to-blue-600 flex items-center justify-center text-white text-xl shadow-lg shadow-sky-500/30 group-hover:scale-105 transition-transform">
            <i className="fa-brands fa-telegram"></i>
          </div>
          <div>
            <div className="font-black text-sm text-white">ربات تلگرام سیم‌جت</div>
            <div className="text-[10px] text-sky-300 font-mono">@onstagh_bot</div>
          </div>
        </div>
        <p className="text-[11px] text-slate-300 leading-relaxed">
          سفارش جمنای فمیلی ۳، ۶ و ۱۲ ماهه (پرداخت کارت به کارت یا تتر فقط پس از تایید پرو شدن — مهلت ۲ ساعته).
        </p>
        <a
          href="https://t.me/onstagh_bot"
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-sky-400 to-blue-500 hover:from-sky-300 hover:to-blue-400 text-slate-950 font-black text-xs py-2.5 px-3 rounded-xl transition shadow-lg shadow-sky-500/20"
        >
          <i className="fa-brands fa-telegram text-base"></i>
          <span>ورود به ربات تلگرام</span>
          <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
        </a>
        <a
          href={SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-center gap-2 bg-white/10 hover:bg-white/15 border border-white/15 text-cyan-200 font-bold text-xs py-2 px-3 rounded-xl transition"
        >
          <i className="fa-solid fa-headset text-cyan-400"></i>
          <span>پشتیبانی مستقیم (@{SUPPORT_USERNAME})</span>
        </a>
      </div>

      {/* System Assurance / Security Badge */}
      <div className="glass-card rounded-2xl p-3.5 border border-white/5 text-slate-400 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-[11px]">
            <i className="fa-solid fa-circle-check text-[10px]"></i>
            <span>اول فعال‌سازی، بعد پرداخت</span>
          </div>
          <span className="text-[9px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded font-mono">2h Deadline</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          پرداخت کارت به کارت فعال است. مهلت واریز ۲ ساعت پس از تایید پرو شدن اکانت (با اخطار خودکار قبل از پایان مهلت).
        </p>
      </div>
    </aside>
  );
}
