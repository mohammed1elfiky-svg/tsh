import { sb, q, state, rateLabel } from '../api.js';
import { $, $$, esc, num, toast, busy, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const hist = await q(sb.from('rate_history').select('*').order('changed_at', { ascending: false }).limit(40));
  const curs = state.currencies.filter((c) => c.code !== 'SAR');
  view.innerHTML = `
    <div class="page-head"><h1>الإعدادات</h1></div>
    <div class="card">
      <h3>أسعار الصرف</h3>
      <p class="small muted">العملة الأساسية: الريال السعودي. كل عملية تنحفظ بسعر يومها، فتغيير السعر هنا ما يغيّر العمليات القديمة.</p>
      <div class="form" id="rates">
        ${curs.map((c) => `<div class="row" style="align-items:center">
          <div class="f" style="max-width:220px"><label>${esc(c.name)}</label>
            <div class="small">${c.invert ? `1 ${esc(c.name)} = ؟ ريال سعودي` : `1 ريال سعودي = ؟ ${esc(c.name)}`}</div></div>
          <div class="f"><input type="number" step="any" data-code="${c.code}" data-invert="${c.invert}" value="${c.invert ? +(1 / c.rate).toFixed(6) : +c.rate}"></div>
          <div class="f small muted">آخر تحديث: ${String(c.updated_at).slice(0, 16).replace('T', ' ')}</div>
        </div>`).join('')}
        <div><button class="btn" id="saveRates">حفظ الأسعار</button></div>
      </div>
    </div>
    <div class="card">
      <h3>أسماء الحسابات</h3>
      <div class="form">
        ${state.accounts.map((a) => `<div class="row" style="align-items:center">
          <div class="f"><input data-acc="${a.id}" value="${esc(a.name)}"></div>
          <div class="f" style="max-width:140px"><span class="badge">${esc(a.currency)}</span> <span class="badge">${a.kind === 'kuraimi' ? 'كريمي' : 'كاش'}</span></div>
          <label class="small"><input type="checkbox" data-active="${a.id}" ${a.active ? 'checked' : ''}> مفعّل</label>
        </div>`).join('')}
        <div><button class="btn light" id="saveAccs">حفظ الحسابات</button></div>
      </div>
    </div>
    <div class="card">
      <h3>سجل تغيير الأسعار</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>العملة</th><th>السعر</th></tr></thead>
        <tbody>${hist.length ? hist.map((h) => {
          const c = state.currencies.find((x) => x.code === h.code) || {};
          return `<tr><td>${String(h.changed_at).slice(0, 16).replace('T', ' ')}</td><td>${esc(c.name || h.code)}</td><td>${esc(rateLabel({ ...c, rate: h.rate }))}</td></tr>`;
        }).join('') : emptyRow(3)}</tbody>
      </table></div>
    </div>
    <div class="card">
      <h3>النسخة الاحتياطية</h3>
      <p class="small muted">ينزّل كل بياناتك في ملف Excel (كل جدول في ورقة). احتفظ بنسخة كل أسبوع على جوالك أو في Google Drive.</p>
      <button class="btn" id="backupBtn">⬇ تنزيل نسخة احتياطية (Excel)</button>
    </div>
    <div class="card">
      <h3>الحساب</h3>
      <p>مسجّل باسم: <b>${esc(state.user?.email || '')}</b></p>
      <div class="row">
        <div class="f"><label>كلمة مرور جديدة</label><input type="password" id="newPass" minlength="6"></div>
        <div><button class="btn light" id="chPass">تغيير كلمة المرور</button></div>
      </div>
    </div>`;

  $('#saveRates').onclick = (e) => busy(e.target, async () => {
    for (const inp of $$('#rates [data-code]', view)) {
      const v = Number(inp.value);
      if (!(v > 0)) throw new Error('سعر غير صحيح');
      const rate = inp.dataset.invert === 'true' ? 1 / v : v;
      const c = state.currencies.find((x) => x.code === inp.dataset.code);
      if (Math.abs(rate - Number(c.rate)) > 1e-9) {
        await q(sb.from('currencies').update({ rate, updated_at: new Date().toISOString() }).eq('code', c.code));
      }
    }
    toast('تم حفظ أسعار الصرف');
    ctx.refresh();
  });
  $('#saveAccs').onclick = (e) => busy(e.target, async () => {
    for (const inp of $$('[data-acc]', view)) {
      const id = inp.dataset.acc;
      await q(sb.from('accounts').update({ name: inp.value.trim(), active: view.querySelector(`[data-active="${id}"]`).checked }).eq('id', id));
    }
    toast('تم الحفظ');
    ctx.refresh();
  });
  $('#backupBtn').onclick = (e) => busy(e.target, backup);
  $('#chPass').onclick = (e) => busy(e.target, async () => {
    const p = $('#newPass').value;
    if (p.length < 6) throw new Error('كلمة المرور لازم 6 أحرف على الأقل');
    const { error } = await sb.auth.updateUser({ password: p });
    if (error) throw new Error(error.message);
    toast('تم تغيير كلمة المرور');
  });
}

const BACKUP_TABLES = [
  ['currencies', 'العملات'], ['accounts', 'الحسابات'], ['transactions', 'الحركات المالية'], ['parties', 'العملاء والموردين'],
  ['employees', 'الموظفين'], ['materials', 'المواد'], ['products', 'المنتجات'], ['variants', 'الأحجام'],
  ['purchases', 'المشتريات'], ['purchase_items', 'بنود المشتريات'], ['batches', 'الدفعات'], ['batch_items', 'أحجام الدفعات'],
  ['batch_materials', 'مواد الدفعات'], ['batch_costs', 'أجور ونثريات'], ['sales', 'المبيعات'], ['sale_items', 'بنود المبيعات'],
  ['sale_lots', 'سحب الدفعات'], ['sale_returns', 'المرتجعات'], ['sale_return_items', 'بنود المرتجعات'], ['sale_return_lots', 'مرتجع الدفعات'],
  ['stock_adjustments', 'عينات وهدايا وجرد'], ['adjustment_lots', 'سحب العينات'], ['experiments', 'التجارب'], ['experiment_items', 'مواد التجارب'],
  ['recipes', 'التركيبات'], ['recipe_versions', 'نسخ التركيبات'], ['recipe_items', 'مواد التركيبات'], ['rate_history', 'سجل الأسعار'],
];

async function fetchAll(table) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await q(sb.from(table).select('*').order('id', { ascending: true }).range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function backup() {
  const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
  const wb = XLSX.utils.book_new();
  for (const [t, name] of BACKUP_TABLES) {
    let rows;
    if (t === 'currencies') rows = await q(sb.from(t).select('*'));
    else rows = await fetchAll(t);
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': 'فارغ' }]);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  XLSX.writeFile(wb, `tsh-backup-${new Date().toISOString().slice(0, 10)}.xlsx`);
  toast('تم تنزيل النسخة الاحتياطية');
}
