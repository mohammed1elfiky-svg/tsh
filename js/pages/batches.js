import { sb, q, rpc, state, sar, money, sarMulti, rateOf, fromSar, payFromOptions, parsePayFrom, materialLabel, UNIT_LABELS, curInfo } from '../api.js';
import { $, $$, esc, num, round, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow, printModal } from '../ui.js';
import { quickParty } from './parties.js';
import { loadRecipes, currentVersion } from './recipes.js';

export async function render(view, ctx) {
  if (location.hash.includes('new=1')) {
    history.replaceState(null, '', '#/batches');
    return batchForm(view, ctx);
  }
  const f = { from: monthStart(-6), to: today(), product: '' };
  view.innerHTML = `
    <div class="page-head">
      <h1>التصنيع (الدفعات)</h1>
      <div class="actions"><button class="btn" id="bNew">+ دفعة جديدة</button></div>
    </div>
    <div class="card">
      <div class="filters">
        <div class="f"><label>العطر</label><select id="fProd">${options(state.products, 'id', (p) => p.name, '', 'الكل')}</select></div>
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>الدفعة</th><th>التاريخ</th><th>العطر</th><th>الأحجام (المتبقي / المصنّع)</th><th>تكلفة الحبة</th><th class="num">إجمالي التكلفة</th><th></th></tr></thead>
        <tbody id="bBody"></tbody>
      </table></div>
    </div>`;

  async function load() {
    let qr = sb.from('batches').select('*, products(name), batch_items(qty, remaining, unit_cost_sar, variants(size_ml))')
      .gte('date', f.from).lte('date', f.to).order('date', { ascending: false }).order('id', { ascending: false });
    if (f.product) qr = qr.eq('product_id', f.product);
    const rows = await q(qr);
    $('#bBody').innerHTML = rows.length ? rows.map((b) => {
      const items = [...b.batch_items].sort((x, y) => x.variants.size_ml - y.variants.size_ml);
      const done = items.every((i) => Number(i.remaining) === 0);
      return `<tr>
        <td><b>${esc(b.code)}</b> ${done ? '<span class="badge">مباعة بالكامل</span>' : ''}
          ${b.kind === 'opening' ? '<span class="badge">افتتاحي</span>' : ''}
          ${isAging(b) ? `<span class="badge amber">تحت التعتيق${b.ready_date ? ' حتى ' + b.ready_date : ''}</span> <button class="btn light sm" data-ready="${b.id}">جاهزة الآن</button>` : ''}</td>
        <td>${b.date}</td><td>${esc(b.products?.name)}</td>
        <td class="small">${items.map((i) => `${num(i.variants.size_ml)}مل: ${num(i.remaining)}/${num(i.qty)}`).join(' · ')}</td>
        <td class="small">${items.map((i) => `${num(i.variants.size_ml)}مل = ${sar(i.unit_cost_sar)}`).join('<br>')}</td>
        <td class="num">${sar(b.total_cost_sar)}</td>
        <td><button class="icon-btn" data-view="${b.id}">👁</button><button class="icon-btn" data-del="${b.id}">🗑</button></td>
      </tr>`;
    }).join('') : emptyRow(7, 'لا توجد دفعات');
  }
  view.addEventListener('click', async (e) => {
    const rd = e.target.closest('[data-ready]');
    if (rd) return busy(rd, async () => { await q(sb.from('batches').update({ status: 'ready' }).eq('id', rd.dataset.ready)); toast('الدفعة صارت جاهزة للبيع'); ctx.refresh(); });
    const v = e.target.closest('[data-view]');
    if (v) return showBatch(Number(v.dataset.view), ctx);
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف الدفعة؟ سترجع المواد للمخزون وتنحذف المدفوعات المرتبطة بها. (ما ينفع لو تم البيع منها)', 'حذف'))) return;
      busy(del, async () => { await rpc('delete_batch', { p_id: Number(del.dataset.del) }); toast('تم حذف الدفعة'); ctx.refresh(); });
    }
  });
  $('#fProd').onchange = (e) => { f.product = e.target.value; load(); };
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => { location.hash = '#/batches?new=1'; };
  await load();
}

function isAging(b) {
  return b.status === 'aging' && !(b.ready_date && b.ready_date <= today());
}

// ============ عرض دفعة ============
export async function showBatch(id) {
  const b = await q(sb.from('batches').select(`*, products(name),
    batch_items(*, variants(size_ml)),
    batch_materials(*, materials(name, unit, size_ml), variants(size_ml)),
    batch_costs(*, parties(name), accounts(name), variants(size_ml))`).eq('id', id).single());
  const items = [...b.batch_items].sort((x, y) => x.variants.size_ml - y.variants.size_ml);
  const shared = b.batch_materials.filter((x) => !x.variant_id && !x.is_waste);
  const waste = b.batch_materials.filter((x) => x.is_waste);
  const pack = b.batch_materials.filter((x) => x.variant_id);
  const KL = { labor_piece: 'أجرة على الحبة', labor_batch: 'أجرة على الدفعة', misc: 'نثريات' };
  const matRows = (list) => list.map((x) => `<tr><td>${esc(materialLabel(x.materials))}${x.variants ? ` <span class="badge">${num(x.variants.size_ml)} مل</span>` : ''}</td>
    <td class="num">${num(x.qty)} ${UNIT_LABELS[x.materials.unit]}</td><td class="num">${sar(x.unit_cost_sar)}</td><td class="num">${sar(x.total_sar)}</td></tr>`).join('');
  const sum = (l) => l.reduce((s, x) => s + Number(x.total_sar), 0);

  const m = modal(`دفعة ${b.code} — ${b.products.name}`, `
    <div class="invoice-head"><div><h2 style="margin:0">تقرير تكلفة دفعة</h2><div>${esc(b.products.name)} — ${esc(b.code)}</div><div class="small">${b.date}</div></div><img src="assets/logo.jpg"></div>
    <div class="section-title">تكلفة الحبة لكل حجم</div>
    <div class="table-wrap"><table>
      <thead><tr><th>الحجم</th><th class="num">العدد</th><th class="num">المتبقي</th><th class="num">نسبة الملي</th><th class="num">تكلفة الحجم</th><th class="num">تكلفة الحبة</th><th>بالعملات الأخرى</th></tr></thead>
      <tbody>${items.map((i) => `<tr><td><b>${num(i.variants.size_ml)} مل</b></td><td class="num">${num(i.qty)}</td><td class="num">${num(i.remaining)}</td>
        <td class="num">${num(i.share * 100, 1)}%</td><td class="num">${sar(i.total_cost_sar)}</td><td class="num"><b>${sar(i.unit_cost_sar)}</b></td>
        <td class="small muted">${sarMulti(i.unit_cost_sar)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">إجمالي الدفعة (${num(b.total_ml)} مل)</td><td class="num">${sar(b.total_cost_sar)}</td><td colspan="2"></td></tr></tfoot>
    </table></div>
    ${shared.length ? `<div class="section-title">المواد المشتركة (تتوزع بالملي) — ${sar(sum(shared))}</div>
      <div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th class="num">الإجمالي</th></tr></thead><tbody>${matRows(shared)}</tbody></table></div>` : ''}
    ${pack.length ? `<div class="section-title">التغليف لكل حجم — ${sar(sum(pack))}</div>
      <div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th class="num">الإجمالي</th></tr></thead><tbody>${matRows(pack)}</tbody></table></div>` : ''}
    ${waste.length ? `<div class="section-title">التالف — ${sar(sum(waste))}</div>
      <div class="table-wrap"><table><thead><tr><th>المادة</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th class="num">الإجمالي</th></tr></thead><tbody>${matRows(waste)}</tbody></table></div>` : ''}
    ${b.batch_costs.length ? `<div class="section-title">الأجور والنثريات — ${sar(sum(b.batch_costs))}</div>
      <div class="table-wrap"><table><thead><tr><th>البند</th><th>العامل</th><th class="num">المبلغ</th><th>الدفع</th><th class="num">بالسعودي</th></tr></thead><tbody>
      ${b.batch_costs.map((c) => `<tr><td>${KL[c.kind]}${c.kind === 'labor_piece' ? ` (${money(c.amount, c.currency)} × ${c.variants ? num(c.variants.size_ml) + ' مل' : 'كل الأحجام'})` : ''} ${esc(c.description || '')}</td>
        <td>${esc(c.parties?.name || '')}</td><td class="num">${money(c.total_amount, c.currency)}</td><td>${c.accounts ? esc(c.accounts.name) : '<span class="badge amber">غير مدفوع</span>'}</td><td class="num">${sar(c.total_sar)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
    ${b.notes ? `<p class="muted">${esc(b.notes)}</p>` : ''}`,
  { wide: true, footer: '<button class="btn light" data-print>طباعة</button><button class="btn light" data-close>إغلاق</button>' });
  m.el.querySelector('[data-print]').onclick = printModal;
}

// ============ نموذج دفعة جديدة ============
async function batchForm(view, ctx) {
  const recipes = await loadRecipes();
  const products = state.products.filter((p) => p.active);
  const mats = state.materials.filter((m) => m.active);
  const workers = state.parties.filter((p) => p.kind === 'supplier' && p.active);
  const matOpts = (filterFn = () => true) => options(mats.filter(filterFn), 'id', (m) => `${materialLabel(m)} — ${num(m.stock)} ${UNIT_LABELS[m.unit]} × ${sar(m.avg_cost)}`, '', 'اختر مادة');

  view.innerHTML = `
    <div class="page-head">
      <h1>دفعة تصنيع جديدة</h1>
      <div class="actions"><a class="btn light" href="#/batches">← رجوع</a></div>
    </div>
    ${!products.length ? '<div class="card out">أضف عطر وأحجامه أولاً من صفحة المنتجات.</div>' : ''}
    <div class="card">
      <div class="row">
        <div class="f"><label>العطر</label><select id="bProduct">${options(products, 'id', (p) => p.name, '', 'اختر العطر')}</select></div>
        <div class="f"><label>التاريخ</label><input type="date" id="bDate" value="${today()}"></div>
        <div class="f"><label>رقم الدفعة (اختياري)</label><input id="bCode" placeholder="يتولّد تلقائياً"></div>
      </div>
      <div class="row">
        <div class="f"><label>الحالة</label><select id="bStatus"><option value="ready">جاهزة للبيع</option><option value="aging">تحت التعتيق</option></select></div>
        <div class="f" id="bReadyF" style="display:none"><label>تصير جاهزة تلقائياً بتاريخ</label><input type="date" id="bReady"></div>
        <div class="f"><label>التركيبة</label><div id="bRecipe" class="small muted">اختر العطر</div></div>
      </div>
    </div>

    <div class="card">
      <h3>١. الأحجام والكميات</h3>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>الحجم</th><th>عدد الحبات</th><th class="num">إجمالي الملي</th><th class="num">النسبة</th></tr></thead>
        <tbody id="sizes"><tr><td colspan="4" class="muted">اختر العطر أولاً</td></tr></tbody>
      </table></div>
    </div>

    <div class="card">
      <h3>٢. الزيوت والكحول والمواد الإضافية <span class="small muted">تتوزع على الأحجام حسب الملي</span></h3>
      <button class="btn sm" id="applyRecipe" type="button" style="display:none;margin-bottom:8px">⚗️ تطبيق التركيبة على الكميات</button>
      <table class="lines"><tbody id="sharedLines"></tbody></table>
      <button class="btn light sm" data-add="shared" type="button">+ مادة</button>
    </div>

    <div class="card">
      <h3>٣. القوارير والعلب والأكياس <span class="small muted">كل حجم بسعره</span></h3>
      <table class="lines"><tbody id="packLines"></tbody></table>
      <button class="btn light sm" data-add="pack" type="button">+ سطر</button>
      <button class="btn light sm" id="autoPack" type="button">⚡ تعبئة تلقائية حسب الحجم</button>
      <div class="small muted">التعبئة التلقائية تختار القارورة/العلبة/الكيس اللي «يخص حجم» نفس حجم العطر في صفحة المواد.</div>
    </div>

    <div class="card">
      <h3>٤. التالف <span class="small muted">مواد تلفت أثناء التصنيع — تنضاف على التكلفة</span></h3>
      <table class="lines"><tbody id="wasteLines"></tbody></table>
      <button class="btn light sm" data-add="waste" type="button">+ تالف</button>
    </div>

    <div class="card">
      <h3>٥. أجرة العمال</h3>
      <table class="lines"><tbody id="laborLines"></tbody></table>
      <button class="btn light sm" data-add="labor" type="button">+ أجرة</button>
      <button class="btn light sm" id="addWorker" type="button">+ عامل جديد</button>
    </div>

    <div class="card">
      <h3>٦. النثريات</h3>
      <table class="lines"><tbody id="miscLines"></tbody></table>
      <button class="btn light sm" data-add="misc" type="button">+ نثرية</button>
    </div>

    <div class="card">
      <h3>ملخص التكلفة</h3>
      <div id="calc"></div>
      <div class="f" style="margin-top:12px"><label>ملاحظات</label><input id="bNotes"></div>
      <div style="margin-top:12px"><button class="btn" id="bSave">حفظ الدفعة</button></div>
    </div>`;

  let variants = [];
  const sizeQty = () => $$('#sizes [data-v]', view).map((i) => ({ variant_id: Number(i.dataset.v), qty: Number(i.value) || 0, size: Number(i.dataset.size) }));
  const activeSizes = () => sizeQty().filter((s) => s.qty > 0);
  const sizeSelect = (sel, allLabel) => {
    let h = allLabel ? `<option value="">${allLabel}</option>` : '';
    for (const s of activeSizes()) h += `<option value="${s.variant_id}" ${String(s.variant_id) === String(sel) ? 'selected' : ''}>${num(s.size)} مل</option>`;
    return h;
  };

  const tpl = {
    shared: () => `<tr><td style="min-width:260px"><select data-k="material_id">${matOpts((m) => m.unit === 'ml' || m.category === 'liquid' || m.category === 'other')}</select></td>
      <td><input type="number" step="any" data-k="qty" placeholder="الكمية"></td><td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`,
    pack: (v = '', mat = '', qty = '') => `<tr><td><select data-k="variant_id">${sizeSelect(v)}</select></td>
      <td style="min-width:240px"><select data-k="material_id">${matOpts((m) => m.unit === 'pcs')}</select></td>
      <td><input type="number" step="any" data-k="qty" placeholder="الكمية" value="${qty}"></td><td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`,
    waste: () => `<tr><td style="min-width:260px"><select data-k="material_id">${matOpts()}</select></td>
      <td><input type="number" step="any" data-k="qty" placeholder="الكمية التالفة"></td><td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`,
    labor: () => `<tr>
      <td><select data-k="kind"><option value="labor_piece">على الحبة</option><option value="labor_batch">على الدفعة</option></select></td>
      <td><select data-k="variant_id">${sizeSelect('', 'كل الأحجام')}</select></td>
      <td><input type="number" step="any" data-k="amount" placeholder="المبلغ"></td>
      <td><select data-k="pay">${payFromOptions('cur:SAR')}</select></td>
      <td><select data-k="party_id">${options(workers, 'id', (w) => w.name, '', 'العامل (اختياري)')}</select></td>
      <td><input data-k="description" placeholder="وصف"></td>
      <td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`,
    misc: () => `<tr><td><input data-k="description" placeholder="الوصف (مثلاً: نقل، كهرباء، أدوات)"></td>
      <td><input type="number" step="any" data-k="amount" placeholder="المبلغ"></td>
      <td><select data-k="pay">${payFromOptions('cur:SAR')}</select></td>
      <td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`,
  };
  const body = { shared: '#sharedLines', pack: '#packLines', waste: '#wasteLines', labor: '#laborLines', misc: '#miscLines' };
  const add = (k, ...a) => $(body[k], view).insertAdjacentHTML('beforeend', tpl[k](...a));

  let recipeVer = null;
  function loadSizes() {
    const pid = Number($('#bProduct').value);
    const rec = recipes.find((r) => r.product_id === pid);
    recipeVer = currentVersion(rec);
    $('#bRecipe').innerHTML = recipeVer
      ? `نسخة ${recipeVer.version}: ${[...recipeVer.recipe_items].sort((a, b) => a.sort - b.sort).map((i) => `${esc(i.label)} ${num(i.percent, 2)}%`).join(' · ')}`
      : 'ما فيه تركيبة لهذا العطر — <a href="#/recipes">أنشئ تركيبة</a>';
    $('#applyRecipe').style.display = recipeVer ? '' : 'none';
    if (recipeVer?.aging_days) {
      $('#bStatus').value = 'aging';
      const d = new Date($('#bDate').value || today()); d.setDate(d.getDate() + recipeVer.aging_days);
      $('#bReady').value = d.toISOString().slice(0, 10);
      $('#bReadyF').style.display = '';
    }
    variants = state.variants.filter((v) => v.product_id === pid && v.active);
    $('#sizes').innerHTML = variants.length ? variants.map((v) => `<tr><td><b>${num(v.size_ml)} مل</b></td>
      <td><input type="number" step="1" min="0" data-v="${v.id}" data-size="${v.size_ml}" placeholder="0"></td>
      <td class="num" data-ml="${v.id}"></td><td class="num" data-share="${v.id}"></td></tr>`).join('')
      : '<tr><td colspan="4" class="out">هذا العطر ما له أحجام — أضفها من صفحة المنتجات</td></tr>';
    refreshSizeSelects();
    calc();
  }
  function refreshSizeSelects() {
    $$('#packLines [data-k=variant_id]', view).forEach((s) => { const v = s.value; s.innerHTML = sizeSelect(v); });
    $$('#laborLines [data-k=variant_id]', view).forEach((s) => { const v = s.value; s.innerHTML = sizeSelect(v, 'كل الأحجام'); });
  }

  const matById = (id) => mats.find((m) => String(m.id) === String(id));
  const lineVals = (sel) => $$(`${sel} tr`, view).map((tr) => {
    const o = { tr };
    tr.querySelectorAll('[data-k]').forEach((el) => { o[el.dataset.k] = el.value; });
    return o;
  });

  // نفس معادلة قاعدة البيانات
  function calc() {
    const sizes = activeSizes();
    const totalMl = sizes.reduce((s, x) => s + x.qty * x.size, 0);
    const totalQty = sizes.reduce((s, x) => s + x.qty, 0);
    for (const s of sizeQty()) {
      const ml = s.qty * s.size;
      const cMl = view.querySelector(`[data-ml="${s.variant_id}"]`);
      const cSh = view.querySelector(`[data-share="${s.variant_id}"]`);
      if (cMl) cMl.textContent = ml ? num(ml) + ' مل' : '';
      if (cSh) cSh.textContent = ml && totalMl ? num(ml / totalMl * 100, 1) + '%' : '';
    }
    const need = {}; // استهلاك كل مادة للتحقق من المخزون
    const matCost = (l) => {
      const m = matById(l.material_id);
      const qty = Number(l.qty) || 0;
      if (m && qty) need[m.id] = (need[m.id] || 0) + qty;
      const c = m ? qty * Number(m.avg_cost) : 0;
      const cell = l.tr.querySelector('[data-cost]');
      if (cell) cell.textContent = c ? sar(c) : '';
      return c;
    };
    let shared = 0;
    const sharedLines = lineVals('#sharedLines');
    const wasteLines = lineVals('#wasteLines');
    const sharedMat = sharedLines.reduce((s, l) => s + matCost(l), 0);
    const wasteCost = wasteLines.reduce((s, l) => s + matCost(l), 0);
    shared += sharedMat + wasteCost;
    const packBy = {};
    for (const l of lineVals('#packLines')) { const c = matCost(l); packBy[l.variant_id] = (packBy[l.variant_id] || 0) + c; }
    let laborBatch = 0, pieceAll = 0;
    const pieceBy = {};
    for (const l of lineVals('#laborLines')) {
      const { currency } = parsePayFrom(l.pay);
      const amt = Number(l.amount) || 0;
      const perSar = amt / rateOf(currency);
      let tot = 0;
      if (l.kind === 'labor_batch') { laborBatch += perSar; tot = amt; }
      else if (!l.variant_id) { pieceAll += perSar; tot = amt * totalQty; }
      else { const q2 = sizes.find((s) => String(s.variant_id) === String(l.variant_id))?.qty || 0; pieceBy[l.variant_id] = (pieceBy[l.variant_id] || 0) + perSar * q2; tot = amt * q2; }
      l.tr.querySelector('[data-cost]').textContent = amt ? money(tot, currency) : '';
    }
    let misc = 0;
    for (const l of lineVals('#miscLines')) {
      const { currency } = parsePayFrom(l.pay);
      const amt = Number(l.amount) || 0;
      misc += amt / rateOf(currency);
      l.tr.querySelector('[data-cost]').textContent = amt && currency !== 'SAR' ? '≈ ' + sar(amt / rateOf(currency)) : '';
    }
    shared += laborBatch + misc;

    let grand = 0;
    const rowsHtml = sizes.map((s) => {
      const share = totalMl ? s.qty * s.size / totalMl : 0;
      const pShared = shared * share;
      const pPack = packBy[s.variant_id] || 0;
      const pLabor = pieceAll * s.qty + (pieceBy[s.variant_id] || 0);
      const tot = pShared + pPack + pLabor;
      grand += tot;
      const unit = s.qty ? tot / s.qty : 0;
      return `<tr><td><b>${num(s.size)} مل</b></td><td class="num">${num(s.qty)}</td><td class="num">${num(share * 100, 1)}%</td>
        <td class="num">${sar(pShared)}</td><td class="num">${sar(pPack)}</td><td class="num">${sar(pLabor)}</td>
        <td class="num">${sar(tot)}</td><td class="num"><b>${sar(unit)}</b><div class="small muted">${money(fromSar(unit, 'YER_NEW'), 'YER_NEW')}</div></td></tr>`;
    }).join('');

    const warnings = Object.entries(need).map(([id, qty]) => {
      const m = matById(id);
      return m && qty > Number(m.stock) ? `<li>${esc(materialLabel(m))}: المطلوب ${num(qty)} والمتوفر ${num(m.stock)} ${UNIT_LABELS[m.unit]}</li>` : '';
    }).join('');

    $('#calc').innerHTML = `
      ${warnings ? `<div class="card" style="border-color:#f1c4bf"><b class="out">⚠️ المخزون غير كافٍ:</b><ul class="out">${warnings}</ul><span class="small">سجّل فاتورة شراء أولاً أو عدّل الكميات.</span></div>` : ''}
      <div class="table-wrap"><table>
        <thead><tr><th>الحجم</th><th class="num">العدد</th><th class="num">النسبة</th><th class="num">نصيبه من المشترك</th><th class="num">التغليف</th><th class="num">أجرة الحبة</th><th class="num">الإجمالي</th><th class="num">تكلفة الحبة</th></tr></thead>
        <tbody>${rowsHtml || emptyRow(8, 'أدخل عدد الحبات لكل حجم')}</tbody>
        <tfoot><tr><td colspan="6">إجمالي تكلفة الدفعة</td><td class="num">${sar(grand)}</td><td></td></tr></tfoot>
      </table></div>
      <div class="small muted" style="margin-top:6px">
        المشترك = مواد ${sar(sharedMat)} + تالف ${sar(wasteCost)} + أجرة الدفعة ${sar(laborBatch)} + نثريات ${sar(misc)} = <b>${sar(shared)}</b> — يتوزع حسب الملي على ${num(totalMl)} مل.
      </div>`;
  }

  view.addEventListener('click', (e) => {
    const a = e.target.closest('[data-add]');
    if (a) { add(a.dataset.add); calc(); return; }
    if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); calc(); }
  });
  view.addEventListener('input', calc);
  view.addEventListener('change', (e) => {
    if (e.target.id === 'bProduct') return loadSizes();
    if (e.target.matches('#sizes input')) refreshSizeSelects();
    // تعبئة كمية التغليف تلقائياً بعدد حبات الحجم
    if (e.target.matches('#packLines [data-k=variant_id]')) {
      const tr = e.target.closest('tr');
      const s = activeSizes().find((x) => String(x.variant_id) === e.target.value);
      const qi = tr.querySelector('[data-k=qty]');
      if (s && !qi.value) qi.value = s.qty;
    }
    calc();
  });
  $('#bStatus').onchange = () => { $('#bReadyF').style.display = $('#bStatus').value === 'aging' ? '' : 'none'; };
  $('#applyRecipe').onclick = () => {
    if (!recipeVer) return;
    const totalMl = activeSizes().reduce((s, x) => s + x.qty * x.size, 0);
    if (!totalMl) return toast('أدخل عدد الحبات لكل حجم أولاً', 'error');
    const its = [...recipeVer.recipe_items].sort((a, b) => a.sort - b.sort);
    const missing = its.filter((i) => !i.material_id || !matById(i.material_id)).map((i) => i.label);
    $('#sharedLines', view).innerHTML = '';
    for (const it of its) {
      if (!it.material_id || !matById(it.material_id)) continue;
      add('shared');
      const tr = $('#sharedLines', view).lastElementChild;
      tr.querySelector('[data-k=material_id]').value = it.material_id;
      tr.querySelector('[data-k=qty]').value = round(totalMl * Number(it.percent) / 100, 1);
    }
    toast(missing.length ? `تم — هذي المواد غير مربوطة بالمخزون: ${missing.join('، ')}` : `تم تعبئة الكميات لـ ${num(totalMl)} مل`, missing.length ? 'error' : 'ok');
    calc();
  };
  $('#autoPack').onclick = () => {
    const sizes = activeSizes();
    if (!sizes.length) return toast('أدخل عدد الحبات أولاً', 'error');
    let added = 0;
    for (const s of sizes) {
      for (const cat of ['bottle', 'box', 'bag']) {
        const m = mats.find((x) => x.category === cat && Number(x.size_ml) === s.size);
        if (!m) continue;
        add('pack', s.variant_id, '', s.qty);
        const tr = $('#packLines', view).lastElementChild;
        tr.querySelector('[data-k=variant_id]').value = s.variant_id;
        tr.querySelector('[data-k=material_id]').value = m.id;
        added++;
      }
    }
    toast(added ? `تمت إضافة ${added} سطر` : 'ما لقيت مواد مربوطة بنفس الأحجام — حدد «يخص حجم» في صفحة المواد', added ? 'ok' : 'error');
    calc();
  };
  $('#addWorker').onclick = async () => {
    const p = await quickParty('supplier');
    if (p) { workers.push(p); $$('#laborLines [data-k=party_id]', view).forEach((s) => s.insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.name)}</option>`)); }
  };

  $('#bSave').onclick = (e) => busy(e.target, async () => {
    const product_id = $('#bProduct').value;
    if (!product_id) throw new Error('اختر العطر');
    const items = activeSizes().map(({ variant_id, qty }) => ({ variant_id, qty }));
    if (!items.length) throw new Error('أدخل عدد الحبات لحجم واحد على الأقل');
    const materials = [
      ...lineVals('#sharedLines').filter((l) => l.material_id && Number(l.qty) > 0).map((l) => ({ material_id: l.material_id, qty: Number(l.qty) })),
      ...lineVals('#wasteLines').filter((l) => l.material_id && Number(l.qty) > 0).map((l) => ({ material_id: l.material_id, qty: Number(l.qty), is_waste: true })),
      ...lineVals('#packLines').filter((l) => l.material_id && Number(l.qty) > 0).map((l) => {
        if (!l.variant_id) throw new Error('حدد الحجم لكل سطر تغليف');
        return { material_id: l.material_id, qty: Number(l.qty), variant_id: l.variant_id };
      }),
    ];
    const costs = [
      ...lineVals('#laborLines').filter((l) => Number(l.amount) > 0).map((l) => {
        const pf = parsePayFrom(l.pay);
        return { kind: l.kind, variant_id: l.kind === 'labor_piece' ? l.variant_id : '', amount: Number(l.amount),
          account_id: pf.account_id || '', currency: pf.currency, party_id: l.party_id, description: l.description || (l.kind === 'labor_piece' ? 'أجرة على الحبة' : 'أجرة على الدفعة') };
      }),
      ...lineVals('#miscLines').filter((l) => Number(l.amount) > 0).map((l) => {
        const pf = parsePayFrom(l.pay);
        return { kind: 'misc', amount: Number(l.amount), account_id: pf.account_id || '', currency: pf.currency, description: l.description || 'نثريات' };
      }),
    ];
    const id = await rpc('create_batch', { p: {
      product_id, date: $('#bDate').value, code: $('#bCode').value.trim(), notes: $('#bNotes').value || null, items, materials, costs,
      status: $('#bStatus').value, ready_date: $('#bStatus').value === 'aging' ? $('#bReady').value : '',
      recipe_version_id: recipeVer?.id || '',
    } });
    toast('تم حفظ الدفعة ✔');
    location.hash = '#/batches';
    setTimeout(() => showBatch(id), 400);
  });

  // سطور افتراضية
  add('shared'); add('shared'); add('pack'); add('labor'); add('misc');
  if (products.length === 1) { $('#bProduct').value = products[0].id; loadSizes(); }
  calc();
}
