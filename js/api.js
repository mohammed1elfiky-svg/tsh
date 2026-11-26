// الاتصال بقاعدة البيانات والبيانات المرجعية
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { num, esc } from './ui.js';

// المكتبة محفوظة داخل الموقع (js/vendor) عشان ما نعتمد على مواقع خارجية
export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

export const state = {
  user: null,
  currencies: [],
  accounts: [],
  materials: [],
  products: [],
  variants: [],
  parties: [],
  employees: [],
};

// ---------- ترجمة الأخطاء ----------
function translate(msg = '') {
  if (/foreign key/i.test(msg)) return 'لا يمكن الحذف أو التعديل لأن هذا العنصر مستخدم في عمليات أخرى';
  if (/duplicate key/i.test(msg)) return 'القيمة مكررة — موجودة مسبقاً';
  if (/Invalid login credentials/i.test(msg)) return 'البريد أو كلمة المرور غير صحيحة';
  if (/Email not confirmed/i.test(msg)) return 'لازم تأكد بريدك أولاً من الرسالة اللي وصلتك';
  if (/User already registered/i.test(msg)) return 'هذا البريد مسجّل مسبقاً — سجّل دخول';
  if (/Password should be/i.test(msg)) return 'كلمة المرور لازم تكون 6 أحرف على الأقل';
  if (/row-level security|permission denied/i.test(msg)) return 'لا تملك صلاحية لهذه العملية';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'تعذّر الاتصال بالإنترنت';
  if (/check constraint/i.test(msg)) return 'قيمة غير صحيحة — تأكد من الأرقام المدخلة';
  return msg;
}

export async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(translate(error.message));
  return data;
}

export async function rpc(fn, args) {
  return q(sb.rpc(fn, args));
}

// ---------- البيانات المرجعية ----------
export async function loadRefs() {
  const [currencies, accounts, materials, products, variants, parties, employees] = await Promise.all([
    q(sb.from('currencies').select('*').order('sort')),
    q(sb.from('account_balances').select('*').order('sort')),
    q(sb.from('materials').select('*').order('name')),
    q(sb.from('products').select('*').order('name')),
    q(sb.from('variant_stock').select('*').order('product_name').order('size_ml')),
    q(sb.from('party_balances').select('*').order('name')),
    q(sb.from('employees').select('*').order('name')),
  ]);
  Object.assign(state, { currencies, accounts, materials, products, variants, parties, employees });
}

export async function isOwner() {
  const r = await q(sb.rpc('is_owner'));
  return r === true;
}

// ---------- العملات ----------
export const CUR_DECIMALS = { SAR: 2, USD: 2, YER_NEW: 0, YER_OLD: 0 };

export function curInfo(code) {
  return state.currencies.find((c) => c.code === code) || { code, symbol: code, name: code, rate: 1 };
}
export function rateOf(code) {
  return Number(curInfo(code).rate) || 1;
}
export function toSar(amount, code, rate) {
  return (Number(amount) || 0) / (rate || rateOf(code));
}
export function fromSar(sar, code) {
  return (Number(sar) || 0) * rateOf(code);
}
export function money(n, code = 'SAR') {
  const d = CUR_DECIMALS[code] ?? 2;
  return `${num(n, d)} ${curInfo(code).symbol}`;
}
export const sar = (n) => money(n, 'SAR');

// عرض الريال السعودي مع ما يعادله بالعملات الأخرى
export function sarMulti(n) {
  return state.currencies
    .filter((c) => c.code !== 'SAR')
    .map((c) => money(fromSar(n, c.code), c.code))
    .join(' · ');
}

// عرض السعر للمستخدم: 1 دولار = 3.75 ر.س ، 1 ر.س = 425 يمني
export function rateLabel(c) {
  if (c.code === 'SAR') return '';
  if (c.invert) return `1 ${c.name} = ${num(1 / c.rate, 4)} ر.س`;
  return `1 ر.س = ${num(c.rate, 4)} ${c.name}`;
}

// ---------- الحسابات ----------
export function accountLabel(a) {
  return a ? a.name : '';
}
export function accountById(id) {
  return state.accounts.find((a) => String(a.id) === String(id));
}

// قائمة "الدفع من": حساب معيّن أو غير مدفوع بعملة معيّنة
export function payFromOptions(selected = '', { allowUnpaid = true, currency = null } = {}) {
  let h = '';
  const accs = state.accounts.filter((a) => a.active && (!currency || a.currency === currency));
  h += '<optgroup label="مدفوع من حساب">';
  for (const a of accs) {
    const v = `acc:${a.id}`;
    h += `<option value="${v}" ${v === selected ? 'selected' : ''}>${esc(a.name)} (${money(a.balance, a.currency)})</option>`;
  }
  h += '</optgroup>';
  if (allowUnpaid) {
    h += '<optgroup label="غير مدفوع (آجل)">';
    for (const c of state.currencies) {
      if (currency && c.code !== currency) continue;
      const v = `cur:${c.code}`;
      h += `<option value="${v}" ${v === selected ? 'selected' : ''}>غير مدفوع — ${esc(c.name)}</option>`;
    }
    h += '</optgroup>';
  }
  return h;
}
export function parsePayFrom(v) {
  if (!v) return { account_id: null, currency: 'SAR' };
  const [t, id] = v.split(':');
  if (t === 'acc') {
    const a = accountById(id);
    return { account_id: Number(id), currency: a?.currency || 'SAR' };
  }
  return { account_id: null, currency: id };
}

// ---------- مسميات ----------
export const KIND_LABELS = {
  opening: 'رصيد افتتاحي',
  deposit: 'إيداع',
  withdrawal: 'سحب',
  transfer: 'تحويل / مصارفة',
  sale_receipt: 'تحصيل فاتورة بيع',
  customer_receipt: 'قبض من عميل',
  customer_refund: 'رد مبلغ لعميل',
  purchase_payment: 'دفع فاتورة شراء',
  supplier_payment: 'دفع لمورد',
  supplier_refund: 'استرداد من مورد',
  expense: 'مصروف',
  salary: 'راتب',
  batch_cost: 'تكلفة تصنيع',
  experiment: 'تجربة',
  other_income: 'إيراد آخر',
};

// الحركات اللي تنحذف من صفحة الصناديق مباشرة (الباقي ينحذف من مستنده)
export const MANUAL_KINDS = ['opening', 'deposit', 'withdrawal', 'transfer', 'customer_receipt', 'customer_refund',
  'supplier_payment', 'supplier_refund', 'expense', 'salary', 'other_income'];

export const CATEGORY_LABELS = {
  liquid: 'سائل (زيت / كحول / مواد)',
  bottle: 'قارورة',
  box: 'علبة / باكج',
  bag: 'كيس',
  other: 'أخرى',
};

export const UNIT_LABELS = { ml: 'مل', pcs: 'حبة' };

export const EXPENSE_CATEGORIES = ['إيجار', 'كهرباء وماء', 'إعلانات وتسويق', 'نقل وشحن', 'اتصالات وإنترنت',
  'صيانة', 'ضيافة', 'رسوم حكومية', 'تصوير وتصميم', 'أخرى'];

export function variantLabel(v) {
  if (!v) return '';
  return `${v.product_name} — ${num(v.size_ml)} مل`;
}
export function materialLabel(m) {
  if (!m) return '';
  return `${m.name}${m.size_ml ? ` (${num(m.size_ml)} مل)` : ''}`;
}
export function partyById(id) {
  return state.parties.find((p) => String(p.id) === String(id));
}

// ---------- أونلاين ----------
export const CONTACT_METHODS = {
  whatsapp: 'واتساب', instagram: 'انستقرام', facebook: 'فيسبوك', tiktok: 'تيك توك', snapchat: 'سناب شات', call: 'اتصال', other: 'أخرى',
};

export const DELIVERY_MODES = {
  none: 'بدون توصيل / استلام',
  prepaid: 'العميل حوّل رسوم التوصيل',
  on_delivery: 'العميل يدفع للمندوب عند الاستلام',
  free: 'توصيل مجاني (علينا)',
};

export const ADJ_KINDS = { sample: 'عينة / تيستر', gift: 'هدية', damage: 'تالف / مكسور', count: 'فرق جرد' };

// تحويل الرقم لصيغة واتساب الدولية (اليمن 967 / السعودية 966)
export function waPhone(phone) {
  let p = String(phone || '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (!p) return '';
  if (/^7\d{8}$/.test(p)) return '967' + p;          // يمني: 7xxxxxxxx
  if (/^05\d{8}$/.test(p)) return '966' + p.slice(1); // سعودي: 05xxxxxxxx
  if (/^5\d{8}$/.test(p)) return '966' + p;
  return p;
}

export function waLink(phone, text) {
  const p = waPhone(phone);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

// البحث عن عميل بأي حقل
export function matchParty(p, s) {
  if (!s) return true;
  s = s.trim().toLowerCase().replace(/^@/, '');
  return [p.name, p.phone, p.contact_handle, p.city].some((x) => String(x || '').toLowerCase().replace(/^@/, '').includes(s));
}
