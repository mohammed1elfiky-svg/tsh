import { sb, q, rpc, state, materialLabel } from '../api.js';
import { $, $$, esc, num, round, modal, toast, busy, confirmDlg, options, printModal } from '../ui.js';

export function calcLink(token) {
  const base = location.origin + location.pathname.replace(/index\.html$/, '').replace(/\/?$/, '/');
  return `${base}calc.html?t=${token}`;
}

// جدول الكميات: لكل مادة كم مل
export function recipeAmounts(items, sizes, qtyBySize) {
  const totalMl = sizes.reduce((s, sz) => s + sz * (qtyBySize[sz] || 0), 0);
  return { totalMl, rows: items.map((it) => ({ label: it.label, percent: Number(it.percent), ml: totalMl * Number(it.percent) / 100 })) };
}

export async function loadRecipes() {
  return q(sb.from('recipes').select('*, recipe_versions(id, version, notes, aging_days, created_at, recipe_items(label, percent, material_id, sort))'));
}
export function currentVersion(r) {
  return r?.recipe_versions?.find((v) => v.version === r.current_version) || null;
}
const sortItems = (v) => [...(v?.recipe_items || [])].sort((a, b) => a.sort - b.sort);

export async function render(view, ctx) {
  const recipes = await loadRecipes();
  const byProduct = Object.fromEntries(recipes.map((r) => [r.product_id, r]));

  view.innerHTML = `
    <div class="page-head"><h1>التركيبات ومرجع التصنيع</h1></div>
    <p class="muted small">لكل عطر تركيبة بالنسب (نفس النسب لكل الأحجام). كل تعديل يتحفظ كنسخة جديدة. رابط العامل يفتح حاسبة بدون تسجيل دخول وبدون أي أسعار.</p>
    <div id="rList"></div>`;

  $('#rList').innerHTML = state.products.filter((p) => p.active).map((p) => {
    const r = byProduct[p.id];
    const v = currentVersion(r);
    const items = sortItems(v);
    return `<div class="card">
      <h3><span>🧴 ${esc(p.name)} ${v ? `<span class="badge black">نسخة ${v.version}</span>` : '<span class="badge amber">بدون تركيبة</span>'}</span>
        <span class="row" style="gap:4px">
          <button class="btn sm" data-edit="${p.id}">${v ? '✎ تعديل' : '+ إنشاء تركيبة'}</button>
          ${v ? `<button class="btn light sm" data-calc="${p.id}">🧮 حاسبة</button>
          <button class="btn light sm" data-share="${p.id}">🔗 رابط العامل</button>
          <button class="btn light sm" data-print="${p.id}">🖨 بطاقة</button>
          <button class="btn light sm" data-hist="${p.id}">🕓 السجل</button>` : ''}
        </span></h3>
      ${v ? `<div class="row">${items.map((i) => `<span class="badge">${esc(i.label)}: <b>${num(i.percent, 2)}%</b></span>`).join(' ')}
        ${v.aging_days ? `<span class="badge amber">تعتيق ${v.aging_days} يوم</span>` : ''}
        ${!r.share_enabled ? '<span class="badge red">رابط العامل موقوف</span>' : ''}</div>
        ${v.notes ? `<p class="small muted" style="white-space:pre-wrap;margin-bottom:0">${esc(v.notes)}</p>` : ''}` : ''}
    </div>`;
  }).join('') || '<div class="card empty">أضف العطور أولاً من صفحة المنتجات</div>';

  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit],[data-calc],[data-share],[data-print],[data-hist]');
    if (!b) return;
    const pid = Number(b.dataset.edit || b.dataset.calc || b.dataset.share || b.dataset.print || b.dataset.hist);
    const product = state.products.find((p) => p.id === pid);
    const r = byProduct[pid];
    if (b.dataset.edit) return editRecipe(product, r, ctx);
    if (b.dataset.calc) return calcDlg(product, r);
    if (b.dataset.share) return shareDlg(product, r, ctx);
    if (b.dataset.print) return printCard(product, r);
    if (b.dataset.hist) return historyDlg(product, r);
  });
}

function editRecipe(product, r, ctx) {
  const v = currentVersion(r);
  const items = v ? sortItems(v) : [];
  const mats = state.materials.filter((m) => m.active && m.unit === 'ml');
  const line = (it = {}) => `<tr>
    <td style="min-width:220px"><select data-k="material_id">${options(mats, 'id', materialLabel, it.material_id, '— اختر مادة —')}</select></td>
    <td><input data-k="label" value="${esc(it.label || '')}" placeholder="الاسم في البطاقة"></td>
    <td><input type="number" step="any" data-k="percent" value="${it.percent ?? ''}" placeholder="%"></td>
    <td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const m = modal(`تركيبة ${product.name}${v ? ` — النسخة الجديدة ${v.version + 1}` : ''}`, `
    <div class="form">
      <p class="small muted">النسب من حجم القارورة. مثلاً: زيت 30% + كحول 65% + مثبّت 5% = 100%. ربط المادة يخلّي «تطبيق التركيبة» في الدفعة يعبّي الكميات تلقائياً.</p>
      <table class="lines"><thead><tr><th>المادة في المخزون</th><th>الاسم في البطاقة</th><th>النسبة %</th><th></th></tr></thead>
        <tbody id="riLines">${(items.length ? items : [{ label: 'زيت' }, { label: 'كحول' }]).map(line).join('')}</tbody></table>
      <div class="row" style="align-items:center"><button class="btn light sm" id="riAdd" type="button">+ مادة</button>
        <span id="riSum" class="badge"></span></div>
      <div class="row">
        <div class="f" style="max-width:200px"><label>مدة التعتيق (أيام)</label><input type="number" id="riAging" value="${v?.aging_days || 0}"></div>
      </div>
      <div class="f"><label>ملاحظات وخطوات التصنيع</label><textarea id="riNotes" rows="6" placeholder="1. صب الزيت أولاً&#10;2. أضف الكحول تدريجياً مع التحريك&#10;3. اتركه في مكان بارد ومظلم ...">${esc(v?.notes || '')}</textarea></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ كنسخة جديدة</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const sum = () => {
    const s = $$('#riLines [data-k=percent]', b).reduce((a, i) => a + (Number(i.value) || 0), 0);
    const el = b.querySelector('#riSum');
    el.textContent = `المجموع: ${num(s, 2)}%`;
    el.className = 'badge ' + (Math.abs(s - 100) < 0.01 ? 'green' : 'red');
  };
  b.querySelector('#riAdd').onclick = () => { b.querySelector('#riLines').insertAdjacentHTML('beforeend', line()); };
  b.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); sum(); } });
  b.addEventListener('input', sum);
  b.addEventListener('change', (e) => {
    if (e.target.matches('[data-k=material_id]')) {
      const lbl = e.target.closest('tr').querySelector('[data-k=label]');
      const mm = mats.find((x) => String(x.id) === e.target.value);
      if (mm && !lbl.value) lbl.value = mm.name;
    }
  });
  sum();
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const its = $$('#riLines tr', b).map((tr) => ({
      material_id: tr.querySelector('[data-k=material_id]').value,
      label: tr.querySelector('[data-k=label]').value.trim() || (mats.find((x) => String(x.id) === tr.querySelector('[data-k=material_id]').value)?.name || ''),
      percent: Number(tr.querySelector('[data-k=percent]').value) || 0,
    })).filter((i) => i.percent > 0 && i.label);
    if (!its.length) throw new Error('أضف مادة واحدة على الأقل');
    await rpc('save_recipe', { p: { product_id: product.id, items: its, notes: b.querySelector('#riNotes').value, aging_days: Number(b.querySelector('#riAging').value) || 0 } });
    toast('تم حفظ التركيبة');
    m.close();
    ctx.refresh();
  });
}

function sizesOf(product) {
  return state.variants.filter((v) => v.product_id === product.id && v.active).map((v) => Number(v.size_ml)).sort((a, b) => a - b);
}

function calcDlg(product, r) {
  const v = currentVersion(r);
  const items = sortItems(v);
  const sizes = sizesOf(product);
  const m = modal(`حاسبة التصنيع — ${product.name}`, `
    <div class="table-wrap"><table class="lines"><thead><tr><th>الحجم</th><th>عدد الحبات</th></tr></thead>
      <tbody>${sizes.map((s) => `<tr><td><b>${num(s)} مل</b></td><td><input type="number" min="0" step="1" data-sz="${s}" placeholder="0"></td></tr>`).join('')}</tbody></table></div>
    <div id="cOut" style="margin-top:12px"></div>`, { footer: '<button class="btn light" data-close>إغلاق</button>' });
  const draw = () => {
    const qty = {};
    $$('[data-sz]', m.body).forEach((i) => { qty[i.dataset.sz] = Number(i.value) || 0; });
    const { totalMl, rows } = recipeAmounts(items, sizes, qty);
    m.body.querySelector('#cOut').innerHTML = totalMl ? `<div class="summary"><div class="small muted">إجمالي الخلطة ${num(totalMl)} مل</div>
      <div class="tri">${rows.map((x) => `<div><span>${esc(x.label)} (${num(x.percent, 2)}%)</span><b>${num(x.ml, 1)} مل</b></div>`).join('')}</div></div>` : '';
  };
  m.body.addEventListener('input', draw);
}

function shareDlg(product, r, ctx) {
  const link = calcLink(r.share_token);
  const msg = `مرجع تصنيع ${product.name} — تش للعطور\nافتح الرابط واكتب عدد الحبات لكل حجم:\n${link}`;
  const m = modal(`رابط العامل — ${product.name}`, `
    <p>أرسل هذا الرابط للعامل. يفتح حاسبة التركيبة <b>بدون تسجيل دخول وبدون أي أسعار</b>، ويتحدث تلقائياً لو عدّلت التركيبة.</p>
    <input readonly value="${esc(link)}" id="lnk" style="direction:ltr">
    <p class="small">${r.share_enabled ? '<span class="badge green">الرابط شغّال</span>' : '<span class="badge red">الرابط موقوف</span>'}</p>`,
  { footer: `<a class="btn" target="_blank" href="https://wa.me/?text=${encodeURIComponent(msg)}">إرسال واتساب</a>
    <button class="btn light" data-copy>نسخ</button>
    <button class="btn light" data-toggle>${r.share_enabled ? 'إيقاف الرابط' : 'تفعيل الرابط'}</button>
    <button class="btn danger" data-new>تغيير الرابط</button>` });
  m.el.querySelector('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast('تم النسخ'); } catch { m.body.querySelector('#lnk').select(); }
  };
  m.el.querySelector('[data-toggle]').onclick = (e) => busy(e.target, async () => {
    await q(sb.from('recipes').update({ share_enabled: !r.share_enabled }).eq('id', r.id));
    toast('تم'); m.close(); ctx.refresh();
  });
  m.el.querySelector('[data-new]').onclick = async (e) => {
    if (!(await confirmDlg('تغيير الرابط يوقف الرابط القديم عند كل من أرسلته له. متابعة؟', 'تغيير'))) return;
    busy(e.target, async () => {
      await q(sb.from('recipes').update({ share_token: crypto.randomUUID() }).eq('id', r.id));
      toast('تم تغيير الرابط'); m.close(); ctx.refresh();
    });
  };
}

function printCard(product, r) {
  const v = currentVersion(r);
  const items = sortItems(v);
  const sizes = sizesOf(product);
  const m = modal(`بطاقة تركيبة — ${product.name}`, `
    <div class="invoice-head"><div><h2 style="margin:0">بطاقة تصنيع</h2><div style="font-size:18px">${esc(product.name)}</div>
      <div class="small">نسخة ${v.version} — ${String(v.created_at).slice(0, 10)}</div></div><img src="assets/logo.jpg"></div>
    <div class="section-title">النسب</div>
    <table><tbody>${items.map((i) => `<tr><td>${esc(i.label)}</td><td class="num"><b>${num(i.percent, 2)}%</b></td></tr>`).join('')}</tbody></table>
    <div class="section-title">الكمية لكل حبة</div>
    <div class="table-wrap"><table><thead><tr><th>المادة</th>${sizes.map((s) => `<th class="num">${num(s)} مل</th>`).join('')}</tr></thead>
      <tbody>${items.map((i) => `<tr><td>${esc(i.label)}</td>${sizes.map((s) => `<td class="num">${num(s * i.percent / 100, 2)} مل</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="section-title">لكل 100 حبة</div>
    <div class="table-wrap"><table><thead><tr><th>المادة</th>${sizes.map((s) => `<th class="num">100 × ${num(s)}</th>`).join('')}</tr></thead>
      <tbody>${items.map((i) => `<tr><td>${esc(i.label)}</td>${sizes.map((s) => `<td class="num">${num(100 * s * i.percent / 100, 0)} مل</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${v.aging_days ? `<p><b>مدة التعتيق:</b> ${v.aging_days} يوم</p>` : ''}
    ${v.notes ? `<div class="section-title">ملاحظات التصنيع</div><p style="white-space:pre-wrap">${esc(v.notes)}</p>` : ''}`,
  { wide: true, footer: '<button class="btn" data-print>طباعة / حفظ PDF</button><button class="btn light" data-close>إغلاق</button>' });
  m.el.querySelector('[data-print]').onclick = printModal;
}

function historyDlg(product, r) {
  const vs = [...(r.recipe_versions || [])].sort((a, b) => b.version - a.version);
  modal(`سجل تركيبة ${product.name}`, vs.map((v) => `
    <div class="card"><h3><span>نسخة ${v.version} ${v.version === r.current_version ? '<span class="badge black">الحالية</span>' : ''}</span>
      <span class="small muted">${String(v.created_at).slice(0, 16).replace('T', ' ')}</span></h3>
      <div class="row">${sortItems(v).map((i) => `<span class="badge">${esc(i.label)}: ${num(i.percent, 2)}%</span>`).join(' ')}
        ${v.aging_days ? `<span class="badge amber">تعتيق ${v.aging_days} يوم</span>` : ''}</div>
      ${v.notes ? `<p class="small muted" style="white-space:pre-wrap">${esc(v.notes)}</p>` : ''}</div>`).join(''),
  { wide: true, footer: '<button class="btn light" data-close>إغلاق</button>' });
}
