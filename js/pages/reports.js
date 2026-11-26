import { sb, q, rpc, state, sar, money, sarMulti, variantLabel, materialLabel, UNIT_LABELS } from '../api.js';
import { $, esc, num, today, monthStart, monthEnd, emptyRow } from '../ui.js';

export async function render(view) {
  let tab = 'pl';
  const f = { from: monthStart(), to: today() };
  view.innerHTML = `
    <div class="page-head"><h1>التقارير</h1><div class="actions"><button class="btn light" onclick="window.print()">طباعة</button></div></div>
    <div class="tabs" id="rTabs">
      <button data-t="pl" class="active">الأرباح والخسائر</button>
      <button data-t="items">المبيعات حسب الصنف</button>
      <button data-t="costs">تطوّر تكلفة الدفعات</button>
      <button data-t="stock">المخزون</button>
      <button data-t="cash">الحسابات</button>
    </div>
    <div class="filters no-print" id="rFilters">
      <div class="f"><label>الفترة</label><select id="rPreset">
        <option value="m0">هذا الشهر</option><option value="m1">الشهر الماضي</option><option value="y0">هذه السنة</option>
        <option value="y1">السنة الماضية</option><option value="all">من البداية</option><option value="custom">مخصص</option></select></div>
      <div class="f"><label>من</label><input type="date" id="rFrom" value="${f.from}"></div>
      <div class="f"><label>إلى</label><input type="date" id="rTo" value="${f.to}"></div>
    </div>
    <div id="rOut"></div>`;

  const y = new Date().getFullYear();
  $('#rPreset').onchange = (e) => {
    const v = e.target.value;
    if (v === 'm0') { f.from = monthStart(); f.to = today(); }
    if (v === 'm1') { f.from = monthStart(-1); f.to = monthEnd(-1); }
    if (v === 'y0') { f.from = `${y}-01-01`; f.to = today(); }
    if (v === 'y1') { f.from = `${y - 1}-01-01`; f.to = `${y - 1}-12-31`; }
    if (v === 'all') { f.from = '2000-01-01'; f.to = today(); }
    $('#rFrom').value = f.from; $('#rTo').value = f.to;
    draw();
  };
  $('#rFrom').onchange = (e) => { f.from = e.target.value; $('#rPreset').value = 'custom'; draw(); };
  $('#rTo').onchange = (e) => { f.to = e.target.value; $('#rPreset').value = 'custom'; draw(); };
  $('#rTabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.t;
    view.querySelectorAll('#rTabs button').forEach((x) => x.classList.toggle('active', x === b));
    $('#rFilters').style.display = ['stock', 'cash', 'costs'].includes(tab) ? 'none' : '';
    draw();
  };

  async function draw() {
    const out = $('#rOut');
    out.innerHTML = '<p class="muted">جاري التحميل…</p>';
    if (tab === 'pl') out.innerHTML = await plReport(f);
    if (tab === 'items') out.innerHTML = await itemsReport(f);
    if (tab === 'costs') out.innerHTML = await costsReport();
    if (tab === 'stock') out.innerHTML = await stockReport();
    if (tab === 'cash') out.innerHTML = cashReport();
  }
  draw();
}

async function plReport(f) {
  const pl = await rpc('profit_loss', { p_from: f.from, p_to: f.to });
  const netSales = pl.sales - pl.returns;
  const cogs = pl.cogs - pl.returns_cost;
  const gross = netSales - cogs;
  const opex = pl.expenses + pl.salaries;
  const operating = gross + pl.delivery_income + pl.other_income - opex;
  const net = operating - pl.experiments - pl.marketing - pl.stock_loss;
  const pct = (v) => (netSales ? ` <span class="small muted">(${num(v / netSales * 100, 1)}%)</span>` : '');
  const cats = Object.entries(pl.expense_by_category || {}).sort((a, b) => b[1] - a[1]);
  return `<div class="card">
    <h3>قائمة الأرباح والخسائر <span class="small muted">${f.from} → ${f.to}</span></h3>
    <table class="pl-table">
      <tbody>
        <tr><td>المبيعات (${pl.sales_count} فاتورة)</td><td class="num">${sar(pl.sales)}</td></tr>
        ${pl.returns ? `<tr><td>− المرتجعات</td><td class="num">(${sar(pl.returns)})</td></tr>
        <tr><td>صافي المبيعات</td><td class="num">${sar(netSales)}</td></tr>` : ''}
        <tr><td>− تكلفة البضاعة المباعة (حسب تكلفة كل دفعة)</td><td class="num">(${sar(cogs)})</td></tr>
        <tr class="total"><td>إجمالي الربح${pct(gross)}</td><td class="num">${sar(gross)}</td></tr>
        ${pl.delivery_income ? `<tr><td>+ رسوم توصيل محصّلة</td><td class="num">${sar(pl.delivery_income)}</td></tr>` : ''}
        ${pl.other_income ? `<tr><td>+ إيرادات أخرى</td><td class="num">${sar(pl.other_income)}</td></tr>` : ''}
        <tr><td>− المصاريف العامة</td><td class="num">(${sar(pl.expenses)})</td></tr>
        ${cats.map(([c, v]) => `<tr><td class="small muted" style="padding-right:30px">${esc(c)}</td><td class="num small muted">${sar(v)}</td></tr>`).join('')}
        <tr><td>− الرواتب</td><td class="num">(${sar(pl.salaries)})</td></tr>
        <tr class="total"><td>الربح التشغيلي</td><td class="num">${sar(operating)}</td></tr>
        <tr><td>− عينات وهدايا (تسويق)</td><td class="num">(${sar(pl.marketing)})</td></tr>
        <tr><td>− تالف وفروقات جرد</td><td class="num">(${sar(pl.stock_loss)})</td></tr>
        <tr><td>− خسائر التجارب</td><td class="num">(${sar(pl.experiments)})</td></tr>
        <tr class="net"><td>صافي الربح${pct(net)}</td><td class="num">${sar(net)}</td></tr>
      </tbody>
    </table>
    <p class="small muted">${sarMulti(net)}</p>
  </div>`;
}

async function itemsReport(f) {
  const rows = await q(sb.from('sale_items').select('variant_id, qty, total, cost_sar, sales!inner(date, rate)').gte('sales.date', f.from).lte('sales.date', f.to));
  const by = {};
  for (const r of rows) {
    const o = by[r.variant_id] || (by[r.variant_id] = { qty: 0, rev: 0, cost: 0 });
    o.qty += Number(r.qty); o.rev += Number(r.total) / Number(r.sales.rate); o.cost += Number(r.cost_sar);
  }
  const list = Object.entries(by).map(([id, o]) => ({ v: state.variants.find((x) => String(x.id) === id), ...o })).sort((a, b) => b.rev - a.rev);
  const T = list.reduce((s, x) => ({ qty: s.qty + x.qty, rev: s.rev + x.rev, cost: s.cost + x.cost }), { qty: 0, rev: 0, cost: 0 });
  return `<div class="card"><h3>المبيعات حسب الصنف</h3><div class="table-wrap"><table>
    <thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">المبيعات</th><th class="num">التكلفة</th><th class="num">الربح</th><th class="num">الهامش</th></tr></thead>
    <tbody>${list.length ? list.map((x) => `<tr><td>${esc(variantLabel(x.v))}</td><td class="num">${num(x.qty)}</td><td class="num">${sar(x.rev)}</td>
      <td class="num">${sar(x.cost)}</td><td class="num ${x.rev - x.cost < 0 ? 'out' : 'in'}">${sar(x.rev - x.cost)}</td><td class="num">${x.rev ? num((x.rev - x.cost) / x.rev * 100, 1) + '%' : ''}</td></tr>`).join('') : emptyRow(6)}</tbody>
    <tfoot><tr><td>الإجمالي</td><td class="num">${num(T.qty)}</td><td class="num">${sar(T.rev)}</td><td class="num">${sar(T.cost)}</td><td class="num">${sar(T.rev - T.cost)}</td><td></td></tr></tfoot>
  </table></div><p class="small muted">المبيعات هنا قبل خصم الفاتورة.</p></div>`;
}

async function costsReport() {
  const rows = await q(sb.from('batch_items').select('variant_id, qty, remaining, unit_cost_sar, batches(code, date)').order('id'));
  const by = {};
  for (const r of rows) (by[r.variant_id] = by[r.variant_id] || []).push(r);
  const blocks = Object.entries(by).map(([vid, list]) => {
    const v = state.variants.find((x) => String(x.id) === vid);
    list.sort((a, b) => String(a.batches.date).localeCompare(b.batches.date));
    let prev = null;
    return `<div class="card"><h3>${esc(variantLabel(v))}</h3><div class="table-wrap"><table>
      <thead><tr><th>الدفعة</th><th>التاريخ</th><th class="num">العدد</th><th class="num">المتبقي</th><th class="num">تكلفة الحبة</th><th class="num">التغيّر</th></tr></thead>
      <tbody>${list.map((r) => {
        const c = Number(r.unit_cost_sar);
        const ch = prev ? (c - prev) / prev * 100 : null;
        prev = c;
        return `<tr><td>${esc(r.batches.code)}</td><td>${r.batches.date}</td><td class="num">${num(r.qty)}</td><td class="num">${num(r.remaining)}</td>
          <td class="num"><b>${sar(c)}</b></td><td class="num">${ch === null ? '' : `<span class="${ch > 0 ? 'out' : 'in'}">${ch > 0 ? '▲' : '▼'} ${num(Math.abs(ch), 1)}%</span>`}</td></tr>`;
      }).join('')}</tbody></table></div></div>`;
  });
  return blocks.join('') || '<div class="card empty">لا توجد دفعات بعد</div>';
}

async function stockReport() {
  const lots = await q(sb.from('batch_items').select('variant_id, remaining, unit_cost_sar, batches(code, date)').gt('remaining', 0).order('id'));
  const matValue = state.materials.reduce((s, m) => s + Number(m.stock) * Number(m.avg_cost), 0);
  const prodValue = lots.reduce((s, l) => s + Number(l.remaining) * Number(l.unit_cost_sar), 0);
  return `
    <div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="label">قيمة المواد الخام</div><div class="value">${sar(matValue)}</div></div>
      <div class="stat"><div class="label">قيمة المنتجات الجاهزة</div><div class="value">${sar(prodValue)}</div></div>
      <div class="stat dark"><div class="label">إجمالي المخزون</div><div class="value">${sar(matValue + prodValue)}</div></div>
    </div>
    <div class="card"><h3>المنتجات الجاهزة حسب الدفعة (ترتيب البيع: الأقدم أولاً)</h3><div class="table-wrap"><table>
      <thead><tr><th>الصنف</th><th>الدفعة</th><th>التاريخ</th><th class="num">المتبقي</th><th class="num">تكلفة الحبة</th><th class="num">القيمة</th></tr></thead>
      <tbody>${lots.length ? lots.sort((a, b) => a.variant_id - b.variant_id || String(a.batches.date).localeCompare(b.batches.date)).map((l) => `<tr>
        <td>${esc(variantLabel(state.variants.find((v) => v.id === l.variant_id)))}</td><td>${esc(l.batches.code)}</td><td>${l.batches.date}</td>
        <td class="num">${num(l.remaining)}</td><td class="num">${sar(l.unit_cost_sar)}</td><td class="num">${sar(l.remaining * l.unit_cost_sar)}</td></tr>`).join('') : emptyRow(6)}</tbody>
    </table></div></div>
    <div class="card"><h3>المواد الخام</h3><div class="table-wrap"><table>
      <thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">متوسط التكلفة</th><th class="num">القيمة</th></tr></thead>
      <tbody>${state.materials.map((m) => `<tr><td>${esc(materialLabel(m))}</td><td class="num">${num(m.stock)} ${UNIT_LABELS[m.unit]}</td>
        <td class="num">${sar(m.avg_cost)}</td><td class="num">${sar(m.stock * m.avg_cost)}</td></tr>`).join('') || emptyRow(4)}</tbody>
    </table></div></div>`;
}

function cashReport() {
  const total = state.accounts.reduce((s, a) => s + Number(a.balance_sar), 0);
  const recv = state.parties.filter((p) => p.balance_sar > 0).reduce((s, p) => s + Number(p.balance_sar), 0);
  const pay = state.parties.filter((p) => p.balance_sar < 0).reduce((s, p) => s - Number(p.balance_sar), 0);
  return `<div class="card"><h3>أرصدة الحسابات</h3><div class="table-wrap"><table>
    <thead><tr><th>الحساب</th><th class="num">الرصيد</th><th class="num">بالسعودي (السعر الحالي)</th></tr></thead>
    <tbody>${state.accounts.map((a) => `<tr><td>${esc(a.name)}</td><td class="num">${money(a.balance, a.currency)}</td><td class="num">${sar(a.balance_sar)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>الإجمالي</td><td></td><td class="num">${sar(total)}</td></tr></tfoot>
  </table></div></div>
  <div class="grid">
    <div class="stat"><div class="label">مستحق لنا عند العملاء</div><div class="value in">${sar(recv)}</div></div>
    <div class="stat"><div class="label">مستحق علينا للموردين والعمال</div><div class="value out">${sar(pay)}</div></div>
  </div>`;
}
