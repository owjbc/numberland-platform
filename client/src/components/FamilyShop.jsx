import React, { useState, useEffect } from 'react';

const STATUS_BADGES = {
  WAITING_ACTIVATION: {
    label: 'نیاز به فعال‌سازی',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    icon: 'fa-hourglass-start'
  },
  WAITING_PRO_PROOF: {
    label: 'منتظر عکس پرو شدن',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    icon: 'fa-camera'
  },
  PRO_PROOF_PENDING_REVIEW: {
    label: 'بررسی عکس پرو',
    cls: 'bg-violet-500/20 text-violet-300 border-violet-400/40',
    icon: 'fa-magnifying-glass'
  },
  WAITING_PAYMENT: {
    label: 'پرو تایید شد — منتظر واریز',
    cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    icon: 'fa-wallet'
  },
  PAYMENT_PENDING_REVIEW: {
    label: 'بررسی رسید واریز',
    cls: 'bg-orange-500/20 text-orange-300 border-orange-400/40',
    icon: 'fa-receipt'
  },
  COMPLETED: {
    label: 'تکمیل و تسویه‌شده',
    cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    icon: 'fa-circle-check'
  },
  CANCELLED: {
    label: 'لغو شده',
    cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    icon: 'fa-ban'
  }
};

function formatDeadlineFa(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const clock = new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d);
  const diffMs = d.getTime() - Date.now();
  if (diffMs <= 0) return `منقضی شده (${clock})`;
  const mins = Math.ceil(diffMs / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const rem = h > 0 ? `${h} ساعت${m > 0 ? ` و ${m} دقیقه` : ''}` : `${m} دقیقه`;
  return `تا ساعت ${clock} (${rem} مانده)`;
}

function getPlanTierMeta(plan) {
  const name = String(plan?.name || '');
  const price = Number(plan?.priceToman) || 0;
  if (/(۱۲|12)\s*ماه|سالانه|۱\s*سال|1\s*year/i.test(name)) {
    return { badge: 'به‌صرفه‌ترین', badgeCls: 'bg-amber-400/20 text-amber-300 border-amber-400/40', icon: 'fa-crown', monthly: Math.round(price / 12000) };
  }
  if (/(۶|6)\s*ماه/i.test(name)) {
    return { badge: 'محبوب‌ترین', badgeCls: 'bg-cyan-400/20 text-cyan-300 border-cyan-400/40', icon: 'fa-star', monthly: Math.round(price / 6000) };
  }
  if (/(۳|3)\s*ماه/i.test(name)) {
    return { badge: 'شروع سریع', badgeCls: 'bg-emerald-400/20 text-emerald-300 border-emerald-400/40', icon: 'fa-bolt', monthly: Math.round(price / 3000) };
  }
  return { badge: '', badgeCls: '', icon: 'fa-gem', monthly: 0 };
}

function formatMillionLabel(toman) {
  const n = Number(toman) || 0;
  if (n >= 1000000 && n % 100000 === 0) {
    const m = n / 1000000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)} میلیون تومان`;
  }
  return `${n.toLocaleString('fa-IR')} تومان`;
}

export default function FamilyShop({
  user,
  onShowToast,
  onStockChange,
  initialSubTab = 'shop'
}) {
  const [subTab, setSubTab] = useState(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Public storefront state
  const [plans, setPlans] = useState([]);
  const [totalStock, setTotalStock] = useState(0);
  const [rate, setRate] = useState(191208);
  const [botUsername, setBotUsername] = useState('onstagh_bot');
  const [loadingPlans, setLoadingPlans] = useState(true);

  // User web-order modal state
  const [selectedPlanForOrder, setSelectedPlanForOrder] = useState(null);
  const [customerEmail, setCustomerEmail] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [createdOrderInfo, setCreatedOrderInfo] = useState(null);

  // My orders state
  const [myOrders, setMyOrders] = useState([]);
  const [loadingMyOrders, setLoadingMyOrders] = useState(false);

  // Admin state
  const [adminPlans, setAdminPlans] = useState([]);
  const [planDrafts, setPlanDrafts] = useState({});
  const [adminStats, setAdminStats] = useState(null);
  const [adminOrders, setAdminOrders] = useState([]);
  const [defaultInstructions, setDefaultInstructions] = useState('');
  const [savingDefaultInstr, setSavingDefaultInstr] = useState(false);
  const [savingPlanId, setSavingPlanId] = useState(null);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [orderFilter, setOrderFilter] = useState('ALL');

  // Inline Card-to-Card settings state (synced with Telegram bot)
  const [cardDraft, setCardDraft] = useState({ cardNumber: '', cardHolder: '', bankName: '', enabled: true });
  const [savingCard, setSavingCard] = useState(false);

  // New plan form
  const [showNewPlanForm, setShowNewPlanForm] = useState(false);
  const [newPlan, setNewPlan] = useState({
    name: '',
    description: 'فعال‌سازی روی ایمیل شخصی شما با راهنمای کامل در تلگرام — پرداخت فقط پس از پرو شدن اکانت',
    priceToman: '2000000',
    stockCount: '3',
    instructions: ''
  });
  const [creatingPlan, setCreatingPlan] = useState(false);

  // Admin modals
  const [activateModal, setActivateModal] = useState(null); // { order, customInstructions }
  const [reasonModal, setReasonModal] = useState(null); // { type: 'reject-pro'|'reject-payment'|'cancel', order, reason }
  const [actionLoading, setActionLoading] = useState(null);

  // Authenticated photo preview modal (via server proxy so bot token is never exposed)
  const [photoPreview, setPhotoPreview] = useState(null); // { url, title }
  const [loadingPhoto, setLoadingPhoto] = useState(false);

  const token = localStorage.getItem('token');
  const authHeaders = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };

  const fetchPlans = async () => {
    try {
      setLoadingPlans(true);
      const res = await fetch('/api/family/plans');
      const data = await res.json();
      if (data.success) {
        setPlans(data.plans || []);
        setTotalStock(data.totalStock || 0);
        setRate(data.rate || 191208);
        if (data.botUsername) setBotUsername(data.botUsername);
        if (onStockChange) onStockChange(data.totalStock || 0);
      }
    } catch (e) {
      console.error('fetchFamilyPlans error:', e);
    } finally {
      setLoadingPlans(false);
    }
  };

  const fetchMyOrders = async () => {
    if (!token) return;
    try {
      setLoadingMyOrders(true);
      const res = await fetch('/api/family/my-orders', { headers: authHeaders });
      const data = await res.json();
      if (data.success) {
        setMyOrders(data.orders || []);
        if (data.botUsername) setBotUsername(data.botUsername);
      }
    } catch (e) {
      console.error('fetchMyFamilyOrders error:', e);
    } finally {
      setLoadingMyOrders(false);
    }
  };

  const fetchAdminOverview = async () => {
    if (!user?.isAdmin) return;
    try {
      setLoadingAdmin(true);
      const res = await fetch('/api/family/admin/overview', { headers: authHeaders });
      const data = await res.json();
      if (data.success) {
        setAdminPlans(data.plans || []);
        const drafts = {};
        (data.plans || []).forEach(p => {
          drafts[p.id] = {
            name: p.name,
            description: p.description || '',
            priceToman: String(p.priceToman),
            stockCount: String(p.stockCount),
            instructions: p.instructions || '',
            isActive: !!p.isActive,
            sortOrder: String(p.sortOrder ?? 0)
          };
        });
        setPlanDrafts(drafts);
        setAdminStats(data.stats || null);
        setAdminOrders(data.orders || []);
        setDefaultInstructions(data.defaultInstructions || '');
        if (data.rate) setRate(data.rate);
        if (data.botUsername) setBotUsername(data.botUsername);
        if (data.stats && onStockChange) onStockChange(data.stats.totalStock || 0);
      }

      const cardRes = await fetch('/api/payment/admin/card-settings', { headers: authHeaders });
      const cardData = await cardRes.json();
      if (cardData.success) {
        setCardDraft({
          cardNumber: cardData.cardNumber || '',
          cardHolder: cardData.cardHolder || '',
          bankName: cardData.bankName || '',
          enabled: cardData.enabled !== false
        });
      }
    } catch (e) {
      console.error('fetchAdminFamilyOverview error:', e);
      onShowToast('خطا در دریافت اطلاعات مدیریت فمیلی', 'error');
    } finally {
      setLoadingAdmin(false);
    }
  };

  useEffect(() => {
    fetchPlans();
    fetchMyOrders();
    if (user?.isAdmin) {
      fetchAdminOverview();
    }
  }, [user]);

  const copyText = (text, msg = 'کپی شد!') => {
    navigator.clipboard.writeText(text);
    onShowToast(msg, 'success');
  };

  // Create order from website
  const handleCreateOrder = async (e) => {
    e.preventDefault();
    if (!selectedPlanForOrder) return;
    const trimmed = customerEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      onShowToast('لطفاً یک آدرس ایمیل معتبر وارد فرمایید.', 'error');
      return;
    }

    try {
      setSubmittingOrder(true);
      const res = await fetch('/api/family/orders', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ planId: selectedPlanForOrder.id, email: trimmed })
      });
      const data = await res.json();
      if (data.success) {
        setCreatedOrderInfo({ order: data.order, botDeepLink: data.botDeepLink });
        setSelectedPlanForOrder(null);
        setCustomerEmail('');
        onShowToast('سفارش ثبت شد! اکنون وارد ربات تلگرام شوید.', 'success');
        fetchPlans();
        fetchMyOrders();
        if (user?.isAdmin) fetchAdminOverview();
      } else {
        onShowToast(data.message || 'خطا در ثبت سفارش', 'error');
      }
    } catch (err) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setSubmittingOrder(false);
    }
  };

  // Admin: update draft field
  const updateDraft = (planId, field, value) => {
    setPlanDrafts(prev => ({
      ...prev,
      [planId]: {
        ...(prev[planId] || {}),
        [field]: value
      }
    }));
  };

  // Admin: instant numeric stock delta
  const handleQuickStock = async (planId, delta) => {
    try {
      const res = await fetch(`/api/family/admin/plans/${planId}/stock`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ delta })
      });
      const data = await res.json();
      if (data.success) {
        updateDraft(planId, 'stockCount', String(data.stockCount));
        setAdminPlans(prev => prev.map(p => (p.id === planId ? { ...p, stockCount: data.stockCount } : p)));
        onShowToast(data.message, 'success');
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در تغییر موجودی', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    }
  };

  // Admin: save full plan changes
  const handleSavePlan = async (planId) => {
    const draft = planDrafts[planId];
    if (!draft) return;

    try {
      setSavingPlanId(planId);
      const res = await fetch(`/api/family/admin/plans/${planId}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          name: draft.name,
          description: draft.description,
          priceToman: parseFloat(draft.priceToman),
          stockCount: parseInt(draft.stockCount, 10) || 0,
          instructions: draft.instructions,
          isActive: !!draft.isActive,
          sortOrder: parseInt(draft.sortOrder, 10) || 0
        })
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
        fetchAdminOverview();
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در ذخیره پلن', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setSavingPlanId(null);
    }
  };

  // Admin: create new plan
  const handleCreatePlan = async (e) => {
    e.preventDefault();
    try {
      setCreatingPlan(true);
      const res = await fetch('/api/family/admin/plans', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: newPlan.name,
          description: newPlan.description,
          priceToman: parseFloat(newPlan.priceToman),
          stockCount: parseInt(newPlan.stockCount, 10) || 0,
          instructions: newPlan.instructions,
          isActive: true
        })
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
        setNewPlan({
          name: '',
          description: 'فعال‌سازی روی ایمیل شخصی شما با راهنمای کامل در تلگرام — پرداخت فقط پس از پرو شدن اکانت',
          priceToman: '2000000',
          stockCount: '3',
          instructions: ''
        });
        setShowNewPlanForm(false);
        fetchAdminOverview();
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در ایجاد پلن', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setCreatingPlan(false);
    }
  };

  // Admin: delete plan
  const handleDeletePlan = async (plan) => {
    if (!window.confirm(`آیا از حذف پلن «${plan.name}» اطمینان دارید؟`)) return;
    try {
      const res = await fetch(`/api/family/admin/plans/${plan.id}`, {
        method: 'DELETE',
        headers: authHeaders
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
        fetchAdminOverview();
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در حذف پلن', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    }
  };

  // Admin: save Card-to-Card settings
  const handleSaveCardSettings = async (e) => {
    e.preventDefault();
    try {
      setSavingCard(true);
      const res = await fetch('/api/payment/admin/card-settings', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(cardDraft)
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message || 'تنظیمات کارت به کارت ذخیره شد.', 'success');
      } else {
        onShowToast(data.message || 'خطا در ذخیره تنظیمات کارت', 'error');
      }
    } catch (err) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setSavingCard(false);
    }
  };

  // Admin: save default instructions
  const handleSaveDefaultInstructions = async () => {
    try {
      setSavingDefaultInstr(true);
      const res = await fetch('/api/family/admin/settings', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ defaultInstructions })
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
      } else {
        onShowToast(data.message || 'خطا در ذخیره راهنما', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setSavingDefaultInstr(false);
    }
  };

  // Admin: workflow actions
  const handleActivateConfirm = async () => {
    if (!activateModal) return;
    const { order, customInstructions } = activateModal;
    try {
      setActionLoading(order.orderId);
      const res = await fetch(`/api/family/admin/orders/${order.orderId}/activate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ customInstructions })
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
        setActivateModal(null);
        fetchAdminOverview();
      } else {
        onShowToast(data.message || 'خطا در فعال‌سازی سفارش', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSimpleOrderAction = async (orderId, endpoint, confirmMsg) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    try {
      setActionLoading(orderId);
      const res = await fetch(`/api/family/admin/orders/${orderId}/${endpoint}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'success');
        fetchAdminOverview();
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در انجام عملیات', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReasonSubmit = async () => {
    if (!reasonModal) return;
    const { type, order, reason } = reasonModal;
    try {
      setActionLoading(order.orderId);
      const res = await fetch(`/api/family/admin/orders/${order.orderId}/${type}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ reason })
      });
      const data = await res.json();
      if (data.success) {
        onShowToast(data.message, 'info');
        setReasonModal(null);
        fetchAdminOverview();
        fetchPlans();
      } else {
        onShowToast(data.message || 'خطا در انجام عملیات', 'error');
      }
    } catch (e) {
      onShowToast('خطا در ارتباط با سرور', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  // Load Telegram image securely with Bearer token
  const openTelegramPhoto = async (fileId, title) => {
    if (!fileId) return;
    try {
      setLoadingPhoto(true);
      const res = await fetch(`/api/family/admin/photo/${encodeURIComponent(fileId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        onShowToast('خطا در بارگذاری تصویر از تلگرام', 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setPhotoPreview({ url, title });
    } catch (e) {
      onShowToast('خطا در دریافت تصویر', 'error');
    } finally {
      setLoadingPhoto(false);
    }
  };

  const closePhotoPreview = () => {
    if (photoPreview?.url) {
      URL.revokeObjectURL(photoPreview.url);
    }
    setPhotoPreview(null);
  };

  const filteredOrders = adminOrders.filter(o => {
    if (orderFilter === 'ALL') return true;
    return o.status === orderFilter;
  });

  const renderStatusBadge = (status) => {
    const meta = STATUS_BADGES[status] || {
      label: status,
      cls: 'bg-white/10 text-slate-300 border-white/15',
      icon: 'fa-circle-info'
    };
    return (
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap ${meta.cls}`}>
        <i className={`fa-solid ${meta.icon} text-[10px]`}></i>
        <span>{meta.label}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6 dir-rtl">
      {/* Header & Subtab Switcher */}
      <div className="flex items-center justify-between border-b border-white/10 pb-4 flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 via-orange-500 to-pink-500 flex items-center justify-center text-white shadow-lg shadow-amber-500/25 border border-amber-300/30">
            <i className="fa-solid fa-users text-xl"></i>
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-white flex items-center gap-2 flex-wrap">
              <span>جمنای فمیلی (Gemini Family)</span>
              <span className="text-[11px] bg-gradient-to-r from-emerald-500/25 to-teal-500/25 border border-emerald-400/40 text-emerald-300 font-black px-3 py-0.5 rounded-full">
                اول فعال‌سازی، بعد پرداخت!
              </span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              پلن‌های ۳ ماهه (۲ میلیون)، ۶ ماهه (۴ میلیون) و ۱۲ ماهه (۶.۵ میلیون) با موجودی عددی زنده در سایت و ربات @{botUsername}
            </p>
          </div>
        </div>

        {user?.isAdmin && (
          <div className="flex items-center bg-slate-900/80 border border-white/10 p-1.5 rounded-2xl">
            <button
              onClick={() => setSubTab('shop')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                subTab === 'shop'
                  ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-slate-950 shadow-md shadow-amber-500/25 font-black'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fa-solid fa-store ml-1.5"></i>
              نمای فروشگاه و موجودی
            </button>
            <button
              onClick={() => setSubTab('admin')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                subTab === 'admin'
                  ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-slate-950 shadow-md shadow-amber-500/25 font-black'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fa-solid fa-sliders"></i>
              <span>مدیریت تعداد، قیمت و سفارشات</span>
              {adminStats && (adminStats.waitingActivation + adminStats.proProofPendingReview + adminStats.paymentPendingReview) > 0 && (
                <span className="bg-rose-500 text-white text-[10px] px-1.5 py-0.2 rounded-full font-black animate-pulse">
                  {adminStats.waitingActivation + adminStats.proProofPendingReview + adminStats.paymentPendingReview}
                </span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* TAB 1: SHOP & NUMERIC STOCK VIEW */}
      {/* ======================================================== */}
      {subTab === 'shop' && (
        <div className="space-y-6">
          {/* Numeric Total Stock Hero Banner */}
          <div className="relative overflow-hidden rounded-3xl p-6 sm:p-8 bg-gradient-to-br from-[#0e152e] via-[#17183a] to-[#080d19] border border-amber-400/25 shadow-2xl">
            <div className="absolute -top-24 -left-24 w-72 h-72 bg-amber-500/15 rounded-full blur-3xl pointer-events-none"></div>
            <div className="absolute -bottom-24 -right-24 w-72 h-72 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none"></div>

            <div className="relative z-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
              <div className="space-y-3 max-w-2xl">
                <div className="inline-flex items-center gap-2 bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 px-3.5 py-1 rounded-full text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span>موجودی اکانت‌های فمیلی به صورت عددی و زنده</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-black text-white leading-snug">
                  ابتدا اکانت روی ایمیل شما پرو می‌شود، بعد مبلغ را واریز می‌کنید!
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  کافی‌ست پلن دلخواهتان را انتخاب کنید و ایمیل خود را بفرستید. پس از فعال‌سازی و راهنمایی در ربات تلگرام، عکس پرو شدن اکانت را می‌فرستید و فقط پس از تایید ما هزینه را پرداخت می‌کنید.
                </p>
              </div>

              {/* Big Numeric Total Stock Counter */}
              <div className="glass-panel bg-slate-950/70 border border-amber-400/40 rounded-3xl px-7 py-5 text-center min-w-[200px] shadow-xl">
                <div className="text-xs text-amber-300 font-bold mb-1">کل اکانت‌های فمیلی موجود</div>
                <div className="text-5xl font-black text-white font-mono tracking-tight">
                  {loadingPlans ? '...' : totalStock}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">عدد آماده ثبت سفارش</div>
              </div>
            </div>

            {/* 4-Step Flow Explanation */}
            <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-6 pt-6 border-t border-white/10">
              {[
                { n: '۱', icon: 'fa-envelope', title: 'ثبت ایمیل', desc: 'انتخاب پلن و ارسال ایمیل در ربات تلگرام', color: 'text-cyan-400 bg-cyan-500/15 border-cyan-400/30' },
                { n: '۲', icon: 'fa-paper-plane', title: 'فعال‌سازی و راهنما', desc: 'دریافت راهنمای فعال‌سازی در تلگرام', color: 'text-amber-400 bg-amber-500/15 border-amber-400/30' },
                { n: '۳', icon: 'fa-camera', title: 'بررسی و عکس پرو شدن', desc: 'ورود به جمنای ← لمس نشان دایره‌ای اکانت ← ارسال اسکرین‌شات وضعیت Pro', color: 'text-violet-400 bg-violet-500/15 border-violet-400/30' },
                { n: '۴', icon: 'fa-credit-card', title: 'واریز (مهلت ۲ ساعت)', desc: 'کارت به کارت یا تتر (یادآوری خودکار هر ۱ ساعت تا ارسال رسید)', color: 'text-emerald-400 bg-emerald-500/15 border-emerald-400/30' }
              ].map(step => (
                <div key={step.n} className="bg-slate-900/60 border border-white/10 rounded-2xl p-3.5 flex items-start gap-3">
                  <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${step.color}`}>
                    <i className={`fa-solid ${step.icon} text-sm`}></i>
                  </div>
                  <div>
                    <div className="text-xs font-black text-white">{step.n}. {step.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{step.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Created Order Success Card with Telegram Deep Link */}
          {createdOrderInfo && (
            <div className="glass-panel bg-emerald-950/40 border-2 border-emerald-500/40 rounded-3xl p-6 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-500 text-slate-950 flex items-center justify-center text-lg shadow-lg shadow-emerald-500/30">
                    <i className="fa-solid fa-check"></i>
                  </div>
                  <div>
                    <h3 className="text-base font-black text-emerald-300">
                      سفارش ثبت شد و ۱ عدد از موجودی برای شما رزرو گردید!
                    </h3>
                    <p className="text-xs text-slate-300 mt-0.5">
                      شماره سفارش: <code className="font-mono font-bold text-cyan-300">{createdOrderInfo.order.orderId}</code>
                      {' • '}ایمیل: <code className="font-mono text-white">{createdOrderInfo.order.customerEmail}</code>
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setCreatedOrderInfo(null)}
                  className="text-xs text-slate-400 hover:text-white px-2.5 py-1 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  بستن
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                فعلاً هیچ مبلغی واریز نمی‌کنید. برای دریافت راهنمای فعال‌سازی، ارسال عکس پرو شدن اکانت و پرداخت نهایی، روی دکمه زیر بزنید و دکمه <b>Start</b> را در ربات تلگرام لمس کنید:
              </p>
              <a
                href={createdOrderInfo.botDeepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2.5 w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-gradient-to-r from-sky-400 to-blue-500 hover:from-sky-300 hover:to-blue-400 text-slate-950 font-black text-sm shadow-xl shadow-sky-500/25 transition"
              >
                <i className="fa-brands fa-telegram text-lg"></i>
                <span>ادامه سفارش در ربات تلگرام (@{botUsername})</span>
                <i className="fa-solid fa-arrow-up-right-from-square text-xs"></i>
              </a>
            </div>
          )}

          {/* Plans Grid (Pure Numeric Inventory + Pricing) */}
          {loadingPlans ? (
            <div className="glass-panel rounded-3xl p-12 text-center text-slate-400 text-xs border border-white/10">
              <i className="fa-solid fa-circle-notch fa-spin text-2xl text-amber-400 mb-3 block"></i>
              در حال دریافت موجودی و قیمت‌های اکانت فمیلی...
            </div>
          ) : plans.length === 0 ? (
            <div className="glass-panel rounded-3xl p-12 text-center text-slate-400 text-sm border border-white/10">
              در حال حاضر پلن فعالی در لیست اکانت‌های فمیلی وجود ندارد.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {plans.map((plan, idx) => {
                const inStock = plan.stockCount > 0;
                const accentGradients = [
                  'from-cyan-500/20 to-blue-600/10 border-cyan-400/30',
                  'from-amber-500/20 to-orange-600/10 border-amber-400/40',
                  'from-violet-500/20 to-fuchsia-600/10 border-violet-400/35'
                ];
                const accent = accentGradients[idx % accentGradients.length];

                return (
                  <div
                    key={plan.id}
                    className={`glass-panel bg-gradient-to-br ${accent} rounded-3xl p-6 border shadow-xl flex flex-col justify-between space-y-5 relative overflow-hidden`}
                  >
                    <div className="space-y-4">
                      {/* Top row: Plan title + Badge + Numeric Stock Count */}
                      {(() => {
                        const tier = getPlanTierMeta(plan);
                        return (
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-1.5">
                              {tier.badge && (
                                <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full border ${tier.badgeCls}`}>
                                  <i className={`fa-solid ${tier.icon} text-[9px]`}></i>
                                  <span>{tier.badge}</span>
                                </span>
                              )}
                              <h3 className="text-base font-black text-white">{plan.name}</h3>
                              <span className="text-[11px] text-amber-300 font-bold block">
                                {formatMillionLabel(plan.priceToman)}
                                {tier.monthly > 0 && (
                                  <span className="text-slate-400 font-normal"> · ماهی ~{tier.monthly.toLocaleString('en-US')} هزار ت</span>
                                )}
                              </span>
                            </div>
                            <div className={`px-3 py-1.5 rounded-2xl border text-center min-w-[74px] ${
                              inStock
                                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                            }`}>
                              <div className="text-xl font-black font-mono leading-none">{plan.stockCount}</div>
                              <div className="text-[10px] font-bold mt-0.5">{inStock ? 'موجود' : 'ناموجود'}</div>
                            </div>
                          </div>
                        );
                      })()}

                      {plan.description && (
                        <p className="text-xs text-slate-300 leading-relaxed">{plan.description}</p>
                      )}

                      {/* Price Display */}
                      <div className="bg-slate-950/70 border border-white/10 rounded-2xl p-4 space-y-1.5">
                        <div className="text-[11px] text-slate-400">مبلغ (پرداخت فقط پس از تایید پرو شدن):</div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-2xl font-black text-white font-mono">
                            {plan.priceToman.toLocaleString('en-US')}
                          </span>
                          <span className="text-xs font-bold text-amber-300">تومان</span>
                        </div>
                        <div className="text-[11px] text-slate-400 pt-1 border-t border-white/5 flex items-center justify-between">
                          <span>معادل تتر (نرخ {rate.toLocaleString('en-US')}):</span>
                          <span className="font-mono text-cyan-300 font-bold dir-ltr">≈ ${plan.priceUsd?.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="space-y-2.5 pt-2">
                      {inStock ? (
                        <>
                          <a
                            href={`https://t.me/${botUsername}?start=famplan_${plan.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full py-3 rounded-2xl bg-gradient-to-r from-sky-400 to-blue-500 hover:from-sky-300 hover:to-blue-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-sky-500/20 transition"
                          >
                            <i className="fa-brands fa-telegram text-base"></i>
                            <span>سفارش مستقیم در ربات تلگرام</span>
                          </a>
                          <button
                            onClick={() => {
                              setSelectedPlanForOrder(plan);
                              setCustomerEmail(user?.email && !user.email.endsWith('@telegram.local') ? user.email : '');
                            }}
                            className="w-full py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                          >
                            <i className="fa-solid fa-envelope text-amber-300"></i>
                            <span>ثبت ایمیل از سایت و ادامه در تلگرام</span>
                          </button>
                        </>
                      ) : (
                        <button
                          disabled
                          className="w-full py-3 rounded-2xl bg-slate-800/80 text-slate-500 font-bold text-xs border border-white/5 cursor-not-allowed"
                        >
                          موجودی به اتمام رسیده
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* User's Family Orders History */}
          <div className="glass-panel rounded-3xl p-6 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-amber-400"></i>
                <h3 className="font-extrabold text-sm text-white">سوابق سفارشات جمنای فمیلی من</h3>
              </div>
              <button
                onClick={fetchMyOrders}
                disabled={loadingMyOrders}
                className="text-xs text-slate-400 hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <i className={`fa-solid fa-rotate-right ${loadingMyOrders ? 'fa-spin' : ''}`}></i>
                <span>به‌روزرسانی</span>
              </button>
            </div>

            {loadingMyOrders ? (
              <div className="py-8 text-center text-xs text-slate-400">در حال دریافت سفارشات...</div>
            ) : myOrders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400 bg-slate-900/40 rounded-2xl border border-dashed border-white/10">
                هنوز سفارش جمنای فمیلی ثبت نکرده‌اید.
              </div>
            ) : (
              <div className="space-y-3">
                {myOrders.map(ord => (
                  <div
                    key={ord.orderId}
                    className="p-4 rounded-2xl bg-slate-900/60 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-white text-xs">{ord.planName}</span>
                        <span className="font-mono text-[11px] text-cyan-300 bg-white/5 px-2 py-0.5 rounded border border-white/10">
                          {ord.orderId}
                        </span>
                        {renderStatusBadge(ord.status)}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-3 flex-wrap">
                        <span>ایمیل: <code className="text-slate-200 font-mono">{ord.customerEmail}</code></span>
                        <span>مبلغ: <b className="text-amber-300 font-mono">{ord.priceToman.toLocaleString('en-US')} تومان</b></span>
                        <span>{new Date(ord.createdAt).toLocaleDateString('fa-IR')}</span>
                        {ord.status === 'WAITING_PAYMENT' && ord.paymentDeadlineAt && (
                          <span className="text-amber-300 font-bold">
                            <i className="fa-regular fa-clock ml-1"></i>
                            {formatDeadlineFa(ord.paymentDeadlineAt)}
                          </span>
                        )}
                      </div>
                    </div>
                    <a
                      href={ord.botDeepLink || `https://t.me/${botUsername}?start=fam_${ord.orderId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <i className="fa-brands fa-telegram"></i>
                      <span>مشاهده در ربات</span>
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: ADMIN PANEL — NUMERIC STOCK, PRICING & WORKFLOW */}
      {/* ======================================================== */}
      {subTab === 'admin' && user?.isAdmin && (
        <div className="space-y-6">
          {/* Admin KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="glass-panel rounded-2xl p-4 border border-emerald-500/30 text-center">
              <div className="text-[11px] text-slate-400 mb-1">موجودی کل عددی</div>
              <div className="text-3xl font-black text-emerald-400 font-mono">{adminStats?.totalStock ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-4 border border-amber-500/30 text-center">
              <div className="text-[11px] text-slate-400 mb-1">نیاز به فعال‌سازی</div>
              <div className="text-3xl font-black text-amber-400 font-mono">{adminStats?.waitingActivation ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-4 border border-violet-500/30 text-center">
              <div className="text-[11px] text-slate-400 mb-1">بررسی عکس پرو</div>
              <div className="text-3xl font-black text-violet-400 font-mono">{adminStats?.proProofPendingReview ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-4 border border-orange-500/30 text-center">
              <div className="text-[11px] text-slate-400 mb-1">بررسی رسید واریز</div>
              <div className="text-3xl font-black text-orange-400 font-mono">{adminStats?.paymentPendingReview ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-4 border border-cyan-500/30 text-center col-span-2 sm:col-span-1">
              <div className="text-[11px] text-slate-400 mb-1">تکمیل‌شده</div>
              <div className="text-3xl font-black text-cyan-400 font-mono">{adminStats?.completed ?? 0}</div>
            </div>
          </div>

          {/* Plans Stock & Pricing Management */}
          <div className="glass-panel rounded-3xl p-6 border border-white/10 shadow-xl space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-3 border-b border-white/10 pb-3">
              <div>
                <h3 className="font-black text-white text-sm flex items-center gap-2">
                  <i className="fa-solid fa-cubes-stacked text-amber-400"></i>
                  <span>مدیریت عددی موجودی و قیمت‌گذاری پلن‌های فمیلی</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  تغییرات بلافاصله روی وب‌سایت و ربات تلگرام اعمال می‌شود.
                </p>
              </div>
              <button
                onClick={() => setShowNewPlanForm(v => !v)}
                className="px-4 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <i className={`fa-solid ${showNewPlanForm ? 'fa-minus' : 'fa-plus'}`}></i>
                <span>افزودن پلن جدید</span>
              </button>
            </div>

            {showNewPlanForm && (
              <form onSubmit={handleCreatePlan} className="bg-slate-900/80 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
                <div className="text-xs font-bold text-emerald-300">ایجاد پلن فمیلی جدید</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <input
                    required
                    value={newPlan.name}
                    onChange={e => setNewPlan(p => ({ ...p, name: e.target.value }))}
                    placeholder="نام پلن (مثال: اکانت فمیلی ویژه)"
                    className="sm:col-span-2 bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                  />
                  <input
                    required
                    type="number"
                    min="1000"
                    value={newPlan.priceToman}
                    onChange={e => setNewPlan(p => ({ ...p, priceToman: e.target.value }))}
                    placeholder="قیمت (تومان)"
                    className="bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white font-mono dir-ltr text-center focus:outline-none focus:border-emerald-400"
                  />
                  <input
                    required
                    type="number"
                    min="0"
                    value={newPlan.stockCount}
                    onChange={e => setNewPlan(p => ({ ...p, stockCount: e.target.value }))}
                    placeholder="تعداد موجودی"
                    className="bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white font-mono dir-ltr text-center focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <input
                  value={newPlan.description}
                  onChange={e => setNewPlan(p => ({ ...p, description: e.target.value }))}
                  placeholder="توضیح کوتاه پلن"
                  className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewPlanForm(false)}
                    className="px-4 py-2 rounded-xl border border-white/15 text-slate-300 text-xs font-bold cursor-pointer"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    disabled={creatingPlan}
                    className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {creatingPlan ? 'در حال ثبت...' : 'ایجاد پلن'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {adminPlans.map(plan => {
                const d = planDrafts[plan.id] || {};
                const saving = savingPlanId === plan.id;
                return (
                  <div
                    key={plan.id}
                    className={`rounded-2xl p-5 border space-y-4 ${
                      d.isActive
                        ? 'bg-slate-900/75 border-white/15'
                        : 'bg-slate-950/60 border-white/5 opacity-70'
                    }`}
                  >
                    {/* Header + Active toggle */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-slate-500">#{plan.id} • {plan.slug}</span>
                      <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!d.isActive}
                          onChange={e => updateDraft(plan.id, 'isActive', e.target.checked)}
                          className="accent-emerald-400"
                        />
                        <span>{d.isActive ? 'فعال' : 'مخفی'}</span>
                      </label>
                    </div>

                    {/* Numeric Stock Quick Control */}
                    <div className="bg-slate-950/80 border border-white/10 rounded-2xl p-3 space-y-2">
                      <div className="text-[11px] text-slate-400 text-center font-bold">موجودی عددی فعلی</div>
                      <div className="flex items-center justify-center gap-3">
                        <button
                          onClick={() => handleQuickStock(plan.id, -1)}
                          className="w-9 h-9 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-black text-base cursor-pointer"
                          title="کاهش ۱ عدد"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="0"
                          value={d.stockCount ?? ''}
                          onChange={e => updateDraft(plan.id, 'stockCount', e.target.value)}
                          className="w-20 text-center bg-slate-900 border border-white/15 rounded-xl py-1.5 text-xl font-black font-mono text-white dir-ltr focus:outline-none focus:border-amber-400"
                        />
                        <button
                          onClick={() => handleQuickStock(plan.id, 1)}
                          className="w-9 h-9 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-black text-base cursor-pointer"
                          title="افزایش ۱ عدد"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Editable Fields */}
                    <div className="space-y-2.5 text-xs">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">عنوان پلن:</label>
                        <input
                          value={d.name ?? ''}
                          onChange={e => updateDraft(plan.id, 'name', e.target.value)}
                          className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          قیمت (تومان) — <span className="text-amber-300">{formatMillionLabel(d.priceToman)}</span>
                        </label>
                        <input
                          type="number"
                          min="1000"
                          step="100000"
                          value={d.priceToman ?? ''}
                          onChange={e => updateDraft(plan.id, 'priceToman', e.target.value)}
                          className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-sm font-black font-mono text-amber-300 dir-ltr text-center focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">توضیح نمایشی:</label>
                        <textarea
                          rows={2}
                          value={d.description ?? ''}
                          onChange={e => updateDraft(plan.id, 'description', e.target.value)}
                          className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-[11px] text-slate-200 focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">راهنمای اختصاصی تلگرام (اختیاری):</label>
                        <textarea
                          rows={2}
                          value={d.instructions ?? ''}
                          onChange={e => updateDraft(plan.id, 'instructions', e.target.value)}
                          placeholder="اگر خالی باشد از راهنمای پیش‌فرض استفاده می‌شود"
                          className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={() => handleSavePlan(plan.id)}
                        disabled={saving}
                        className="flex-1 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-black text-xs py-2.5 rounded-xl cursor-pointer disabled:opacity-50"
                      >
                        {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
                      </button>
                      <button
                        onClick={() => handleDeletePlan(plan)}
                        className="px-3 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs cursor-pointer"
                        title="حذف پلن"
                      >
                        <i className="fa-solid fa-trash-can"></i>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Inline Card-to-Card Settings Editor */}
          <form onSubmit={handleSaveCardSettings} className="glass-panel rounded-3xl p-6 border border-emerald-500/25 shadow-xl space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="font-black text-white text-sm flex items-center gap-2">
                <i className="fa-solid fa-credit-card text-emerald-400"></i>
                <span>تعریف شماره کارت و وضعیت پرداخت کارت به کارت</span>
              </h3>
              <label className="flex items-center gap-2 text-xs font-bold cursor-pointer bg-slate-900/80 border border-white/10 px-3 py-1.5 rounded-xl">
                <input
                  type="checkbox"
                  checked={!!cardDraft.enabled}
                  onChange={e => setCardDraft(prev => ({ ...prev, enabled: e.target.checked }))}
                  className="accent-emerald-400"
                />
                <span className={cardDraft.enabled ? 'text-emerald-300' : 'text-rose-300'}>
                  {cardDraft.enabled ? 'کارت به کارت فعال است' : 'کارت به کارت غیرفعال است'}
                </span>
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">شماره کارت (۱۶ رقمی):</label>
                <input
                  required
                  value={cardDraft.cardNumber}
                  onChange={e => setCardDraft(prev => ({ ...prev, cardNumber: e.target.value }))}
                  placeholder="6037-9979-1234-5678"
                  className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3 py-2.5 text-sm font-mono font-bold text-emerald-300 dir-ltr text-center focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">نام صاحب حساب:</label>
                <input
                  required
                  value={cardDraft.cardHolder}
                  onChange={e => setCardDraft(prev => ({ ...prev, cardHolder: e.target.value }))}
                  placeholder="نام و نام خانوادگی"
                  className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">نام بانک:</label>
                <input
                  required
                  value={cardDraft.bankName}
                  onChange={e => setCardDraft(prev => ({ ...prev, bankName: e.target.value }))}
                  placeholder="بانک پاسارگاد / ملی / ملت"
                  className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingCard}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-black text-xs cursor-pointer disabled:opacity-50"
              >
                {savingCard ? 'در حال ذخیره...' : 'ذخیره اطلاعات کارت بانکی'}
              </button>
            </div>
          </form>

          {/* Default Activation Guide Editor */}
          <div className="glass-panel rounded-3xl p-6 border border-white/10 shadow-xl space-y-3">
            <h3 className="font-black text-white text-sm flex items-center gap-2">
              <i className="fa-solid fa-book-open text-cyan-400"></i>
              <span>راهنمای پیش‌فرض فعال‌سازی (ارسالی در تلگرام)</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              وقتی دکمه «فعال شد — ارسال راهنما» را در تلگرام یا سایت می‌زنید، این پیام (مگر اینکه برای پلن متن اختصاصی نوشته باشید) به مشتری ارسال می‌شود.
            </p>
            <textarea
              rows={4}
              value={defaultInstructions}
              onChange={e => setDefaultInstructions(e.target.value)}
              className="w-full bg-slate-900/90 border border-white/15 rounded-2xl p-3.5 text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-cyan-400"
            />
            <div className="flex justify-end">
              <button
                onClick={handleSaveDefaultInstructions}
                disabled={savingDefaultInstr}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                {savingDefaultInstr ? 'در حال ذخیره...' : 'ذخیره راهنمای پیش‌فرض'}
              </button>
            </div>
          </div>

          {/* Orders Workflow Table */}
          <div className="glass-panel rounded-3xl p-6 border border-white/10 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h3 className="font-black text-white text-sm flex items-center gap-2">
                <i className="fa-solid fa-list-check text-amber-400"></i>
                <span>لیست سفارشات اکانت فمیلی ({filteredOrders.length})</span>
              </h3>
              <button
                onClick={fetchAdminOverview}
                className="text-xs bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
              >
                <i className={`fa-solid fa-arrows-rotate text-amber-400 ${loadingAdmin ? 'fa-spin' : ''}`}></i>
                <span>به‌روزرسانی</span>
              </button>
            </div>

            {/* Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px] font-bold">
              {[
                ['ALL', `همه (${adminOrders.length})`],
                ['WAITING_ACTIVATION', `نیاز به فعال‌سازی (${adminStats?.waitingActivation ?? 0})`],
                ['WAITING_PRO_PROOF', `منتظر عکس پرو (${adminStats?.waitingProProof ?? 0})`],
                ['PRO_PROOF_PENDING_REVIEW', `بررسی عکس پرو (${adminStats?.proProofPendingReview ?? 0})`],
                ['WAITING_PAYMENT', `منتظر واریز (${adminStats?.waitingPayment ?? 0})`],
                ['PAYMENT_PENDING_REVIEW', `بررسی واریز (${adminStats?.paymentPendingReview ?? 0})`],
                ['COMPLETED', `تکمیل‌شده (${adminStats?.completed ?? 0})`],
                ['CANCELLED', `لغو‌شده (${adminStats?.cancelled ?? 0})`]
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setOrderFilter(key)}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap border transition cursor-pointer ${
                    orderFilter === key
                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                      : 'bg-slate-900/60 text-slate-400 border-white/10 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {loadingAdmin ? (
              <div className="py-10 text-center text-xs text-slate-400">در حال بارگذاری سفارشات...</div>
            ) : filteredOrders.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 bg-slate-900/40 rounded-2xl border border-white/5">
                سفارشی با این فیلتر یافت نشد.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-white/10">
                <table className="w-full text-right text-xs border-collapse">
                  <thead className="bg-slate-900/90 text-slate-400 font-bold border-b border-white/10">
                    <tr>
                      <th className="p-3">سفارش</th>
                      <th className="p-3">پلن و مبلغ</th>
                      <th className="p-3">ایمیل مشتری</th>
                      <th className="p-3">تلگرام</th>
                      <th className="p-3">مستندات</th>
                      <th className="p-3">وضعیت</th>
                      <th className="p-3 text-center">اقدام</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 bg-slate-900/40 text-slate-300">
                    {filteredOrders.map(ord => {
                      const busy = actionLoading === ord.orderId;
                      return (
                        <tr key={ord.orderId} className="hover:bg-white/5 transition">
                          <td className="p-3">
                            <div className="font-mono font-bold text-cyan-300">{ord.orderId}</div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {new Date(ord.createdAt).toLocaleDateString('fa-IR')}
                              {' • '}{ord.source === 'web' ? 'سایت' : 'ربات'}
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-white">{ord.planName}</div>
                            <div className="font-mono text-amber-300 text-[11px]">
                              {ord.priceToman.toLocaleString('en-US')} تومان
                            </div>
                          </td>
                          <td className="p-3">
                            <button
                              onClick={() => copyText(ord.customerEmail, 'ایمیل مشتری کپی شد')}
                              className="font-mono text-emerald-300 hover:underline dir-ltr cursor-pointer"
                              title="کلیک برای کپی ایمیل"
                            >
                              {ord.customerEmail}
                            </button>
                          </td>
                          <td className="p-3 text-[11px]">
                            {ord.telegramChatId ? (
                              <div className="text-sky-300 font-mono">
                                {ord.telegramUsername ? `@${ord.telegramUsername}` : ord.telegramUserId}
                              </div>
                            ) : (
                              <span className="text-slate-500 text-[10px]">هنوز ربات را باز نکرده</span>
                            )}
                          </td>
                          <td className="p-3 space-y-1">
                            {ord.proProofFileId && (
                              <button
                                onClick={() => openTelegramPhoto(ord.proProofFileId, `عکس پرو شدن — ${ord.orderId}`)}
                                disabled={loadingPhoto}
                                className="flex items-center gap-1 text-[10px] font-bold text-violet-300 bg-violet-500/15 border border-violet-400/30 px-2 py-1 rounded-lg hover:bg-violet-500/25 cursor-pointer"
                              >
                                <i className="fa-solid fa-image"></i>
                                <span>عکس پرو</span>
                              </button>
                            )}
                            {ord.paymentProofFileId && (
                              <button
                                onClick={() => openTelegramPhoto(ord.paymentProofFileId, `رسید پرداخت — ${ord.orderId}`)}
                                disabled={loadingPhoto}
                                className="flex items-center gap-1 text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 px-2 py-1 rounded-lg hover:bg-emerald-500/25 cursor-pointer"
                              >
                                <i className="fa-solid fa-receipt"></i>
                                <span>رسید واریز</span>
                              </button>
                            )}
                            {ord.paymentTrackingCode && (
                              <div className="font-mono text-[10px] text-slate-400 truncate max-w-[120px]" title={ord.paymentTrackingCode}>
                                {ord.paymentTrackingCode}
                              </div>
                            )}
                            {!ord.proProofFileId && !ord.paymentProofFileId && !ord.paymentTrackingCode && (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                          <td className="p-3 space-y-1">
                            {renderStatusBadge(ord.status)}
                            {ord.status === 'WAITING_PAYMENT' && ord.paymentDeadlineAt && (
                              <div className="text-[10px] text-amber-300 font-bold whitespace-nowrap">
                                <i className="fa-regular fa-clock ml-1"></i>
                                {formatDeadlineFa(ord.paymentDeadlineAt)}
                              </div>
                            )}
                            {ord.paymentWarningCount > 0 && (
                              <div className="text-[10px] text-rose-300 font-bold whitespace-nowrap">
                                <i className="fa-solid fa-bell ml-1"></i>
                                {ord.paymentWarningCount} اخطار ساعتی ارسال‌شده
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              {ord.status === 'WAITING_ACTIVATION' && (
                                <button
                                  disabled={busy}
                                  onClick={() => setActivateModal({ order: ord, customInstructions: '' })}
                                  className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  فعال‌سازی و راهنما
                                </button>
                              )}
                              {ord.status === 'PRO_PROOF_PENDING_REVIEW' && (
                                <>
                                  <button
                                    disabled={busy}
                                    onClick={() => handleSimpleOrderAction(ord.orderId, 'approve-pro', 'آیا پرو شدن اکانت تایید شود و پیام «حالا مبلغ را واریز کن» برای کاربر ارسال گردد؟')}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    تایید پرو + درخواست واریز
                                  </button>
                                  <button
                                    disabled={busy}
                                    onClick={() => setReasonModal({ type: 'reject-pro', order: ord, reason: 'لطفاً اسکرین‌شات واضح‌تری از صفحه پرو شدن اکانت ارسال کنید.' })}
                                    className="px-2 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold text-[10px] cursor-pointer"
                                  >
                                    رد عکس
                                  </button>
                                </>
                              )}
                              {ord.status === 'PAYMENT_PENDING_REVIEW' && (
                                <>
                                  <button
                                    disabled={busy}
                                    onClick={() => handleSimpleOrderAction(ord.orderId, 'approve-payment', 'آیا واریز تایید و سفارش تکمیل شود؟')}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    تایید واریز و تکمیل
                                  </button>
                                  <button
                                    disabled={busy}
                                    onClick={() => setReasonModal({ type: 'reject-payment', order: ord, reason: 'اطلاعات واریزی مطابقت ندارد.' })}
                                    className="px-2 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold text-[10px] cursor-pointer"
                                  >
                                    رد رسید
                                  </button>
                                </>
                              )}
                              {ord.status !== 'COMPLETED' && ord.status !== 'CANCELLED' && (
                                <button
                                  disabled={busy}
                                  onClick={() => setReasonModal({ type: 'cancel', order: ord, reason: '' })}
                                  className="px-2 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/10 text-[10px] font-bold cursor-pointer"
                                  title="لغو سفارش و برگشت ۱ عدد موجودی"
                                >
                                  لغو
                                </button>
                              )}
                              {ord.status === 'WAITING_PAYMENT' && (
                                <button
                                  disabled={busy}
                                  onClick={() => handleSimpleOrderAction(ord.orderId, 'extend-payment', 'مهلت واریز ۲ ساعت دیگر تمدید شود؟')}
                                  className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/30 font-bold text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  تمدید ۲ ساعت
                                </button>
                              )}
                              {ord.status === 'CANCELLED' && ord.stockReserved && (
                                <>
                                  <button
                                    disabled={busy}
                                    onClick={() => handleSimpleOrderAction(ord.orderId, 'extend-payment', 'سفارش بازگشایی و مهلت ۲ ساعته جدید داده شود؟')}
                                    className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/30 font-bold text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    تمدید ۲ ساعت
                                  </button>
                                  <button
                                    disabled={busy}
                                    onClick={() => handleSimpleOrderAction(ord.orderId, 'restock', 'آیا ایمیل را از گروه فمیلی حذف کرده‌اید و می‌خواهید ۱ عدد به موجودی برگردد؟')}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-bold text-[10px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    برگشت موجودی
                                  </button>
                                </>
                              )}
                              {(ord.status === 'COMPLETED' || (ord.status === 'CANCELLED' && !ord.stockReserved)) && (
                                <span className="text-slate-600 text-[10px]">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODALS */}
      {/* ======================================================== */}

      {/* Web Order Email Modal */}
      {selectedPlanForOrder && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOrder}
            className="glass-panel bg-[#0b132b]/95 border border-white/15 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-black text-white text-base">ثبت ایمیل برای {selectedPlanForOrder.name}</h3>
                <p className="text-xs text-amber-300 mt-0.5">
                  مبلغ پس از پرو شدن: {selectedPlanForOrder.priceToman.toLocaleString('en-US')} تومان
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlanForOrder(null)}
                className="text-slate-400 hover:text-white p-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-2xl p-3 text-xs text-emerald-200 leading-relaxed">
              فعلاً هیچ پرداختی انجام نمی‌شود! ایمیلتان ثبت شده، ۱ عدد از موجودی رزرو می‌شود و ادامه مراحل (راهنمای فعال‌سازی، عکس پرو شدن و پرداخت) در ربات تلگرام انجام می‌گیرد.
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                ایمیل (Gmail) جهت فعال‌سازی اکانت فمیلی:
              </label>
              <input
                type="email"
                required
                value={customerEmail}
                onChange={e => setCustomerEmail(e.target.value)}
                placeholder="example@gmail.com"
                className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-4 py-3 text-sm text-white font-mono dir-ltr focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSelectedPlanForOrder(null)}
                className="py-2.5 rounded-xl border border-white/15 text-slate-300 font-bold text-xs cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={submittingOrder}
                className="py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-black text-xs cursor-pointer disabled:opacity-50"
              >
                {submittingOrder ? 'در حال ثبت...' : 'ثبت سفارش و رزرو'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Activate Order Modal */}
      {activateModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="glass-panel bg-[#0b132b]/95 border border-white/15 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="font-black text-white text-sm">
              فعال‌سازی سفارش <code className="font-mono text-cyan-300">{activateModal.order.orderId}</code>
            </h3>
            <p className="text-xs text-slate-300">
              ایمیل مشتری: <code className="font-mono text-emerald-300 select-all">{activateModal.order.customerEmail}</code>
            </p>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                متن راهنمای فعال‌سازی (اگر خالی باشد، راهنمای پیش‌فرض ارسال می‌شود):
              </label>
              <textarea
                rows={4}
                value={activateModal.customInstructions}
                onChange={e => setActivateModal(prev => ({ ...prev, customInstructions: e.target.value }))}
                placeholder="متن راهنما یا لینک دعوت اختصاصی..."
                className="w-full bg-slate-900/90 border border-white/15 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setActivateModal(null)}
                className="py-2.5 rounded-xl border border-white/15 text-slate-300 text-xs font-bold cursor-pointer"
              >
                انصراف
              </button>
              <button
                onClick={handleActivateConfirm}
                disabled={!!actionLoading}
                className="py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? 'در حال ارسال...' : 'ارسال راهنما به تلگرام'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Reason Modal (Reject Pro / Reject Payment / Cancel) */}
      {reasonModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="glass-panel bg-[#0b132b]/95 border border-white/15 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <h3 className="font-black text-white text-sm">
              {reasonModal.type === 'reject-pro' && 'رد عکس پرو شدن اکانت'}
              {reasonModal.type === 'reject-payment' && 'رد رسید پرداخت'}
              {reasonModal.type === 'cancel' && 'لغو سفارش و برگشت ۱ عدد موجودی'}
            </h3>
            <p className="text-xs text-slate-400">
              سفارش <code className="font-mono text-cyan-300">{reasonModal.order.orderId}</code> — توضیح اختیاری برای ارسال به کاربر:
            </p>
            <textarea
              rows={3}
              value={reasonModal.reason}
              onChange={e => setReasonModal(prev => ({ ...prev, reason: e.target.value }))}
              className="w-full bg-slate-900/90 border border-white/15 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-rose-400"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setReasonModal(null)}
                className="py-2.5 rounded-xl border border-white/15 text-slate-300 text-xs font-bold cursor-pointer"
              >
                انصراف
              </button>
              <button
                onClick={handleReasonSubmit}
                disabled={!!actionLoading}
                className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? 'در حال ثبت...' : 'تایید'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Preview Modal */}
      {photoPreview && (
        <div
          onClick={closePhotoPreview}
          className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="glass-panel bg-[#0b132b]/95 border border-white/20 rounded-3xl p-4 max-w-2xl max-h-[90vh] flex flex-col gap-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold text-white">{photoPreview.title}</span>
              <button
                onClick={closePhotoPreview}
                className="text-slate-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <img
              src={photoPreview.url}
              alt={photoPreview.title}
              className="max-h-[75vh] w-auto mx-auto object-contain rounded-2xl border border-white/10"
            />
          </div>
        </div>
      )}
    </div>
  );
}
