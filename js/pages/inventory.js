import { sb, q, rpc, state, sar, variantLabel, ADJ_KINDS } from '../api.js';
import { $, $$, esc, num, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  let tab = 'moves';
  const f = { from: monthStart(-2), to: today() };
  view.innerHTML = `
    <div class="page-head">
      <h1>مخزون العطور الجاهزة</h1>
      <div class="actions">
        <button class="btn" data-new="sample">+ عينة / تيستر</button>
        <button class="btn light" data-new="gift">+ هدية</button>
        <button class="btn light" data-new="damage">+ تالف / مكسور</button>
      </div>
    </div>
    <p class="muted small">العينات والهدايا تنحسب <b>مصروف تسويق</b>، والتالف وفروقات الجرد تنحسب <b>خسائر مخزون</b> — كلها تنخصم من صافي الربح بتكلفة الدفعة.</p>
    <div class="tabs" id="iTabs"><button data-t="moves" class="active">الحركات</button><button data-t="count">الجرد</button><button data-t="stock">الأرصدة</button></div>
    <div id="iOut"></div>`;

  async function draw() {
    const out = $('#iOut');
    if (tab === 'moves') {
      const rows = await q(sb.from('stock_adjustments').select('*').gte('date', f.from).lte('date', f.to).order('date', { ascending: false }).order('id', { ascending: false }));
      let mk = 0, ls = 0;
      out.innerHTML = `<div class="card">
        <div class="filters"><div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div><div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>التاريخ</th><th>النوع</th><th>الصنف</th><th class="num">الكمية</th><th class="num">التكلفة</th><th>ملاحظات</th><th></th></tr></thead>
          <tbody>${rows.length ? rows.map((r) => {
            if (['sample', 'gift'].includes(r.kind)) mk += Number(r.cost_sar); else ls += Number(r.cost_sar);
            return `<tr><td>${r.date}</td><td><span class="badge">${ADJ_KINDS[r.kind]}</span></td>
              <td>${esc(variantLabel(state.variants.find((v) => v.id === r.variant_id)))}</td>
              <td class="num ${r.qty < 0 ? 'out' : 'in'}">${r.qty > 0 ? '+' : ''}${num(r.qty)}</td><td class="num">${sar(r.cost_sar)}</td>
              <td class="wrap small">${esc(r.notes || '')}</td><td><button class="icon-btn" data-del="${r.id}">🗑</button></td></tr>`;
          }).join('') : emptyRow(7)}</tbody>
          <tfoot><tr><td colspan="7">تسويق (عينات وهدايا): <b>${sar(mk)}</b> — خسائر (تالف وجرد): <b>${sar(ls)}</b></td></tr></tfoot>
        </table></div></div>`;
      $('#fFrom').onchange = (e) => { f.from = e.target.value; draw(); };
      $('#fTo').onchange = (e) => { f.to = e.target.value; draw(); };
    }
    if (tab === 'count') {
      const vs = state.variants.filter((v) => v.active);
      out.innerHTML = `<div class="card">
        <p class="small muted">اكتب العدد الفعلي اللي عدّيته لكل صنف (الجاهز + اللي تحت التعتيق). الفرق ينسجّل تلقائياً كفرق جرد.</p>
        <div class="row"><div class="f" style="max-width:200px"><label>تاريخ الجرد</label><input type="date" id="cDate" value="${today()}"></div></div>
        <div class="table-wrap"><table class="lines">
          <thead><tr><th>الصنف</th><th class="num">في النظام</th><th>العدد الفعلي</th><th class="num">الفرق</th></tr></thead>
          <tbody>${vs.map((v) => { const sys = Number(v.qty) + Number(v.aging_qty || 0); return `<tr><td>${esc(variantLabel(v))}</td><td class="num">${num(sys)}</td>
            <td><input type="number" step="1" min="0" data-cnt="${v.id}" data-sys="${sys}" placeholder="${num(sys)}"></td><td class="num" data-diff="${v.id}"></td></tr>`; }).join('') || emptyRow(4)}</tbody>
        </table></div>
        <button class="btn" id="saveCount">حفظ الجرد</button></div>`;
      out.addEventListener('input', (e) => {
        const i = e.target.closest('[data-cnt]'); if (!i) return;
        const d = i.value === '' ? null : Number(i.value) - Number(i.dataset.sys);
        out.querySelector(`[data-diff="${i.dataset.cnt}"]`).innerHTML = d === null || d === 0 ? (d === 0 ? '✔' : '') : `<span class="${d < 0 ? 'out' : 'in'}">${d > 0 ? '+' : ''}${num(d)}</span>`;
      });
      $('#saveCount').onclick = (e) => busy(e.target, async () => {
        const diffs = $$('[data-cnt]', out).filter((i) => i.value !== '' && Number(i.value) !== Number(i.dataset.sys));
        if (!diffs.length) throw new Error('ما فيه فروقات');
        for (const i of diffs) {
          const d = Number(i.value) - Number(i.dataset.sys);
          await rpc('create_adjustment', { p: { kind: 'count', variant_id: Number(i.dataset.cnt), qty: Math.abs(d), direction: d > 0 ? 'in' : 'out', date: $('#cDate').value, notes: 'جرد' } });
        }
        toast(`تم تسجيل ${diffs.length} فرق جرد`);
        ctx.refresh();
      });
    }
    if (tab === 'stock') {
      const vs = state.variants.filter((v) => v.active);
      out.innerHTML = `<div class="card"><div class="table-wrap"><table>
        <thead><tr><th>الصنف</th><th class="num">جاهز للبيع</th><th class="num">تحت التعتيق</th><th class="num">القيمة</th></tr></thead>
        <tbody>${vs.map((v) => `<tr><td>${esc(variantLabel(v))}</td><td class="num">${num(v.qty)}</td><td class="num">${num(v.aging_qty || 0)}</td><td class="num">${sar(v.value_sar)}</td></tr>`).join('') || emptyRow(4)}</tbody>
      </table></div></div>`;
    }
  }

  $('#iTabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.t;
    view.querySelectorAll('#iTabs button').forEach((x) => x.classList.toggle('active', x === b));
    draw();
  };
  view.addEventListener('click', async (e) => {
    const n = e.target.closest('[data-new]');
    if (n) return newAdj(n.dataset.new, ctx);
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف الحركة؟ الكمية ترجع للمخزون.', 'حذف'))) return;
      busy(del, async () => { await rpc('delete_adjustment', { p_id: Number(del.dataset.del) }); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  await draw();
}

function newAdj(kind, ctx) {
  const vs = state.variants.filter((v) => v.active && Number(v.qty) + Number(v.aging_qty || 0) > 0);
  const m = modal(ADJ_KINDS[kind], `
    <div class="form">
      <div class="row"><div class="f"><label>التاريخ</label><input type="date" id="aDate" value="${today()}"></div></div>
      <div class="row">
        <div class="f"><label>الصنف</label><select id="aVar">${options(vs, 'id', (v) => `${variantLabel(v)} — متوفر ${num(Number(v.qty) + Number(v.aging_qty || 0))}`)}</select></div>
        <div class="f"><label>العدد</label><input type="number" min="1" step="1" id="aQty" value="1"></div>
      </div>
      <div class="f"><label>${kind === 'gift' ? 'لمن؟ (مشهور، عميل…)' : 'ملاحظات'}</label><input id="aNotes"></div>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    await rpc('create_adjustment', { p: { kind, variant_id: Number(m.body.querySelector('#aVar').value), qty: Number(m.body.querySelector('#aQty').value),
      date: m.body.querySelector('#aDate').value, notes: m.body.querySelector('#aNotes').value || null } });
    toast('تم الحفظ'); m.close(); ctx.refresh();
  });
}
