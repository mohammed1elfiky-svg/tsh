import { sb, q, rpc, state, sar, money, materialLabel, variantLabel, UNIT_LABELS, CATEGORY_LABELS } from '../api.js';
import { $, $$, esc, num, today, toast, busy, confirmDlg, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const [openTx, openBatches] = await Promise.all([
    q(sb.from('transactions').select('account_id, amount, date').eq('kind', 'opening')),
    q(sb.from('batches').select('id, code, date, batch_items(variant_id, qty, unit_cost_sar)').eq('kind', 'opening')),
  ]);
  const openByAcc = {};
  for (const t of openTx) openByAcc[t.account_id] = (openByAcc[t.account_id] || 0) + Number(t.amount);
  const openByVar = {};
  for (const b of openBatches) for (const i of b.batch_items) openByVar[i.variant_id] = (openByVar[i.variant_id] || 0) + Number(i.qty);

  view.innerHTML = `
    <div class="page-head"><h1>الأرصدة الافتتاحية</h1></div>
    <p class="muted small">أدخل وضعك الحالي مرة وحدة عند بداية استخدام النظام. كل قسم له زر حفظ مستقل.</p>
    <div class="card">
      <div class="row"><div class="f" style="max-width:220px"><label>تاريخ البداية</label><input type="date" id="oDate" value="${today()}"></div></div>
    </div>

    <div class="card">
      <h3>١. النقد في الحسابات</h3>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>الحساب</th><th class="num">المسجّل سابقاً كرصيد افتتاحي</th><th>إضافة رصيد افتتاحي</th></tr></thead>
        <tbody>${state.accounts.filter((a) => a.active).map((a) => `<tr><td>${esc(a.name)}</td>
          <td class="num muted">${openByAcc[a.id] ? money(openByAcc[a.id], a.currency) : '—'}</td>
          <td><input type="number" step="any" data-acc="${a.id}" placeholder="0 ${esc(a.currency)}"></td></tr>`).join('')}</tbody>
      </table></div>
      <button class="btn" id="saveCash">حفظ النقد</button>
    </div>

    <div class="card">
      <h3>٢. المواد الخام <a class="btn light sm" href="#/materials">+ إضافة مواد</a></h3>
      <p class="small muted">الكمية الحالية الموجودة عندك وتكلفة الوحدة بالريال السعودي. الحفظ <b>يستبدل</b> الكمية والتكلفة الحالية.</p>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>المادة</th><th>النوع</th><th>الكمية</th><th>تكلفة الوحدة (ر.س)</th></tr></thead>
        <tbody>${state.materials.filter((m) => m.active).map((m) => `<tr><td>${esc(materialLabel(m))}</td><td class="small">${CATEGORY_LABELS[m.category]}</td>
          <td><input type="number" step="any" data-mq="${m.id}" value="${+m.stock}"> <span class="small muted">${UNIT_LABELS[m.unit]}</span></td>
          <td><input type="number" step="any" data-mc="${m.id}" value="${+m.avg_cost}"></td></tr>`).join('') || emptyRow(4, 'أضف المواد أولاً من صفحة المواد')}</tbody>
      </table></div>
      <button class="btn" id="saveMats">حفظ المواد</button>
    </div>

    <div class="card">
      <h3>٣. العطور الجاهزة <a class="btn light sm" href="#/products">+ إضافة عطور</a></h3>
      <p class="small muted">العطور المصنّعة الموجودة عندك الآن. تنحفظ كـ «دفعة افتتاحية» وتنباع أولاً قبل أي دفعة جديدة.</p>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>العطر</th><th class="num">مسجّل افتتاحي سابقاً</th><th>العدد</th><th>تكلفة الحبة (ر.س)</th></tr></thead>
        <tbody>${state.variants.filter((v) => v.active).map((v) => `<tr><td>${esc(variantLabel(v))}</td>
          <td class="num muted">${openByVar[v.id] ? num(openByVar[v.id]) : '—'}</td>
          <td><input type="number" step="1" data-vq="${v.id}" placeholder="0"></td>
          <td><input type="number" step="any" data-vc="${v.id}" placeholder="0"></td></tr>`).join('') || emptyRow(4, 'أضف العطور وأحجامها أولاً')}</tbody>
      </table></div>
      <button class="btn" id="saveStock">حفظ العطور الجاهزة</button>
      ${openBatches.length ? `<p class="small muted">الدفعات الافتتاحية المسجّلة: ${openBatches.map((b) => esc(b.code)).join('، ')} — تقدر تحذفها من صفحة التصنيع.</p>` : ''}
    </div>

    <div class="card">
      <h3>٤. ديون العملاء والموردين</h3>
      <p class="small muted">موجب = عليه لنا، سالب = له علينا (بالريال السعودي). الحفظ يستبدل الرصيد الافتتاحي.</p>
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>الاسم</th><th>النوع</th><th>الرصيد الافتتاحي (ر.س)</th></tr></thead>
        <tbody>${state.parties.filter((p) => p.active).map((p) => `<tr><td>${esc(p.name)}</td><td class="small">${p.kind === 'customer' ? 'عميل' : 'مورد/عامل'}</td>
          <td><input type="number" step="any" data-po="${p.id}" value="${+p.opening_sar}"></td></tr>`).join('') || emptyRow(3, 'أضف العملاء والموردين من صفحاتهم')}</tbody>
      </table></div>
      <button class="btn" id="saveParties">حفظ الديون</button>
    </div>`;

  const date = () => $('#oDate').value;

  $('#saveCash').onclick = (e) => busy(e.target, async () => {
    const rows = $$('[data-acc]', view).filter((i) => Number(i.value)).map((i) => ({
      date: date(), account_id: Number(i.dataset.acc), direction: Number(i.value) > 0 ? 'in' : 'out', amount: Math.abs(Number(i.value)),
      currency: 'SAR', rate: 0, amount_sar: 0, kind: 'opening', notes: 'رصيد افتتاحي',
    }));
    if (!rows.length) throw new Error('ما أدخلت أي مبلغ');
    await q(sb.from('transactions').insert(rows));
    toast('تم حفظ الأرصدة النقدية'); ctx.refresh();
  });

  $('#saveMats').onclick = (e) => busy(e.target, async () => {
    let n = 0;
    for (const m of state.materials.filter((x) => x.active)) {
      const qi = view.querySelector(`[data-mq="${m.id}"]`), ci = view.querySelector(`[data-mc="${m.id}"]`);
      if (!qi) continue;
      const stock = Number(qi.value) || 0, cost = Number(ci.value) || 0;
      if (stock !== Number(m.stock) || cost !== Number(m.avg_cost)) {
        await q(sb.from('materials').update({ stock, avg_cost: cost }).eq('id', m.id)); n++;
      }
    }
    toast(n ? `تم تحديث ${n} مادة` : 'ما فيه تغيير'); ctx.refresh();
  });

  $('#saveStock').onclick = (e) => busy(e.target, async () => {
    const items = $$('[data-vq]', view).filter((i) => Number(i.value) > 0).map((i) => ({
      variant_id: Number(i.dataset.vq), qty: Number(i.value), unit_cost_sar: Number(view.querySelector(`[data-vc="${i.dataset.vq}"]`).value) || 0,
    }));
    if (!items.length) throw new Error('ما أدخلت أي كمية');
    if (items.some((i) => !i.unit_cost_sar) && !(await confirmDlg('فيه أصناف بدون تكلفة — بتنحسب تكلفتها صفر والربح بيطلع غير دقيق. متابعة؟', 'متابعة'))) return;
    await rpc('create_opening_stock', { p: { date: date(), items } });
    toast('تم حفظ العطور الجاهزة'); ctx.refresh();
  });

  $('#saveParties').onclick = (e) => busy(e.target, async () => {
    let n = 0;
    for (const p of state.parties.filter((x) => x.active)) {
      const i = view.querySelector(`[data-po="${p.id}"]`);
      const v = Number(i?.value) || 0;
      if (i && v !== Number(p.opening_sar)) { await q(sb.from('parties').update({ opening_sar: v }).eq('id', p.id)); n++; }
    }
    toast(n ? `تم تحديث ${n}` : 'ما فيه تغيير'); ctx.refresh();
  });
}
