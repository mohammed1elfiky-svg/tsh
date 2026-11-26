// نقطة البداية: تسجيل الدخول + القائمة + التنقل بين الصفحات
import { sb, state, loadRefs, isOwner } from './api.js';
import { $, $$, esc, toast, busy } from './ui.js';

const PAGES = [
  { id: 'dashboard', icon: '◆', title: 'الرئيسية' },
  { id: 'accounts', icon: '💰', title: 'الصناديق والمصارفة' },
  { id: 'opening', icon: '🏁', title: 'الأرصدة الافتتاحية' },
  { sep: true },
  { id: 'materials', icon: '🧪', title: 'المواد الخام' },
  { id: 'purchases', icon: '📥', title: 'المشتريات' },
  { id: 'products', icon: '🧴', title: 'المنتجات والأسعار' },
  { id: 'recipes', icon: '📋', title: 'التركيبات ومرجع التصنيع' },
  { id: 'batches', icon: '⚗️', title: 'التصنيع (الدفعات)' },
  { id: 'sales', icon: '🧾', title: 'المبيعات' },
  { id: 'inventory', icon: '📦', title: 'العينات والهدايا والجرد' },
  { id: 'experiments', icon: '🧫', title: 'التجارب' },
  { sep: true },
  { id: 'customers', icon: '👥', title: 'العملاء' },
  { id: 'suppliers', icon: '🚚', title: 'الموردين والعمال' },
  { id: 'expenses', icon: '💸', title: 'المصاريف' },
  { id: 'salaries', icon: '👔', title: 'الموظفين والرواتب' },
  { sep: true },
  { id: 'reports', icon: '📊', title: 'التقارير' },
  { id: 'settings', icon: '⚙', title: 'الإعدادات وأسعار الصرف' },
];

const loaders = {
  dashboard: () => import('./pages/dashboard.js'),
  accounts: () => import('./pages/accounts.js'),
  opening: () => import('./pages/opening.js'),
  recipes: () => import('./pages/recipes.js'),
  inventory: () => import('./pages/inventory.js'),
  materials: () => import('./pages/materials.js'),
  purchases: () => import('./pages/purchases.js'),
  products: () => import('./pages/products.js'),
  batches: () => import('./pages/batches.js'),
  sales: () => import('./pages/sales.js'),
  experiments: () => import('./pages/experiments.js'),
  customers: () => import('./pages/parties.js'),
  suppliers: () => import('./pages/parties.js'),
  expenses: () => import('./pages/expenses.js'),
  salaries: () => import('./pages/salaries.js'),
  reports: () => import('./pages/reports.js'),
  settings: () => import('./pages/settings.js'),
};

const app = document.getElementById('app');

// ---------- تسجيل الدخول ----------
function renderLogin(message = '') {
  let mode = 'login';
  app.innerHTML = `
    <div class="login">
      <img src="assets/logo.jpg" alt="تش">
      <form id="loginForm">
        <h2 style="text-align:center" id="lTitle">تسجيل الدخول</h2>
        <input name="email" type="email" placeholder="البريد الإلكتروني" required autocomplete="email">
        <input name="password" type="password" placeholder="كلمة المرور" required minlength="6" autocomplete="current-password">
        <button class="btn" type="submit" id="lBtn">دخول</button>
        <div class="msg" id="lMsg">${esc(message)}</div>
        <button type="button" class="link" id="lSwitch">أول مرة؟ إنشاء حساب المالك</button>
      </form>
    </div>`;
  const form = $('#loginForm');
  $('#lSwitch').onclick = () => {
    mode = mode === 'login' ? 'signup' : 'login';
    $('#lTitle').textContent = mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب المالك';
    $('#lBtn').textContent = mode === 'login' ? 'دخول' : 'إنشاء الحساب';
    $('#lSwitch').textContent = mode === 'login' ? 'أول مرة؟ إنشاء حساب المالك' : 'عندي حساب — تسجيل الدخول';
    $('#lMsg').textContent = '';
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    busy($('#lBtn'), async () => {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error(/Invalid login/.test(error.message) ? 'البريد أو كلمة المرور غير صحيحة'
          : /not confirmed/i.test(error.message) ? 'لازم تأكد بريدك أولاً من الرسالة اللي وصلتك' : error.message);
      } else {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } });
        if (error) throw new Error(/already registered/i.test(error.message) ? 'هذا البريد مسجّل مسبقاً' : error.message);
        if (!data.session) {
          $('#lMsg').textContent = 'تم إنشاء الحساب ✔ افتح بريدك واضغط رابط التأكيد، وبعدها سجّل دخول.';
        }
      }
    });
  };
}

// ---------- الهيكل ----------
function renderLayout() {
  app.innerHTML = `
    <div class="layout">
      <aside class="sidebar" id="sidebar">
        <div class="logo"><img src="assets/logo.jpg" alt="تش"></div>
        <nav>
          ${PAGES.map((p) => (p.sep ? '<div class="sep"></div>'
            : `<a href="#/${p.id}" data-page="${p.id}"><span>${p.icon}</span>${p.title}</a>`)).join('')}
        </nav>
        <div class="foot">
          <div>${esc(state.user?.email || '')}</div>
          <button class="btn ghost sm" id="logoutBtn">تسجيل خروج</button>
        </div>
      </aside>
      <div class="overlay" id="overlay"></div>
      <div class="main">
        <div class="topbar">
          <button id="menuBtn">☰</button>
          <img src="assets/logo.jpg" alt="تش">
          <span style="width:30px"></span>
        </div>
        <div class="content" id="view"></div>
      </div>
    </div>`;
  const sidebar = $('#sidebar');
  const overlay = $('#overlay');
  const closeMenu = () => { sidebar.classList.remove('open'); overlay.classList.remove('show'); };
  $('#menuBtn').onclick = () => { sidebar.classList.add('open'); overlay.classList.add('show'); };
  overlay.onclick = closeMenu;
  $$('.sidebar nav a').forEach((a) => a.addEventListener('click', closeMenu));
  $('#logoutBtn').onclick = async () => { await sb.auth.signOut(); };
}

let currentToken = 0;
async function route() {
  if (!state.user) return;
  const id = (location.hash.replace('#/', '').split('?')[0]) || 'dashboard';
  const page = loaders[id] ? id : 'dashboard';
  $$('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  // عنصر جديد في كل مرة عشان ما تتكرر مستمعات الأحداث
  const old = $('#view');
  const view = old.cloneNode(false);
  old.replaceWith(view);
  const token = ++currentToken;
  view.innerHTML = '<p class="muted">جاري التحميل…</p>';
  try {
    await loadRefs();
    const mod = await loaders[page]();
    if (token !== currentToken) return;
    view.innerHTML = '';
    await mod.render(view, { page, refresh: route });
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><h3>حدث خطأ</h3><p class="out">${esc(e.message)}</p></div>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ---------- الجلسة ----------
let started = false;
async function onSession(session) {
  if (!session) {
    state.user = null;
    started = false;
    renderLogin();
    return;
  }
  if (started && state.user?.id === session.user.id) return;
  state.user = session.user;
  try {
    if (!(await isOwner())) {
      app.innerHTML = `<div class="login"><img src="assets/logo.jpg" alt="تش">
        <p>هذا الحساب ليس له صلاحية على النظام.</p>
        <button class="btn" id="out">تسجيل خروج</button></div>`;
      $('#out').onclick = () => sb.auth.signOut();
      return;
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  started = true;
  renderLayout();
  route();
}

sb.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => onSession(session), 0);
});
