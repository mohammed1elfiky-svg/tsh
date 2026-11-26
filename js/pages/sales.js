import { sb, q, rpc, state, sar, money, rateOf, fromSar, accountById, variantLabel, partyById, CUR_DECIMALS,
  CONTACT_METHODS, DELIVERY_MODES, matchParty, waLink } from '../api.js';
import { $, $$, esc, num, round, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow, printModal } from '../ui.js';

export async function render(view, ctx) {
  const f = { from: monthStart(), to: today(), search: '' };
  view.innerHTML = `
    <div class="page-head">
      <h1>المبيعات</h1>
      <div class="actions"><button class="btn" id="bNew">+ فاتورة بيع</button></div>
    </div>
    <div class="card">
      <div class="filters">
        <div class="f"><label>بحث (عميل / رقم / حساب)</label><input id="fSearch"></div>
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>التاريخ</th><th>العميل</th><th>التوصيل</th><th class="num">الإجمالي</th><th class="num">بالسعودي</th><th class="num">الربح</th><th class="num">المدفوع</th><th></th></tr></thead>
        <tbody id="sBody"></tbody><tfoot id="sFoot"></tfoot>
      </table></div>
    </div>`;

  let rows = [];
  async function load() {
    rows = await q(sb.from('sales').select('*, parties(name, phone, contact_handle), transactions(amount, currency, amount_sar, kind), sale_returns(total, total_sar, cost_sar)')
      .gte('date', f.from).lte('date', f.to).order('date', { ascending: false }).order('id', { ascending: false }));
    draw();
  }
  function draw() {
    const list = rows.filter((s) => !f.search || String(s.id) === f.search || (s.parties && matchParty(s.parties, f.search)));
    let tS = 0, tP = 0;
    $('#sBody').innerHTML = list.length ? list.map((s) => {
      const paid = s.transactions.filter((t) => t.kind === 'sale_receipt').reduce((a, t) => a + Number(t.amount), 0);
      const retSar = s.sale_returns.reduce((a, r) => a + Number(r.total_sar), 0);
      const retCost = s.sale_returns.reduce((a, r) => a + Number(r.cost_sar), 0);
      const fee = s.delivery_mode === 'prepaid' ? Number(s.delivery_fee) / Number(s.rate) : 0;
      const profit = Number(s.total_sar) - fee - Number(s.cost_sar) - retSar + retCost;
      const rem = Number(s.total) - paid;
      tS += Number(s.total_sar) - retSar; tP += profit;
      return `<tr>
        <td>${s.id}</td><td>${s.date}</td>
        <td>${esc(s.parties?.name || 'عميل نقدي')} ${s.price_type === 'agent' ? '<span class="badge black">وكيل</span>' : ''}
          ${s.sale_returns.length ? '<span class="badge red">مرتجع</span>' : ''}</td>
        <td class="small">${s.delivery_mode !== 'none' ? esc(DELIVERY_MODES[s.delivery_mode]) : ''}</td>
        <td class="num">${money(s.total, s.currency)}</td>
        <td class="num">${sar(s.total_sar)}</td>
        <td class="num ${profit < 0 ? 'out' : 'in'}">${sar(profit)}</td>
        <td class="num">${rem > 0.009 ? `<span class="out">باقي ${money(rem, s.currency)}</span>` : '<span class="in">✔</span>'}</td>
        <td><button class="icon-btn" data-view="${s.id}" title="الفاتورة">🧾</button><button class="icon-btn" data-del="${s.id}" title="حذف">🗑</button></td>
      </tr>`;
    }).join('') : emptyRow(9);
    $('#sFoot').innerHTML = list.length ? `<tr><td colspan="5">الإجمالي (${list.length} فاتورة) بعد المرتجعات</td><td class="num">${sar(tS)}</td><td class="num">${sar(tP)}</td><td colspan="2"></td></tr>` : '';
  }
  view.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-view]');
    if (v) return showInvoice(Number(v.dataset.view), ctx);
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف الفاتورة؟ سترجع الكميات للمخزون وتنحذف المبالغ المحصّلة والمرتجعات المرتبطة بها.', 'حذف'))) return;
      busy(del, async () => { await rpc('delete_sale', { p_id: Number(del.dataset.del) }); toast('تم حذف الفاتورة'); ctx.refresh(); });
    }
  });
  $('#fSearch').oninput = (e) => { f.search = e.target.value.trim(); draw(); };
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => newSale(ctx);
  await load();
  if (location.hash.includes('new=1')) { history.replaceState(null, '', '#/sales'); newSale(ctx); }
}

// ============ عرض الفاتورة ============
export async function showInvoice(id, ctx) {
  const s = await q(sb.from('sales').select(`*, parties(id, name, phone, contact_method, contact_handle, city, address),
    sale_items(*, variants(size_ml, products(name)), sale_lots(qty, unit_cost_sar, batch_items(batches(code))), sale_return_items(qty)),
    transactions(amount, currency, account_id, kind), sale_returns(id, date, total, notes)`).eq('id', id).single());
  const paid = s.transactions.filter((t) => t.kind === 'sale_receipt').reduce((a, t) => a + Number(t.amount), 0);
  const c = s.parties;
  const m = modal(`فاتورة بيع #${s.id}`, `
    <div class="invoice-head">
      <div><h2 style="margin:0">فاتورة بيع</h2><div>رقم: ${s.id}</div><div class="small">التاريخ: ${s.date}</div></div>
      <img src="assets/logo.jpg" alt="تش">
    </div>
    <div style="margin-bottom:10px;line-height:1.9">
      <div>العميل: <b>${esc(c?.name || 'عميل نقدي')}</b> ${c?.phone ? '— ' + esc(c.phone) : ''}</div>
      ${s.contact ? `<div class="small">${esc(s.contact)}</div>` : ''}
      ${s.address ? `<div class="small">العنوان: ${esc(s.address)}</div>` : ''}
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead>
      <tbody>${s.sale_items.map((i) => `<tr><td>${esc(i.variants.products.name)} — ${num(i.variants.size_ml)} مل</td>
        <td class="num">${num(i.qty)}</td><td class="num">${money(i.unit_price, s.currency)}</td><td class="num">${money(i.total, s.currency)}</td></tr>`).join('')}</tbody>
      <tfoot>
        ${Number(s.discount) || s.delivery_mode === 'prepaid' ? `<tr><td colspan="3">المجموع</td><td class="num">${money(s.subtotal, s.currency)}</td></tr>` : ''}
        ${Number(s.discount) ? `<tr><td colspan="3">الخصم</td><td class="num">− ${money(s.discount, s.currency)}</td></tr>` : ''}
        ${s.delivery_mode === 'prepaid' ? `<tr><td colspan="3">رسوم التوصيل</td><td class="num">${money(s.delivery_fee, s.currency)}</td></tr>` : ''}
        <tr><td colspan="3">الإجمالي</td><td class="num">${money(s.total, s.currency)}</td></tr>
        <tr><td colspan="3">المدفوع</td><td class="num">${money(paid, s.currency)}</td></tr>
        ${s.total - paid > 0.009 ? `<tr><td colspan="3">المتبقي</td><td class="num">${money(s.total - paid, s.currency)}</td></tr>` : ''}
      </tfoot>
    </table></div>
    ${s.delivery_mode === 'on_delivery' ? `<p><b>التوصيل:</b> يدفعه العميل للمندوب عند الاستلام${Number(s.delivery_fee) ? ` (${money(s.delivery_fee, s.currency)})` : ''}</p>` : ''}
    ${s.delivery_mode === 'free' ? '<p><b>التوصيل:</b> مجاني 🎁</p>' : ''}
    ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
    ${s.sale_returns.length ? `<div class="card"><b>المرتجعات:</b>${s.sale_returns.map((r) => `<div class="row" style="justify-content:space-between">
      <span>${r.date} — ${money(r.total, s.currency)} ${esc(r.notes || '')}</span><button class="btn danger sm no-print" data-delret="${r.id}">حذف المرتجع</button></div>`).join('')}</div>` : ''}
    <div class="no-print card" style="margin-top:12px">
      <b>تفاصيل داخلية (ما تنطبع):</b>
      <div class="small">التكلفة: ${sar(s.cost_sar)} — سعر الصرف: ${num(s.rate, 4)}</div>
      <div class="small">الدفعات: ${s.sale_items.map((i) => i.sale_lots.map((l) => `${esc(l.batch_items?.batches?.code)} (${num(l.qty)} × ${sar(l.unit_cost_sar)})`).join('، ')).join(' | ')}</div>
    </div>
    <p class="small muted" style="text-align:center">شكراً لتسوقكم من تش للعطور 🖤</p>`,
  { footer: `<button class="btn" data-print>طباعة / PDF</button>
    ${c?.phone ? '<button class="btn light" data-wa>واتساب للعميل</button>' : '<button class="btn light" data-wa>نص للواتساب</button>'}
    <button class="btn light" data-ret>مرتجع</button><button class="btn light" data-close>إغلاق</button>` });
  m.el.querySelector('[data-print]').onclick = printModal;
  m.el.querySelector('[data-wa]').onclick = () => {
    const lines = [
      `🖤 تش للعطور — فاتورة رقم ${s.id}`, `التاريخ: ${s.date}`, c?.name ? `العميل: ${c.name}` : '', '',
      ...s.sale_items.map((i) => `• ${i.variants.products.name} ${num(i.variants.size_ml)} مل × ${num(i.qty)} = ${money(i.total, s.currency)}`),
      '', Number(s.discount) ? `الخصم: ${money(s.discount, s.currency)}` : '',
      s.delivery_mode === 'prepaid' ? `التوصيل: ${money(s.delivery_fee, s.currency)}` : '',
      s.delivery_mode === 'on_delivery' ? `التوصيل: يُدفع للمندوب عند الاستلام${Number(s.delivery_fee) ? ` (${money(s.delivery_fee, s.currency)})` : ''}` : '',
      s.delivery_mode === 'free' ? 'التوصيل: مجاني 🎁' : '',
      `الإجمالي: ${money(s.total, s.currency)}`,
      s.total - paid > 0.009 ? `المتبقي: ${money(s.total - paid, s.currency)}` : 'تم الدفع ✔',
      '', 'شكراً لتسوقكم من تش 🖤',
    ].filter((x, i, a) => x !== '' || a[i - 1] !== '');
    window.open(waLink(c?.phone || '', lines.join('\n')), '_blank');
  };
  m.el.querySelector('[data-ret]').onclick = () => { m.close(); returnDlg(s, ctx); };
  m.el.querySelectorAll('[data-delret]').forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg('حذف المرتجع؟ الكمية تنخصم من المخزون مرة ثانية والمبلغ المردود ينحذف.', 'حذف'))) return;
    busy(b, async () => { await rpc('delete_return', { p_id: Number(b.dataset.delret) }); toast('تم حذف المرتجع'); m.close(); ctx?.refresh(); });
  });
}

// ============ المرتجع ============
function returnDlg(s, ctx) {
  const factor = Number(s.subtotal) > 0 ? (Number(s.subtotal) - Number(s.discount)) / Number(s.subtotal) : 1;
  const items = s.sale_items.map((i) => ({ ...i, returned: i.sale_return_items.reduce((a, r) => a + Number(r.qty), 0) }));
  const m = modal(`مرتجع من فاتورة #${s.id}`, `
    <div class="form">
      <div class="f" style="max-width:200px"><label>التاريخ</label><input type="date" id="rDate" value="${today()}"></div>
      <table class="lines"><thead><tr><th>الصنف</th><th class="num">المباع</th><th class="num">مرتجع سابقاً</th><th>الكمية المرتجعة</th></tr></thead>
      <tbody>${items.map((i) => `<tr><td>${esc(i.variants.products.name)} ${num(i.variants.size_ml)} مل</td><td class="num">${num(i.qty)}</td>
        <td class="num">${num(i.returned)}</td><td><input type="number" min="0" max="${i.qty - i.returned}" step="1" data-ri="${i.id}" data-price="${i.unit_price}" placeholder="0"></td></tr>`).join('')}</tbody></table>
      <div>قيمة المرتجع: <b id="rVal">0</b> <span class="small muted">(بعد خصم الفاتورة إن وجد)</span></div>
      <div class="row">
        <div class="f"><label>رد المبلغ من</label><select id="rAcc"><option value="">بدون رد مبلغ (يخصم من دين العميل)</option>${options(state.accounts.filter((a) => a.active), 'id', (a) => a.name)}</select></div>
        <div class="f"><label>المبلغ المردود (بعملة الحساب)</label><input type="number" step="any" id="rRefund"></div>
      </div>
      <div class="f"><label>ملاحظات / السبب</label><input id="rNotes"></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ المرتجع</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  let val = 0, edited = false;
  const recalc = () => {
    val = $$('[data-ri]', b).reduce((a, i) => a + (Number(i.value) || 0) * Number(i.dataset.price) * factor, 0);
    b.querySelector('#rVal').textContent = money(val, s.currency);
    const acc = accountById(b.querySelector('#rAcc').value);
    if (!edited) b.querySelector('#rRefund').value = acc ? round(val / Number(s.rate) * rateOf(acc.currency), acc.currency.startsWith('YER') ? 0 : 2) : '';
  };
  b.addEventListener('input', (e) => { if (e.target.id === 'rRefund') edited = true; recalc(); });
  b.addEventListener('change', (e) => { if (e.target.id === 'rAcc') edited = false; recalc(); });
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const its = $$('[data-ri]', b).map((i) => ({ sale_item_id: Number(i.dataset.ri), qty: Number(i.value) || 0 })).filter((i) => i.qty > 0);
    if (!its.length) throw new Error('حدد كمية مرتجعة');
    const acc = b.querySelector('#rAcc').value;
    await rpc('create_return', { p: { sale_id: s.id, date: b.querySelector('#rDate').value, items: its,
      account_id: acc, refund: acc ? Number(b.querySelector('#rRefund').value) || 0 : null, notes: b.querySelector('#rNotes').value || null } });
    toast('تم حفظ المرتجع ورجعت الكمية للمخزون');
    m.close();
    ctx?.refresh();
  });
}

// ============ فاتورة جديدة ============
function newSale(ctx) {
  const customers = state.parties.filter((p) => p.kind === 'customer' && p.active);
  const vars = state.variants.filter((v) => v.active);
  const m = modal('فاتورة بيع جديدة', `
    <div class="form">
      <div class="row">
        <div class="f" style="max-width:180px"><label>التاريخ</label><input type="date" id="sDate" value="${today()}"></div>
        <div class="f" style="position:relative"><label>العميل — ابحث بالاسم أو الرقم أو حساب انستا/فيس</label>
          <input id="cSearch" placeholder="اكتب للبحث أو اسم عميل جديد" autocomplete="off">
          <div id="cSug" class="card" style="display:none;position:absolute;top:100%;left:0;right:0;z-index:5;padding:4px;max-height:240px;overflow:auto"></div>
        </div>
      </div>
      <div id="cBox" class="card" style="margin:0;background:#fafaf8">
        <div class="row" style="justify-content:space-between;margin-bottom:6px"><b id="cTitle">عميل جديد</b>
          <button type="button" class="btn ghost sm" id="cClear">مسح / عميل آخر</button></div>
        <div class="row">
          <div class="f"><label>الاسم</label><input id="cName"></div>
          <div class="f"><label>الجوال</label><input id="cPhone" inputmode="tel"></div>
          <div class="f"><label>النوع</label><select id="cType"><option value="retail">عادي</option><option value="agent">وكيل</option></select></div>
        </div>
        <div class="row">
          <div class="f"><label>طريقة التواصل</label><select id="cMethod"><option value="">—</option>${Object.entries(CONTACT_METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="f"><label>اسم الحساب</label><input id="cHandle" placeholder="@username"></div>
        </div>
        <div class="row">
          <div class="f"><label>المدينة</label><input id="cCity"></div>
          <div class="f"><label>العنوان</label><input id="cAddr"></div>
        </div>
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
      <div class="f" style="max-width:220px"><label>خصم (بعملة الفاتورة)</label><input type="number" step="any" id="sDisc" value="0"></div>

      <div class="card" style="margin:0">
        <b>🚚 التوصيل</b>
        <div class="row">
          <div class="f"><label>طريقة التوصيل</label><select id="dMode">${Object.entries(DELIVERY_MODES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="f" id="dFeeF" style="display:none"><label id="dFeeL">رسوم التوصيل (بعملة الفاتورة)</label><input type="number" step="any" id="dFee"></div>
        </div>
        <div class="row" id="dCourier" style="display:none">
          <div class="f"><label>دفعت للمندوب من (اختياري)</label><select id="dAcc"><option value="">لم أدفع بعد / لا يوجد</option>${options(state.accounts.filter((a) => a.active), 'id', (a) => a.name)}</select></div>
          <div class="f"><label>المبلغ المدفوع للمندوب</label><input type="number" step="any" id="dAmt"></div>
        </div>
        <div class="small muted" id="dHint"></div>
      </div>

      <div class="summary"><div class="small muted">إجمالي الفاتورة</div><div id="sTotal" style="font-size:22px;font-weight:700">0</div></div>
      <div class="row">
        <div class="f"><label>استلام المبلغ في</label><select id="sAcc"></select></div>
        <div class="f"><label>المبلغ المستلم</label><input type="number" step="any" id="sPaid"></div>
      </div>
      <div class="small muted" id="sHint"></div>
      <div class="f"><label>ملاحظات</label><input id="sNotes"></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ الفاتورة</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const $b = (sel) => b.querySelector(sel);
  const cur = () => $b('#sCur').value;
  const dec = () => CUR_DECIMALS[cur()] ?? 2;
  let customer = null;

  // ---- العميل ----
  const fillCustomer = (c) => {
    customer = c;
    $b('#cTitle').textContent = c ? `عميل مسجّل — ${num(c.orders_count || 0)} طلب سابق${c.last_order ? ' (آخر طلب ' + c.last_order + ')' : ''}` : 'عميل جديد';
    $b('#cName').value = c?.name || $b('#cSearch').value;
    $b('#cPhone').value = c?.phone || '';
    $b('#cType').value = c?.customer_type === 'agent' ? 'agent' : 'retail';
    $b('#cMethod').value = c?.contact_method || '';
    $b('#cHandle').value = c?.contact_handle || '';
    $b('#cCity').value = c?.city || '';
    $b('#cAddr').value = c?.address || '';
    $b('#sType').value = c?.customer_type === 'agent' ? 'agent' : 'official';
    repriceAll();
  };
  $b('#cSearch').addEventListener('input', () => {
    const s = $b('#cSearch').value.trim();
    const sug = $b('#cSug');
    if (!s) { sug.style.display = 'none'; return; }
    const found = customers.filter((c) => matchParty(c, s)).slice(0, 8);
    sug.innerHTML = found.map((c) => `<div class="icon-btn" style="display:block;text-align:right;padding:8px" data-pick="${c.id}">
      <b>${esc(c.name)}</b> <span class="small muted">${esc(c.phone || '')} ${c.contact_handle ? '@' + esc(c.contact_handle) : ''} ${esc(c.city || '')}</span></div>`).join('')
      + `<div class="icon-btn" style="display:block;text-align:right;padding:8px" data-pick="new">➕ عميل جديد: <b>${esc(s)}</b></div>`;
    sug.style.display = '';
  });
  $b('#cSug').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pick]');
    if (!p) return;
    fillCustomer(p.dataset.pick === 'new' ? null : customers.find((c) => String(c.id) === p.dataset.pick));
    if (p.dataset.pick === 'new') {
      // تخمين: لو كتب رقم أو @حساب
      const s = $b('#cSearch').value.trim();
      if (/^[\d+\s]{6,}$/.test(s)) { $b('#cPhone').value = s; $b('#cName').value = ''; }
      else if (s.startsWith('@')) { $b('#cHandle').value = s.slice(1); $b('#cName').value = ''; }
    }
    $b('#cSug').style.display = 'none';
  });
  $b('#cClear').onclick = () => { $b('#cSearch').value = ''; fillCustomer(null); $b('#cName').value = ''; };

  // ---- الأصناف ----
  const lineHtml = () => `<tr>
    <td style="min-width:260px"><select data-k="variant_id">${options(vars, 'id', (v) => `${variantLabel(v)} — جاهز ${num(v.qty)}${Number(v.aging_qty) ? ` (+${num(v.aging_qty)} تعتيق)` : ''}`, '', 'اختر الصنف')}</select></td>
    <td><input type="number" step="1" min="1" data-k="qty" value="1"></td>
    <td><input type="number" step="any" data-k="price"></td>
    <td class="num" data-total></td>
    <td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const priceFor = (vid) => {
    const v = vars.find((x) => String(x.id) === String(vid));
    if (!v) return '';
    return round(fromSar($b('#sType').value === 'agent' ? v.price_agent : v.price_official, cur()), dec());
  };
  function repriceAll() {
    $$('#sLines tr', b).forEach((tr) => { tr.querySelector('[data-k=price]').value = priceFor(tr.querySelector('[data-k=variant_id]').value); });
    recalc();
  }
  function fillAccounts() {
    const accs = state.accounts.filter((a) => a.active && a.currency === cur());
    $b('#sAcc').innerHTML = `<option value="">آجل (دين على العميل)</option>` + accs.map((a, i) => `<option value="${a.id}" ${i === 0 ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  }

  // ---- التوصيل ----
  function deliveryUi() {
    const mode = $b('#dMode').value;
    $b('#dFeeF').style.display = mode === 'prepaid' || mode === 'on_delivery' ? '' : 'none';
    $b('#dCourier').style.display = mode === 'prepaid' || mode === 'free' ? '' : 'none';
    $b('#dFeeL').textContent = mode === 'prepaid' ? 'رسوم التوصيل المحوّلة (تنضاف للفاتورة)' : 'رسوم التوصيل (للعلم فقط)';
    $b('#dHint').textContent = {
      none: '',
      prepaid: 'الرسوم تنضاف لإجمالي الفاتورة. لو دفعت للمندوب سجّلها تحت عشان تنحسب مصروف توصيل.',
      on_delivery: 'العميل يدفع للمندوب مباشرة — ما تدخل حساباتك.',
      free: 'التوصيل على حسابك — سجّل كم دفعت للمندوب وينحسب «مصروف توصيل مجاني».',
    }[mode];
  }

  let total = 0, paidEdited = false;
  function recalc() {
    let sub = 0;
    $$('#sLines tr', b).forEach((tr) => {
      const t = (Number(tr.querySelector('[data-k=qty]').value) || 0) * (Number(tr.querySelector('[data-k=price]').value) || 0);
      tr.querySelector('[data-total]').textContent = t ? money(t, cur()) : '';
      sub += t;
    });
    const fee = $b('#dMode').value === 'prepaid' ? Number($b('#dFee').value) || 0 : 0;
    total = sub - (Number($b('#sDisc').value) || 0) + fee;
    $b('#sTotal').textContent = money(total, cur()) + (cur() !== 'SAR' ? ` ≈ ${sar(total / rateOf(cur()))}` : '');
    const acc = $b('#sAcc').value;
    if (!paidEdited) $b('#sPaid').value = acc ? round(total, dec()) : '';
    const paid = Number($b('#sPaid').value) || 0;
    $b('#sHint').textContent = !acc ? 'المبلغ كامل يتسجّل دين على العميل.' : paid < total - 0.009 ? `المتبقي ${money(total - paid, cur())} يتسجّل دين على العميل.` : '';
  }

  $b('#sAddLine').onclick = () => $b('#sLines').insertAdjacentHTML('beforeend', lineHtml());
  $b('#sLines').insertAdjacentHTML('beforeend', lineHtml());
  b.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); recalc(); } });
  b.addEventListener('change', (e) => {
    if (e.target.matches('[data-k=variant_id]')) e.target.closest('tr').querySelector('[data-k=price]').value = priceFor(e.target.value);
    if (e.target.id === 'sType' || e.target.id === 'cType') { if (e.target.id === 'cType') $b('#sType').value = e.target.value === 'agent' ? 'agent' : 'official'; repriceAll(); }
    if (e.target.id === 'sCur') { fillAccounts(); paidEdited = false; repriceAll(); }
    if (e.target.id === 'sAcc') paidEdited = false;
    if (e.target.id === 'dMode') deliveryUi();
    recalc();
  });
  b.addEventListener('input', (e) => { if (e.target.id === 'sPaid') paidEdited = true; if (e.target.id !== 'cSearch') recalc(); });
  fillAccounts();
  deliveryUi();
  recalc();

  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const items = $$('#sLines tr', b).map((tr) => ({
      variant_id: tr.querySelector('[data-k=variant_id]').value,
      qty: Number(tr.querySelector('[data-k=qty]').value),
      unit_price: Number(tr.querySelector('[data-k=price]').value) || 0,
    })).filter((i) => i.variant_id && i.qty > 0);
    if (!items.length) throw new Error('أضف صنف واحد على الأقل');
    const acc = $b('#sAcc').value;
    const paid = Number($b('#sPaid').value) || 0;
    const mode = $b('#dMode').value;

    // حفظ / تحديث بيانات العميل
    const cd = {
      name: $b('#cName').value.trim(), phone: $b('#cPhone').value.trim() || null, customer_type: $b('#cType').value,
      contact_method: $b('#cMethod').value || null, contact_handle: $b('#cHandle').value.trim().replace(/^@/, '') || null,
      city: $b('#cCity').value.trim() || null, address: $b('#cAddr').value.trim() || null,
    };
    let customerId = customer?.id || null;
    if (!customerId && cd.name) {
      const [row] = await q(sb.from('parties').insert({ ...cd, kind: 'customer', active: true }).select('id'));
      customerId = row.id;
    } else if (customerId) {
      const changed = Object.keys(cd).some((k) => (cd[k] || null) !== (customer[k] || null));
      if (changed) await q(sb.from('parties').update(cd).eq('id', customerId));
    }
    if (!customerId && (!acc || paid < total - 0.009)) throw new Error('البيع الآجل يحتاج اسم العميل');

    const contact = cd.contact_method ? `${CONTACT_METHODS[cd.contact_method]}${cd.contact_handle ? ': @' + cd.contact_handle : ''}` : '';
    const address = [cd.city, cd.address].filter(Boolean).join(' — ');
    const id = await rpc('create_sale', { p: {
      date: $b('#sDate').value, customer_id: customerId || '', price_type: $b('#sType').value,
      currency: cur(), items, discount: Number($b('#sDisc').value) || 0,
      account_id: acc, paid: acc ? paid : null, notes: $b('#sNotes').value || null,
      delivery_mode: mode, delivery_fee: Number($b('#dFee').value) || 0, address, contact,
      courier_account_id: (mode === 'prepaid' || mode === 'free') ? $b('#dAcc').value : '',
      courier_amount: (mode === 'prepaid' || mode === 'free') ? Number($b('#dAmt').value) || null : null,
    } });
    toast('تم حفظ الفاتورة ✔');
    m.close();
    ctx.refresh();
    setTimeout(() => showInvoice(id, ctx), 400);
  });
}
