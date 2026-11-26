import { sb, q, state, sar, money, rateOf, accountById, EXPENSE_CATEGORIES } from '../api.js';
import { $, esc, today, monthStart, modal, toast, busy, confirmDlg, options, formData, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const f = { from: monthStart(), to: today(), cat: '' };
  view.innerHTML = `
    <div class="page-head">
      <h1>المصاريف العامة</h1>
      <div class="actions"><button class="btn" id="bNew">+ مصروف</button></div>
    </div>
    <p class="muted small">المصاريف العامة (إيجار، إعلانات، كهرباء…) تنخصم من صافي الربح. مصاريف الدفعة نفسها (نثريات وأجور التصنيع) سجّلها داخل الدفعة عشان تدخل في تكلفة المنتج.</p>
    <div class="card">
      <div class="filters">
        <div class="f"><label>التصنيف</label><select id="fCat"><option value="">الكل</option>${EXPENSE_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></div>
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div id="catSum" class="row" style="margin-bottom:10px"></div>
      <div class="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>التصنيف</th><th>البيان</th><th>الحساب</th><th class="num">المبلغ</th><th class="num">بالسعودي</th><th></th></tr></thead>
        <tbody id="xBody"></tbody><tfoot id="xFoot"></tfoot>
      </table></div>
    </div>`;

  async function load() {
    let qr = sb.from('transactions').select('*').eq('kind', 'expense').gte('date', f.from).lte('date', f.to).order('date', { ascending: false });
    if (f.cat) qr = qr.eq('category', f.cat);
    const rows = await q(qr);
    let tot = 0;
    const byCat = {};
    $('#xBody').innerHTML = rows.length ? rows.map((t) => {
      tot += Number(t.amount_sar);
      byCat[t.category || 'أخرى'] = (byCat[t.category || 'أخرى'] || 0) + Number(t.amount_sar);
      return `<tr><td>${t.date}</td><td><span class="badge">${esc(t.category || 'أخرى')}</span></td><td class="wrap">${esc(t.notes || '')}</td>
        <td>${esc(accountById(t.account_id)?.name || '')}</td><td class="num">${money(t.amount, t.currency)}</td><td class="num">${sar(t.amount_sar)}</td>
        <td><button class="icon-btn" data-del="${t.id}">🗑</button></td></tr>`;
    }).join('') : emptyRow(7);
    $('#xFoot').innerHTML = rows.length ? `<tr><td colspan="5">الإجمالي</td><td class="num">${sar(tot)}</td><td></td></tr>` : '';
    $('#catSum').innerHTML = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<span class="badge">${esc(c)}: ${sar(v)}</span>`).join(' ');
  }
  view.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (!del) return;
    if (!(await confirmDlg('حذف هذا المصروف؟', 'حذف'))) return;
    busy(del, async () => { await q(sb.from('transactions').delete().eq('id', del.dataset.del)); toast('تم الحذف'); ctx.refresh(); });
  });
  $('#fCat').onchange = (e) => { f.cat = e.target.value; load(); };
  $('#fFrom').onchange = (e) => { f.from = e.target.value; load(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; load(); };
  $('#bNew').onclick = () => newExpense(ctx);
  await load();
  if (location.hash.includes('new=1')) { history.replaceState(null, '', '#/expenses'); newExpense(ctx); }
}

function newExpense(ctx) {
  const m = modal('مصروف جديد', `
    <div class="form">
      <div class="row">
        <div class="f"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
        <div class="f"><label>التصنيف</label><input name="category" list="catList" placeholder="اختر أو اكتب">
          <datalist id="catList">${EXPENSE_CATEGORIES.map((c) => `<option value="${c}">`).join('')}</datalist></div>
      </div>
      <div class="row">
        <div class="f"><label>من حساب</label><select name="account_id">${options(state.accounts.filter((a) => a.active), 'id', (a) => `${a.name} (${money(a.balance, a.currency)})`)}</select></div>
        <div class="f"><label>المبلغ (بعملة الحساب)</label><input type="number" step="any" name="amount"><span class="hint" id="exHint"></span></div>
      </div>
      <div class="f"><label>البيان</label><input name="notes" placeholder="مثلاً: إيجار شهر نوفمبر"></div>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const hint = () => {
    const a = accountById(b.querySelector('[name=account_id]').value);
    const v = Number(b.querySelector('[name=amount]').value);
    b.querySelector('#exHint').textContent = a && v && a.currency !== 'SAR' ? `≈ ${sar(v / rateOf(a.currency))}` : '';
  };
  b.addEventListener('input', hint); b.addEventListener('change', hint);
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(b);
    if (!(Number(d.amount) > 0)) throw new Error('أدخل مبلغ صحيح');
    await q(sb.from('transactions').insert({ date: d.date, account_id: Number(d.account_id), direction: 'out', amount: Number(d.amount),
      currency: 'SAR', rate: 0, amount_sar: 0, kind: 'expense', category: d.category || 'أخرى', notes: d.notes || null }));
    toast('تم حفظ المصروف');
    m.close();
    ctx.refresh();
  });
}
