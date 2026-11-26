import { sb, q, rpc, state, sar, money, rateOf, fromSar, accountById, variantLabel, partyById, CUR_DECIMALS } from '../api.js';
import { $, $$, esc, num, round, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow, printModal } from '../ui.js';
import { quickParty } from './parties.js';

export async function render(view, ctx) {
  const f = { from: monthStart(), to: today(), customer: '' };
  view.innerHTML = `
    <div class="page-head">
      <h1>المبيعات</h1>
      <div class="actions"><button class="btn" id="bNew">+ فاتورة بيع</button></div>
    </div>
    <div class="card">
      <div class="filters">
        <div class="f"><label>العميل</label><select id="fCust">${options(state.parties.filter((p) => p.kind === 'customer'), 'id', (p) => p.name, '', 'الكل')}</select></div>
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>التاريخ</th><th>العميل</th><th>السعر</th><th class="num">الإجمالي</th><th class="num">بالسعودي</th><th class="num">التكلفة</th><th class="num">الربح</th><th class="num">المدفوع</th><th></th></tr></thead>
        <tbody id="sBody"></tbody><tfoot id="sFoot"></tfoot>
      </table></div>
    </div>`;

  async function load() {
    let qr = sb.from('sales').select('*, parties(name), transactions(amount, currency, amount_sar)')
      .gte('date', f.from).lte('date', f.to).order('date', { ascending: false }).order('id', { ascending: false });
    if (f.customer) qr = qr.eq('customer_id', f.customer);
    const rows = await q(qr);
    let tS = 0, tC = 0;
    $('#sBody').innerHTML = rows.length ? rows.map((s) => {
      const paid = s.transactions.reduce((a, t) => a + Number(t.amount), 0);
      const rem = Number(s.total) - paid;
      const profit = Number(s.total_sar) - Number(s.cost_sar);
      tS += Number(s.total_sar); tC += Number(s.cost_sar);
      return `<tr>
        <td>${s.id}</td><td>${s.date}</td><td>${esc(s.parties?.name || 'عميل نقدي')}</td>
        <td><span class="badge ${s.price_type === 'agent' ? 'black' : ''}">${s.price_type === 'agent' ? 'وكلاء' : 'رسمي'}</span></td>
        <td class="num">${money(s.total, s.currency)}</td>
        <td class="num">${sar(s.total_sar)}</td>
        <td class="num muted">${sar(s.cost_sar)}</td>
        <td class="num ${profit < 0 ? 'out' : 'in'}">${sar(profit)}</td>
        <td class="num">${rem > 0.009 ? `<span class="out">باقي ${money(rem, s.currency)}</span>` : '<span class="in">✔</span>'}</td>
        <td><button class="icon-btn" data-view="${s.id}" title="الفاتورة">🧾</button><button class="icon-btn" data-del="${s.id}" title="حذف">🗑</button></td>
      </tr>`;
    }).join('') : emptyRow(10);
    $('#sFoot').innerHTML = rows.length ? `<tr><td colspan="5">الإجمالي (${rows.length} فاتورة)</td><td class="num">${sar(tS)}</td><td class="num">${sar(tC)}</td><td class="num">${sar(tS - tC)}</td><td colspan="2"></td></tr>` : '';
  }
  view.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-view]');
    if (v) return showInvoice(Number(v.dataset.view));
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف الفاتورة؟ سترجع الكميات للمخزون (لنفس الدفعات) وتنحذف الدفعة المحصّلة.', 'حذف'))) return;
      busy(del, async () => { await rpc('delete_sale', { p_id: Number(del.dataset.del) }); toast('تم حذف الفاتورة'); ctx.refresh(); });
    }
  });
  $('#fCust').onchange = (e) => { f.customer = e.target.value; load(); };
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => newSale(ctx);
  await load();
  if (location.hash.includes('new=1')) { history.replaceState(null, '', '#/sales'); newSale(ctx); }
}

export async function showInvoice(id) {
  const s = await q(sb.from('sales').select('*, parties(name, phone), sale_items(*, variants(size_ml, products(name)), sale_lots(qty, unit_cost_sar, batch_items(batches(code)))), transactions(amount, currency, account_id)').eq('id', id).single());
  const paid = s.transactions.reduce((a, t) => a + Number(t.amount), 0);
  const m = modal(`فاتورة بيع #${s.id}`, `
    <div class="invoice-head">
      <div><h2 style="margin:0">فاتورة بيع</h2><div>رقم: ${s.id}</div><div class="small">التاريخ: ${s.date}</div></div>
      <img src="assets/logo.jpg" alt="تش">
    </div>
    <div class="row" style="margin-bottom:10px">
      <div>العميل: <b>${esc(s.parties?.name || 'عميل نقدي')}</b> ${s.parties?.phone ? esc(s.parties.phone) : ''}</div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead>
      <tbody>${s.sale_items.map((i) => `<tr><td>${esc(i.variants.products.name)} — ${num(i.variants.size_ml)} مل</td>
        <td class="num">${num(i.qty)}</td><td class="num">${money(i.unit_price, s.currency)}</td><td class="num">${money(i.total, s.currency)}</td></tr>`).join('')}</tbody>
      <tfoot>
        ${Number(s.discount) ? `<tr><td colspan="3">المجموع</td><td class="num">${money(s.subtotal, s.currency)}</td></tr><tr><td colspan="3">الخصم</td><td class="num">− ${money(s.discount, s.currency)}</td></tr>` : ''}
        <tr><td colspan="3">الإجمالي</td><td class="num">${money(s.total, s.currency)}</td></tr>
        <tr><td colspan="3">المدفوع</td><td class="num">${money(paid, s.currency)}</td></tr>
        ${s.total - paid > 0.009 ? `<tr><td colspan="3">المتبقي</td><td class="num">${money(s.total - paid, s.currency)}</td></tr>` : ''}
      </tfoot>
    </table></div>
    ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
    <div class="no-print card" style="margin-top:12px">
      <b>تفاصيل داخلية (ما تنطبع):</b>
      <div class="small">التكلفة: ${sar(s.cost_sar)} — الربح: ${sar(s.total_sar - s.cost_sar)} — سعر الصرف: ${num(s.rate, 4)}</div>
      <div class="small">الدفعات المسحوب منها: ${s.sale_items.map((i) => i.sale_lots.map((l) => `${l.batch_items?.batches?.code} (${num(l.qty)} × ${sar(l.unit_cost_sar)})`).join('، ')).join(' | ')}</div>
    </div>
    <p class="small muted" style="text-align:center">شكراً لتسوقكم من تش للعطور</p>`,
  { footer: '<button class="btn" data-print>طباعة</button><button class="btn light" data-close>إغلاق</button>' });
  m.el.querySelector('[data-print]').onclick = printModal;
}

function newSale(ctx) {
  const customers = state.parties.filter((p) => p.kind === 'customer' && p.active);
  const vars = state.variants.filter((v) => v.active);
  const m = modal('فاتورة بيع جديدة', `
    <div class="form">
      <div class="row">
        <div class="f"><label>التاريخ</label><input type="date" id="sDate" value="${today()}"></div>
        <div class="f"><label>العميل</label><div class="row" style="flex-wrap:nowrap">
          <select id="sCust">${options(customers, 'id', (c) => `${c.name}${c.customer_type === 'agent' ? ' (وكيل)' : ''}`, '', 'عميل نقدي')}</select>
          <button class="btn light sm" id="sAddCust" type="button">+</button></div></div>
      </div>
      <div class="row">
        <div class="f"><label>نوع السعر</label><select id="sType"><option value="official">السعر الرسمي</option><option value="agent">سعر الوكلاء</option></select></div>
        <div class="f"><label>عملة الفاتورة</label><select id="sCur">${options(state.currencies, 'code', (c) => c.name, 'SAR')}</select></div>
      </div>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الحبة</th><th class="num">الإجمالي</th><th></th></tr></thead>
        <tbody id="sLines"></tbody>
      </table></div>
      <div><button class="btn light sm" id="sAddLine" type="button">+ صنف</button></div>
      <div class="row">
        <div class="f"><label>خصم (بعملة الفاتورة)</label><input type="number" step="any" id="sDisc" value="0"></div>
        <div class="f"><label>الإجمالي</label><div id="sTotal" style="font-size:20px;font-weight:700">0</div></div>
      </div>
      <div class="row">
        <div class="f"><label>استلام المبلغ في</label><select id="sAcc"></select></div>
        <div class="f"><label>المبلغ المستلم</label><input type="number" step="any" id="sPaid"></div>
      </div>
      <div class="small muted" id="sHint"></div>
      <div class="f"><label>ملاحظات</label><input id="sNotes"></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ الفاتورة</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const cur = () => b.querySelector('#sCur').value;
  const dec = () => CUR_DECIMALS[cur()] ?? 2;
  const lineHtml = () => `<tr>
    <td style="min-width:260px"><select data-k="variant_id">${options(vars, 'id', (v) => `${variantLabel(v)} — متوفر ${num(v.qty)}`, '', 'اختر الصنف')}</select></td>
    <td><input type="number" step="1" min="1" data-k="qty" value="1"></td>
    <td><input type="number" step="any" data-k="price"></td>
    <td class="num" data-total></td>
    <td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const priceFor = (vid) => {
    const v = vars.find((x) => String(x.id) === String(vid));
    if (!v) return '';
    const p = b.querySelector('#sType').value === 'agent' ? v.price_agent : v.price_official;
    return round(fromSar(p, cur()), dec());
  };
  function fillAccounts() {
    const accs = state.accounts.filter((a) => a.active && a.currency === cur());
    b.querySelector('#sAcc').innerHTML = `<option value="">آجل (دين على العميل)</option>` +
      accs.map((a, i) => `<option value="${a.id}" ${i === 0 ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  }
  let total = 0, paidEdited = false;
  function recalc() {
    let sub = 0;
    $$('#sLines tr', b).forEach((tr) => {
      const t = (Number(tr.querySelector('[data-k=qty]').value) || 0) * (Number(tr.querySelector('[data-k=price]').value) || 0);
      tr.querySelector('[data-total]').textContent = t ? money(t, cur()) : '';
      sub += t;
    });
    total = sub - (Number(b.querySelector('#sDisc').value) || 0);
    b.querySelector('#sTotal').textContent = money(total, cur()) + (cur() !== 'SAR' ? ` ≈ ${sar(total / rateOf(cur()))}` : '');
    const acc = b.querySelector('#sAcc').value;
    if (!paidEdited) b.querySelector('#sPaid').value = acc ? round(total, dec()) : '';
    const paid = Number(b.querySelector('#sPaid').value) || 0;
    b.querySelector('#sHint').textContent = !acc ? 'المبلغ كامل يتسجّل دين على العميل.' : paid < total - 0.009 ? `المتبقي ${money(total - paid, cur())} يتسجّل دين على العميل.` : '';
  }
  function repriceAll() {
    $$('#sLines tr', b).forEach((tr) => { tr.querySelector('[data-k=price]').value = priceFor(tr.querySelector('[data-k=variant_id]').value); });
    recalc();
  }
  b.querySelector('#sAddLine').onclick = () => { b.querySelector('#sLines').insertAdjacentHTML('beforeend', lineHtml()); };
  b.querySelector('#sLines').insertAdjacentHTML('beforeend', lineHtml());
  b.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); recalc(); } });
  b.addEventListener('change', (e) => {
    if (e.target.matches('[data-k=variant_id]')) e.target.closest('tr').querySelector('[data-k=price]').value = priceFor(e.target.value);
    if (e.target.id === 'sCust') {
      const c = partyById(e.target.value);
      b.querySelector('#sType').value = c?.customer_type === 'agent' ? 'agent' : 'official';
      repriceAll();
    }
    if (e.target.id === 'sType') repriceAll();
    if (e.target.id === 'sCur') { fillAccounts(); paidEdited = false; repriceAll(); }
    if (e.target.id === 'sAcc') paidEdited = false;
    recalc();
  });
  b.addEventListener('input', (e) => { if (e.target.id === 'sPaid') paidEdited = true; recalc(); });
  b.querySelector('#sAddCust').onclick = async () => {
    const p = await quickParty('customer');
    if (p) {
      const s = b.querySelector('#sCust');
      s.insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.name)}</option>`);
      s.value = p.id;
      b.querySelector('#sType').value = p.customer_type === 'agent' ? 'agent' : 'official';
      repriceAll();
    }
  };
  fillAccounts();
  recalc();

  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const items = $$('#sLines tr', b).map((tr) => ({
      variant_id: tr.querySelector('[data-k=variant_id]').value,
      qty: Number(tr.querySelector('[data-k=qty]').value),
      unit_price: Number(tr.querySelector('[data-k=price]').value) || 0,
    })).filter((i) => i.variant_id && i.qty > 0);
    if (!items.length) throw new Error('أضف صنف واحد على الأقل');
    const customer = b.querySelector('#sCust').value;
    const acc = b.querySelector('#sAcc').value;
    const paid = Number(b.querySelector('#sPaid').value) || 0;
    if (!customer && (!acc || paid < total - 0.009)) throw new Error('البيع الآجل يحتاج تحديد العميل');
    const id = await rpc('create_sale', { p: {
      date: b.querySelector('#sDate').value, customer_id: customer, price_type: b.querySelector('#sType').value,
      currency: cur(), items, discount: Number(b.querySelector('#sDisc').value) || 0,
      account_id: acc, paid: acc ? paid : null, notes: b.querySelector('#sNotes').value || null,
    } });
    toast('تم حفظ الفاتورة ✔');
    m.close();
    ctx.refresh();
    setTimeout(() => showInvoice(id), 400);
  });
}
