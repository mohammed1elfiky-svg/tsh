import { sb, q, rpc, state, sar, money, rateOf, accountById, materialLabel, UNIT_LABELS, partyById } from '../api.js';
import { $, $$, esc, num, round, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow, printModal } from '../ui.js';
import { quickParty } from './parties.js';

export async function render(view, ctx) {
  const f = { from: monthStart(-2), to: today() };
  view.innerHTML = `
    <div class="page-head">
      <h1>المشتريات</h1>
      <div class="actions"><button class="btn" id="bNew">+ فاتورة شراء</button></div>
    </div>
    <div class="card">
      <div class="filters">
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>التاريخ</th><th>المورد</th><th>المواد</th><th class="num">الإجمالي</th><th class="num">المدفوع</th><th class="num">المتبقي</th><th></th></tr></thead>
        <tbody id="pBody"></tbody><tfoot id="pFoot"></tfoot>
      </table></div>
    </div>`;

  async function load() {
    const rows = await q(sb.from('purchases')
      .select('*, parties(name), purchase_items(qty, unit_cost_sar, total_sar, materials(name, unit, size_ml)), transactions(amount, currency, amount_sar)')
      .gte('date', f.from).lte('date', f.to).order('date', { ascending: false }).order('id', { ascending: false }));
    let tt = 0, tp = 0;
    $('#pBody').innerHTML = rows.length ? rows.map((p) => {
      const paid = p.transactions.reduce((s, t) => s + Number(t.amount_sar), 0);
      tt += Number(p.total_sar); tp += paid;
      const rem = Number(p.total_sar) - paid;
      return `<tr>
        <td>${p.id}</td><td>${p.date}</td><td>${esc(p.parties?.name || '—')}</td>
        <td class="wrap small">${p.purchase_items.map((i) => `${esc(materialLabel(i.materials))} × ${num(i.qty)}`).join('، ')}</td>
        <td class="num">${sar(p.total_sar)}</td>
        <td class="num in">${sar(paid)}</td>
        <td class="num ${rem > 0.01 ? 'out' : ''}">${rem > 0.01 ? sar(rem) : '✔'}</td>
        <td><button class="icon-btn" data-view="${p.id}" title="عرض">👁</button><button class="icon-btn" data-del="${p.id}" title="حذف">🗑</button></td>
      </tr>`;
    }).join('') : emptyRow(8);
    $('#pFoot').innerHTML = rows.length ? `<tr><td colspan="4">الإجمالي</td><td class="num">${sar(tt)}</td><td class="num">${sar(tp)}</td><td class="num">${sar(tt - tp)}</td><td></td></tr>` : '';
    view._rows = rows;
  }

  view.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-view]');
    if (v) return showPurchase(view._rows.find((r) => String(r.id) === v.dataset.view));
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف فاتورة الشراء؟ سيتم خصم الكميات من المخزون وحذف الدفعة المرتبطة بها.', 'حذف'))) return;
      busy(del, async () => { await rpc('delete_purchase', { p_id: Number(del.dataset.del) }); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => newPurchase(ctx);
  await load();
  if (location.hash.includes('new=1')) { history.replaceState(null, '', '#/purchases'); newPurchase(ctx); }
}

function showPurchase(p) {
  const m = modal(`فاتورة شراء #${p.id}`, `
    <div class="row"><div>التاريخ: <b>${p.date}</b></div><div>المورد: <b>${esc(p.parties?.name || '—')}</b></div></div>
    <div class="table-wrap" style="margin-top:10px"><table>
      <thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th class="num">الإجمالي</th></tr></thead>
      <tbody>${p.purchase_items.map((i) => `<tr><td>${esc(materialLabel(i.materials))}</td><td class="num">${num(i.qty)} ${UNIT_LABELS[i.materials.unit]}</td><td class="num">${sar(i.unit_cost_sar)}</td><td class="num">${sar(i.total_sar)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">الإجمالي</td><td class="num">${sar(p.total_sar)}</td></tr></tfoot>
    </table></div>
    <p>المدفوع: ${p.transactions.length ? p.transactions.map((t) => money(t.amount, t.currency)).join(' + ') : 'لا شيء (آجل)'}</p>
    ${p.notes ? `<p class="muted">${esc(p.notes)}</p>` : ''}`, { footer: '<button class="btn light" data-print>طباعة</button><button class="btn light" data-close>إغلاق</button>' });
  m.el.querySelector('[data-print]').onclick = printModal;
}

export function newPurchase(ctx) {
  const mats = state.materials.filter((m) => m.active);
  const suppliers = state.parties.filter((p) => p.kind === 'supplier' && p.active);
  const m = modal('فاتورة شراء جديدة', `
    <div class="form">
      <div class="row">
        <div class="f"><label>التاريخ</label><input type="date" id="pDate" value="${today()}"></div>
        <div class="f"><label>المورد</label><div class="row" style="flex-wrap:nowrap">
          <select id="pSupplier">${options(suppliers, 'id', (s) => s.name, '', 'بدون مورد')}</select>
          <button class="btn light sm" id="pAddSup" type="button">+</button></div></div>
      </div>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>المادة</th><th>الكمية</th><th>سعر الوحدة (ر.س)</th><th>الإجمالي (ر.س)</th><th></th></tr></thead>
        <tbody id="pLines"></tbody>
      </table></div>
      <div><button class="btn light sm" id="pAddLine" type="button">+ سطر</button>
        <span class="small muted">تقدر تدخل إجمالي السطر بدل سعر الوحدة وبينحسب سعر الوحدة تلقائياً.</span></div>
      <div class="summary"><div class="muted small">إجمالي الفاتورة</div><div style="font-size:22px;font-weight:700" id="pTotal">0</div></div>
      <div class="row">
        <div class="f"><label>الدفع</label><select id="pPay"><option value="">آجل (دين للمورد)</option>${options(state.accounts.filter((a) => a.active), 'id', (a) => `من ${a.name} (${money(a.balance, a.currency)})`)}</select></div>
        <div class="f"><label>المبلغ المدفوع (بعملة الحساب)</label><input type="number" step="any" id="pPaid"></div>
      </div>
      <div class="small muted" id="pPayHint"></div>
      <div class="f"><label>ملاحظات</label><input id="pNotes"></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ الفاتورة</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const lineHtml = () => `<tr>
      <td style="min-width:220px"><select data-k="material_id">${options(mats, 'id', (x) => `${materialLabel(x)} — متوفر ${num(x.stock)} ${UNIT_LABELS[x.unit]}`, '', 'اختر مادة')}</select></td>
      <td><input type="number" step="any" data-k="qty" placeholder="الكمية"></td>
      <td><input type="number" step="any" data-k="price" placeholder="سعر الوحدة"></td>
      <td><input type="number" step="any" data-k="total" placeholder="الإجمالي"></td>
      <td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const addLine = () => b.querySelector('#pLines').insertAdjacentHTML('beforeend', lineHtml());
  addLine();
  let total = 0;
  function recalc(src) {
    total = 0;
    $$('#pLines tr', b).forEach((tr) => {
      const qty = Number(tr.querySelector('[data-k=qty]').value) || 0;
      const pr = tr.querySelector('[data-k=price]');
      const tt = tr.querySelector('[data-k=total]');
      if (src && tr.contains(src)) {
        if (src === tt && qty > 0) pr.value = round(Number(tt.value) / qty, 6);
        else tt.value = qty && pr.value ? round(qty * Number(pr.value), 4) : '';
      }
      total += Number(tt.value) || 0;
    });
    b.querySelector('#pTotal').textContent = sar(total);
    updatePaid();
  }
  let paidEdited = false;
  function updatePaid() {
    const acc = accountById(b.querySelector('#pPay').value);
    const hint = b.querySelector('#pPayHint');
    if (!acc) { b.querySelector('#pPaid').value = ''; hint.textContent = 'المبلغ كامل يتسجّل ديْن للمورد.'; return; }
    const inCur = total * rateOf(acc.currency);
    if (!paidEdited) b.querySelector('#pPaid').value = round(inCur, acc.currency.startsWith('YER') ? 0 : 2);
    hint.textContent = acc.currency === 'SAR' ? '' : `الإجمالي بعملة الحساب: ${money(inCur, acc.currency)} (بسعر الصرف الحالي)`;
  }
  b.addEventListener('input', (e) => { if (e.target.closest('#pLines')) recalc(e.target); });
  b.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); recalc(); } });
  b.querySelector('#pAddLine').onclick = addLine;
  b.querySelector('#pPay').onchange = () => { paidEdited = false; updatePaid(); };
  b.querySelector('#pPaid').oninput = () => { paidEdited = true; };
  b.querySelector('#pAddSup').onclick = async () => {
    const p = await quickParty('supplier');
    if (p) { const s = b.querySelector('#pSupplier'); s.insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.name)}</option>`); s.value = p.id; }
  };
  updatePaid();

  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const items = $$('#pLines tr', b).map((tr) => ({
      material_id: tr.querySelector('[data-k=material_id]').value,
      qty: Number(tr.querySelector('[data-k=qty]').value),
      unit_cost_sar: Number(tr.querySelector('[data-k=price]').value) || 0,
    })).filter((i) => i.material_id && i.qty > 0);
    if (!items.length) throw new Error('أضف مادة واحدة على الأقل مع الكمية');
    const acc = b.querySelector('#pPay').value;
    const supplier = b.querySelector('#pSupplier').value;
    const paid = Number(b.querySelector('#pPaid').value) || 0;
    if (!acc && !supplier) throw new Error('الشراء الآجل يحتاج مورد');
    await rpc('create_purchase', { p: {
      date: b.querySelector('#pDate').value, supplier_id: supplier, items,
      account_id: acc, paid: acc ? paid : null, notes: b.querySelector('#pNotes').value || null,
    } });
    toast('تم حفظ فاتورة الشراء وتحديث المخزون');
    m.close();
    ctx.refresh();
  });
}
