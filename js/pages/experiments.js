import { sb, q, rpc, state, sar, money, rateOf, accountById, materialLabel, UNIT_LABELS } from '../api.js';
import { $, $$, esc, num, today, monthStart, modal, toast, busy, confirmDlg, options, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const f = { from: monthStart(-12), to: today() };
  view.innerHTML = `
    <div class="page-head">
      <h1>التجارب</h1>
      <div class="actions"><button class="btn" id="bNew">+ تجربة جديدة</button></div>
    </div>
    <p class="muted small">المواد والعلب المستخدمة في التجارب تنخصم من المخزون وتتسجّل خسارة مستقلة تنخصم من صافي ربح المشروع — وما تدخل في تكلفة المنتجات.</p>
    <div class="card">
      <div class="filters">
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>التجربة</th><th>المواد المستخدمة</th><th class="num">الخسارة</th><th></th></tr></thead>
        <tbody id="eBody"></tbody><tfoot id="eFoot"></tfoot>
      </table></div>
    </div>`;

  async function load() {
    const rows = await q(sb.from('experiments').select('*, experiment_items(qty, total_sar, materials(name, unit, size_ml)), transactions(amount, currency)')
      .gte('date', f.from).lte('date', f.to).order('date', { ascending: false }));
    let tot = 0;
    $('#eBody').innerHTML = rows.length ? rows.map((x) => {
      tot += Number(x.total_cost_sar);
      return `<tr><td>${x.date}</td><td class="wrap"><b>${esc(x.title)}</b>${x.notes ? `<div class="small muted">${esc(x.notes)}</div>` : ''}</td>
        <td class="wrap small">${x.experiment_items.map((i) => `${esc(materialLabel(i.materials))} × ${num(i.qty)} ${UNIT_LABELS[i.materials.unit]}`).join('، ')}
          ${x.transactions.map((t) => ` + نقد ${money(t.amount, t.currency)}`).join('')}</td>
        <td class="num out">${sar(x.total_cost_sar)}</td>
        <td><button class="icon-btn" data-del="${x.id}">🗑</button></td></tr>`;
    }).join('') : emptyRow(5);
    $('#eFoot').innerHTML = rows.length ? `<tr><td colspan="3">إجمالي خسائر التجارب</td><td class="num">${sar(tot)}</td><td></td></tr>` : '';
  }
  view.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (!del) return;
    if (!(await confirmDlg('حذف التجربة؟ سترجع المواد للمخزون.', 'حذف'))) return;
    busy(del, async () => { await rpc('delete_experiment', { p_id: Number(del.dataset.del) }); toast('تم الحذف'); ctx.refresh(); });
  });
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => newExp(ctx);
  await load();
}

function newExp(ctx) {
  const mats = state.materials.filter((m) => m.active);
  const m = modal('تجربة جديدة', `
    <div class="form">
      <div class="row">
        <div class="f"><label>اسم التجربة</label><input id="xTitle" placeholder="مثلاً: تجربة تركيبة عود + ورد"></div>
        <div class="f"><label>التاريخ</label><input type="date" id="xDate" value="${today()}"></div>
      </div>
      <table class="lines"><thead><tr><th>المادة</th><th>الكمية</th><th class="num">التكلفة</th><th></th></tr></thead><tbody id="xLines"></tbody></table>
      <div><button class="btn light sm" id="xAdd" type="button">+ مادة</button></div>
      <div class="row">
        <div class="f"><label>مصروف نقدي إضافي للتجربة (اختياري)</label><select id="xAcc"><option value="">بدون</option>${options(state.accounts.filter((a) => a.active), 'id', (a) => a.name)}</select></div>
        <div class="f"><label>المبلغ</label><input type="number" step="any" id="xCash"></div>
      </div>
      <div class="summary"><span class="small muted">إجمالي الخسارة</span><div id="xTotal" style="font-size:20px;font-weight:700">0</div></div>
      <div class="f"><label>ملاحظات / النتيجة</label><textarea id="xNotes"></textarea></div>
    </div>`, { wide: true, footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const line = () => `<tr><td style="min-width:260px"><select data-k="material_id">${options(mats, 'id', (x) => `${materialLabel(x)} — ${num(x.stock)} ${UNIT_LABELS[x.unit]}`, '', 'اختر مادة')}</select></td>
    <td><input type="number" step="any" data-k="qty"></td><td class="num small" data-cost></td><td><button class="icon-btn" data-rm type="button">✕</button></td></tr>`;
  const recalc = () => {
    let t = 0;
    $$('#xLines tr', b).forEach((tr) => {
      const mm = mats.find((x) => String(x.id) === tr.querySelector('[data-k=material_id]').value);
      const c = mm ? (Number(tr.querySelector('[data-k=qty]').value) || 0) * Number(mm.avg_cost) : 0;
      tr.querySelector('[data-cost]').textContent = c ? sar(c) : '';
      t += c;
    });
    const acc = accountById(b.querySelector('#xAcc').value);
    if (acc) t += (Number(b.querySelector('#xCash').value) || 0) / rateOf(acc.currency);
    b.querySelector('#xTotal').textContent = sar(t);
  };
  b.querySelector('#xAdd').onclick = () => b.querySelector('#xLines').insertAdjacentHTML('beforeend', line());
  b.querySelector('#xLines').insertAdjacentHTML('beforeend', line());
  b.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); recalc(); } });
  b.addEventListener('input', recalc);
  b.addEventListener('change', recalc);
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const items = $$('#xLines tr', b).map((tr) => ({ material_id: tr.querySelector('[data-k=material_id]').value, qty: Number(tr.querySelector('[data-k=qty]').value) }))
      .filter((i) => i.material_id && i.qty > 0);
    const acc = b.querySelector('#xAcc').value;
    const cash = Number(b.querySelector('#xCash').value) || 0;
    if (!items.length && !(acc && cash)) throw new Error('أضف مواد أو مصروف للتجربة');
    await rpc('create_experiment', { p: {
      title: b.querySelector('#xTitle').value.trim(), date: b.querySelector('#xDate').value, items,
      account_id: acc, cash_amount: acc ? cash : null, notes: b.querySelector('#xNotes').value || null,
    } });
    toast('تم حفظ التجربة');
    m.close();
    ctx.refresh();
  });
}
