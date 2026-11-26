import { sb, q, state, sar, sarMulti, CATEGORY_LABELS, UNIT_LABELS, materialLabel } from '../api.js';
import { $, esc, num, modal, toast, busy, confirmDlg, formData, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  let filter = '';
  view.innerHTML = `
    <div class="page-head">
      <h1>المواد الخام والمخزون</h1>
      <div class="actions"><button class="btn" id="bAdd">+ مادة جديدة</button><a class="btn light" href="#/purchases?new=1">+ فاتورة شراء</a></div>
    </div>
    <div class="tabs" id="tabs">
      <button data-c="" class="active">الكل</button>
      ${Object.entries(CATEGORY_LABELS).map(([k, v]) => `<button data-c="${k}">${v}</button>`).join('')}
    </div>
    <div class="card">
      <div class="table-wrap"><table>
        <thead><tr><th>المادة</th><th>النوع</th><th class="num">المتوفر</th><th class="num">متوسط التكلفة</th><th class="num">قيمة المخزون</th><th class="num">الحد الأدنى</th><th></th></tr></thead>
        <tbody id="mBody"></tbody><tfoot id="mFoot"></tfoot>
      </table></div>
      <p class="muted small">متوسط التكلفة يتحدّث تلقائياً مع كل فاتورة شراء (متوسط مرجّح) — وهو السعر اللي ينحسب في تكلفة التصنيع.</p>
    </div>`;

  function draw() {
    const list = state.materials.filter((m) => !filter || m.category === filter);
    let total = 0;
    $('#mBody').innerHTML = list.length ? list.map((m) => {
      const val = Number(m.stock) * Number(m.avg_cost);
      total += val;
      const low = Number(m.stock) <= Number(m.min_stock);
      return `<tr>
        <td>${esc(materialLabel(m))} ${!m.active ? '<span class="badge">موقوف</span>' : ''}</td>
        <td><span class="badge">${CATEGORY_LABELS[m.category]}</span></td>
        <td class="num ${low ? 'out' : ''}">${num(m.stock)} ${UNIT_LABELS[m.unit]}</td>
        <td class="num">${sar(m.avg_cost)} / ${UNIT_LABELS[m.unit]}</td>
        <td class="num">${sar(val)}</td>
        <td class="num">${num(m.min_stock)}</td>
        <td><button class="icon-btn" data-edit="${m.id}" title="تعديل">✎</button><button class="icon-btn" data-del="${m.id}" title="حذف">🗑</button></td>
      </tr>`;
    }).join('') : emptyRow(7, 'لا توجد مواد — أضف أول مادة');
    $('#mFoot').innerHTML = list.length ? `<tr><td colspan="4">إجمالي قيمة المخزون</td><td class="num">${sar(total)}</td><td colspan="2" class="small muted">${sarMulti(total)}</td></tr>` : '';
  }

  $('#tabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    filter = b.dataset.c;
    view.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    draw();
  };
  view.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return editDlg(state.materials.find((m) => String(m.id) === ed.dataset.edit), ctx);
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف هذه المادة؟ (ما ينفع لو كانت مستخدمة في مشتريات أو دفعات — أوقفها بدل الحذف)', 'حذف'))) return;
      busy(del, async () => { await q(sb.from('materials').delete().eq('id', del.dataset.del)); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  $('#bAdd').onclick = () => editDlg(null, ctx);
  draw();
}

function editDlg(m, ctx) {
  const isNew = !m;
  m = m || { name: '', category: 'liquid', unit: 'ml', size_ml: '', min_stock: 0, stock: 0, avg_cost: 0, active: true, notes: '' };
  const dlg = modal(isNew ? 'مادة جديدة' : 'تعديل مادة', `
    <div class="form">
      <div class="f"><label>اسم المادة</label><input name="name" value="${esc(m.name)}" placeholder="مثلاً: زيت عود كمبودي / كحول / قارورة 50 مل ذهبي"></div>
      <div class="row">
        <div class="f"><label>النوع</label><select name="category">${Object.entries(CATEGORY_LABELS).map(([k, v]) => `<option value="${k}" ${k === m.category ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="f"><label>الوحدة</label><select name="unit"><option value="ml" ${m.unit === 'ml' ? 'selected' : ''}>مل</option><option value="pcs" ${m.unit === 'pcs' ? 'selected' : ''}>حبة</option></select></div>
        <div class="f" id="sizeF"><label>يخص حجم (مل)</label><input type="number" step="any" name="size_ml" value="${m.size_ml ?? ''}" placeholder="اختياري"></div>
      </div>
      <div class="row">
        <div class="f"><label>${isNew ? 'الكمية الافتتاحية' : 'الكمية المتوفرة (جرد)'}</label><input type="number" step="any" name="stock" value="${m.stock}"></div>
        <div class="f"><label>تكلفة الوحدة (ر.س)</label><input type="number" step="any" name="avg_cost" value="${m.avg_cost}"></div>
        <div class="f"><label>الحد الأدنى للتنبيه</label><input type="number" step="any" name="min_stock" value="${m.min_stock}"></div>
      </div>
      ${!isNew ? '<p class="small muted">⚠️ تعديل الكمية أو التكلفة هنا يعتبر جرد/تصحيح يدوي. للشراء العادي استخدم فاتورة شراء عشان تنحسب التكلفة والمورد.</p>' : '<p class="small muted">لو المادة موجودة عندك من قبل، أدخل الكمية الحالية وتكلفتها. للشراء الجديد استخدم فاتورة شراء.</p>'}
      <label class="row" style="align-items:center;gap:6px"><input type="checkbox" name="active" ${m.active ? 'checked' : ''}> مفعّلة</label>
      <div class="f"><label>ملاحظات</label><input name="notes" value="${esc(m.notes || '')}"></div>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  const cat = dlg.body.querySelector('[name=category]');
  const unit = dlg.body.querySelector('[name=unit]');
  const syncUnit = () => {
    if (cat.value === 'liquid') unit.value = 'ml';
    else if (['bottle', 'box', 'bag'].includes(cat.value)) unit.value = 'pcs';
    dlg.body.querySelector('#sizeF').style.display = cat.value === 'liquid' ? 'none' : '';
  };
  cat.onchange = syncUnit;
  syncUnit();
  dlg.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(dlg.body);
    if (!d.name) throw new Error('أدخل اسم المادة');
    const row = {
      name: d.name, category: d.category, unit: d.unit,
      size_ml: d.category !== 'liquid' && d.size_ml ? Number(d.size_ml) : null,
      stock: Number(d.stock) || 0, avg_cost: Number(d.avg_cost) || 0, min_stock: Number(d.min_stock) || 0,
      active: d.active, notes: d.notes || null,
    };
    if (isNew) await q(sb.from('materials').insert(row));
    else await q(sb.from('materials').update(row).eq('id', m.id));
    toast('تم الحفظ');
    dlg.close();
    ctx.refresh();
  });
}
