import { sb, q, state, sar, money, fromSar } from '../api.js';
import { $, $$, esc, num, round, modal, toast, busy, confirmDlg, emptyRow, options, printModal } from '../ui.js';
import { CUR_DECIMALS } from '../api.js';

export async function render(view, ctx) {
  // آخر تكلفة لكل حجم (من آخر دفعة)
  const lastCosts = await q(sb.from('batch_items').select('variant_id, unit_cost_sar, batches(date, id)').order('id', { ascending: false }).limit(1000));
  const lastCost = {};
  for (const r of lastCosts) if (!(r.variant_id in lastCost)) lastCost[r.variant_id] = Number(r.unit_cost_sar);

  view.innerHTML = `
    <div class="page-head">
      <h1>المنتجات والأسعار</h1>
      <div class="actions"><button class="btn" id="bAdd">+ عطر جديد</button><button class="btn light" id="bPrices">📄 قائمة الأسعار</button></div>
    </div>
    <p class="muted small">لكل عطر أحجام، ولكل حجم سعر رسمي وسعر وكلاء بالريال السعودي. عند البيع بعملة ثانية يتحوّل السعر تلقائياً بسعر الصرف.</p>
    <div id="pList"></div>`;

  const list = $('#pList');
  if (!state.products.length) list.innerHTML = '<div class="card empty">لا توجد منتجات — أضف أول عطر</div>';
  list.innerHTML += state.products.map((p) => {
    const vs = state.variants.filter((v) => v.product_id === p.id);
    return `<div class="card">
      <h3><span>🧴 ${esc(p.name)} ${!p.active ? '<span class="badge">موقوف</span>' : ''}</span>
        <span><button class="icon-btn" data-edit="${p.id}">✎ تعديل</button><button class="icon-btn" data-del="${p.id}">🗑</button></span></h3>
      <div class="table-wrap"><table>
        <thead><tr><th>الحجم</th><th class="num">السعر الرسمي</th><th class="num">سعر الوكلاء</th><th class="num">آخر تكلفة</th><th class="num">هامش الرسمي</th><th class="num">هامش الوكلاء</th><th class="num">المخزون</th></tr></thead>
        <tbody>${vs.length ? vs.map((v) => {
          const c = lastCost[v.id];
          const mo = c && v.price_official ? ((v.price_official - c) / v.price_official * 100) : null;
          const ma = c && v.price_agent ? ((v.price_agent - c) / v.price_agent * 100) : null;
          return `<tr>
            <td><b>${num(v.size_ml)} مل</b></td>
            <td class="num">${sar(v.price_official)}<div class="small muted">${money(fromSar(v.price_official, 'YER_NEW'), 'YER_NEW')}</div></td>
            <td class="num">${sar(v.price_agent)}<div class="small muted">${money(fromSar(v.price_agent, 'YER_NEW'), 'YER_NEW')}</div></td>
            <td class="num">${c !== undefined ? sar(c) : '<span class="muted">—</span>'}</td>
            <td class="num">${mo !== null ? `<span class="${mo < 0 ? 'out' : 'in'}">${num(mo, 1)}%</span>` : '—'}</td>
            <td class="num">${ma !== null ? `<span class="${ma < 0 ? 'out' : 'in'}">${num(ma, 1)}%</span>` : '—'}</td>
            <td class="num">${num(v.qty)}</td></tr>`;
        }).join('') : emptyRow(7, 'لا توجد أحجام')}</tbody>
      </table></div>
    </div>`;
  }).join('');

  view.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return editDlg(state.products.find((p) => String(p.id) === ed.dataset.edit), ctx);
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف هذا العطر وكل أحجامه؟ (ما ينفع لو له دفعات أو مبيعات — أوقفه بدل الحذف)', 'حذف'))) return;
      busy(del, async () => { await q(sb.from('products').delete().eq('id', del.dataset.del)); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  $('#bAdd').onclick = () => editDlg(null, ctx);
  $('#bPrices').onclick = priceList;
}

function priceList() {
  const m = modal('قائمة الأسعار', `
    <div class="row no-print">
      <div class="f"><label>السعر</label><select id="plType"><option value="official">السعر الرسمي</option><option value="agent">سعر الوكلاء</option></select></div>
      <div class="f"><label>العملة</label><select id="plCur">${options(state.currencies, 'code', (c) => c.name, 'SAR')}</select></div>
    </div>
    <div id="plOut" style="margin-top:12px"></div>`, { wide: true, footer: '<button class="btn" data-print>طباعة / حفظ PDF</button><button class="btn light" data-wa>إرسال كنص واتساب</button><button class="btn light" data-close>إغلاق</button>' });
  const b = m.body;
  const data = () => {
    const type = b.querySelector('#plType').value, cur = b.querySelector('#plCur').value;
    const d = CUR_DECIMALS[cur] ?? 2;
    return { type, cur, list: state.products.filter((p) => p.active).map((p) => ({
      name: p.name,
      sizes: state.variants.filter((v) => v.product_id === p.id && v.active).map((v) => ({ size: v.size_ml, price: round(fromSar(type === 'agent' ? v.price_agent : v.price_official, cur), d) })),
    })).filter((p) => p.sizes.length) };
  };
  const draw = () => {
    const { type, cur, list } = data();
    b.querySelector('#plOut').innerHTML = `
      <div class="invoice-head"><div><h2 style="margin:0">قائمة الأسعار</h2><div>${type === 'agent' ? 'أسعار الوكلاء' : 'الأسعار'}</div><div class="small">${new Date().toISOString().slice(0, 10)}</div></div><img src="assets/logo.jpg"></div>
      <table><thead><tr><th>العطر</th><th>الحجم</th><th class="num">السعر</th></tr></thead><tbody>
      ${list.map((p) => p.sizes.map((s, i) => `<tr>${i === 0 ? `<td rowspan="${p.sizes.length}"><b>${esc(p.name)}</b></td>` : ''}<td>${num(s.size)} مل</td><td class="num">${money(s.price, cur)}</td></tr>`).join('')).join('')}
      </tbody></table>`;
  };
  b.addEventListener('change', draw);
  draw();
  m.el.querySelector('[data-print]').onclick = printModal;
  m.el.querySelector('[data-wa]').onclick = () => {
    const { type, cur, list } = data();
    const txt = [`🖤 تش للعطور — ${type === 'agent' ? 'أسعار الوكلاء' : 'قائمة الأسعار'}`, '',
      ...list.map((p) => `*${p.name}*\n` + p.sizes.map((s) => `  ${num(s.size)} مل: ${money(s.price, cur)}`).join('\n')), '', 'للطلب راسلنا 🌹'].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
  };
}

function editDlg(p, ctx) {
  const isNew = !p;
  const vs = p ? state.variants.filter((v) => v.product_id === p.id) : [{ size_ml: 30 }, { size_ml: 50 }, { size_ml: 100 }];
  const row = (v) => `<tr data-id="${v.id || ''}">
    <td><input type="number" step="any" data-k="size_ml" value="${v.size_ml ?? ''}" placeholder="مل"></td>
    <td><input type="number" step="any" data-k="price_official" value="${v.price_official ?? ''}" placeholder="ر.س"></td>
    <td><input type="number" step="any" data-k="price_agent" value="${v.price_agent ?? ''}" placeholder="ر.س"></td>
    <td><label class="small"><input type="checkbox" data-k="active" ${v.active !== false ? 'checked' : ''}> مفعّل</label></td>
    <td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const m = modal(isNew ? 'عطر جديد' : `تعديل ${p.name}`, `
    <div class="form">
      <div class="f"><label>اسم العطر</label><input id="prName" value="${esc(p?.name || '')}"></div>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>الحجم (مل)</th><th>السعر الرسمي (ر.س)</th><th>سعر الوكلاء (ر.س)</th><th></th><th></th></tr></thead>
        <tbody id="vLines">${vs.map(row).join('')}</tbody>
      </table></div>
      <div><button class="btn light sm" id="vAdd" type="button">+ حجم</button></div>
      <label class="row" style="align-items:center;gap:6px"><input type="checkbox" id="prActive" ${p?.active !== false ? 'checked' : ''}> العطر مفعّل</label>
      <div class="f"><label>ملاحظات</label><input id="prNotes" value="${esc(p?.notes || '')}"></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const removed = [];
  b.querySelector('#vAdd').onclick = () => b.querySelector('#vLines').insertAdjacentHTML('beforeend', row({}));
  b.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { const tr = rm.closest('tr'); if (tr.dataset.id) removed.push(tr.dataset.id); tr.remove(); }
  });
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const name = b.querySelector('#prName').value.trim();
    if (!name) throw new Error('أدخل اسم العطر');
    const lines = $$('#vLines tr', b).map((tr) => ({
      id: tr.dataset.id,
      size_ml: Number(tr.querySelector('[data-k=size_ml]').value),
      price_official: Number(tr.querySelector('[data-k=price_official]').value) || 0,
      price_agent: Number(tr.querySelector('[data-k=price_agent]').value) || 0,
      active: tr.querySelector('[data-k=active]').checked,
    })).filter((l) => l.size_ml > 0);
    const sizes = lines.map((l) => l.size_ml);
    if (new Set(sizes).size !== sizes.length) throw new Error('فيه حجم مكرر');
    const prod = { name, active: b.querySelector('#prActive').checked, notes: b.querySelector('#prNotes').value || null };
    let pid = p?.id;
    if (isNew) [{ id: pid }] = await q(sb.from('products').insert(prod).select('id'));
    else await q(sb.from('products').update(prod).eq('id', pid));
    for (const id of removed) {
      try { await q(sb.from('variants').delete().eq('id', id)); }
      catch { await q(sb.from('variants').update({ active: false }).eq('id', id)); toast('حجم مستخدم في عمليات — تم إيقافه بدل حذفه'); }
    }
    for (const l of lines) {
      const { id, ...data } = l;
      if (id) await q(sb.from('variants').update(data).eq('id', id));
      else await q(sb.from('variants').insert({ ...data, product_id: pid }));
    }
    toast('تم الحفظ');
    m.close();
    ctx.refresh();
  });
}
