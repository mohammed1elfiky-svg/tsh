import { sb, q, state, sar, money, rateOf, accountById } from '../api.js';
import { $, esc, num, round, today, modal, toast, busy, confirmDlg, options, formData, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const month = today().slice(0, 7);
  const f = { month };
  view.innerHTML = `
    <div class="page-head">
      <h1>الموظفين والرواتب</h1>
      <div class="actions"><button class="btn" id="bPay">+ صرف راتب</button><button class="btn light" id="bAdd">+ موظف</button></div>
    </div>
    <p class="muted small">الرواتب الشهرية تنحسب مصاريف عامة وتنخصم من صافي الربح. أجور عمال التصنيع سجّلها داخل الدفعة.</p>
    <div class="card">
      <h3>الموظفين</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>الاسم</th><th>الوظيفة</th><th class="num">الراتب</th><th>الجوال</th><th>حالة شهر <input type="month" id="fMonth" value="${month}" style="width:auto;padding:2px 6px"></th><th></th></tr></thead>
        <tbody id="empBody"></tbody>
      </table></div>
    </div>
    <div class="card">
      <h3>الرواتب المصروفة</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>الموظف</th><th>عن شهر</th><th>الحساب</th><th class="num">المبلغ</th><th class="num">بالسعودي</th><th>ملاحظات</th><th></th></tr></thead>
        <tbody id="salBody"></tbody><tfoot id="salFoot"></tfoot>
      </table></div>
    </div>`;

  async function load() {
    const year = f.month.slice(0, 4);
    const rows = await q(sb.from('transactions').select('*, employees(name)').eq('kind', 'salary')
      .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('date', { ascending: false }));
    const paidThisMonth = {};
    for (const t of rows) if (t.salary_month === f.month) paidThisMonth[t.employee_id] = (paidThisMonth[t.employee_id] || 0) + Number(t.amount_sar);
    $('#empBody').innerHTML = state.employees.length ? state.employees.map((e) => {
      const due = Number(e.salary) / rateOf(e.currency);
      const paid = paidThisMonth[e.id] || 0;
      const st = !e.active ? '<span class="badge">موقوف</span>' : paid >= due - 0.01 && due > 0 ? '<span class="badge green">مصروف ✔</span>'
        : paid > 0 ? `<span class="badge amber">جزئي ${sar(paid)}</span>` : '<span class="badge red">لم يُصرف</span>';
      return `<tr><td>${esc(e.name)}</td><td>${esc(e.job || '')}</td><td class="num">${money(e.salary, e.currency)}</td><td>${esc(e.phone || '')}</td>
        <td>${st}</td><td><button class="btn sm" data-pay="${e.id}">صرف</button><button class="icon-btn" data-edit="${e.id}">✎</button><button class="icon-btn" data-delemp="${e.id}">🗑</button></td></tr>`;
    }).join('') : emptyRow(6, 'أضف الموظفين');
    let tot = 0;
    $('#salBody').innerHTML = rows.length ? rows.map((t) => {
      tot += Number(t.amount_sar);
      return `<tr><td>${t.date}</td><td>${esc(t.employees?.name || '')}</td><td>${esc(t.salary_month || '')}</td><td>${esc(accountById(t.account_id)?.name || '')}</td>
        <td class="num">${money(t.amount, t.currency)}</td><td class="num">${sar(t.amount_sar)}</td><td class="wrap small">${esc(t.notes || '')}</td>
        <td><button class="icon-btn" data-del="${t.id}">🗑</button></td></tr>`;
    }).join('') : emptyRow(8);
    $('#salFoot').innerHTML = rows.length ? `<tr><td colspan="5">إجمالي رواتب ${year}</td><td class="num">${sar(tot)}</td><td colspan="2"></td></tr>` : '';
  }

  view.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-pay],[data-edit],[data-del],[data-delemp]');
    if (!t) return;
    if (t.dataset.pay) return payDlg(state.employees.find((x) => String(x.id) === t.dataset.pay), ctx, f.month);
    if (t.dataset.edit) return empDlg(state.employees.find((x) => String(x.id) === t.dataset.edit), ctx);
    if (t.dataset.del) {
      if (!(await confirmDlg('حذف هذا الراتب المصروف؟', 'حذف'))) return;
      busy(t, async () => { await q(sb.from('transactions').delete().eq('id', t.dataset.del)); toast('تم الحذف'); ctx.refresh(); });
    }
    if (t.dataset.delemp) {
      if (!(await confirmDlg('حذف الموظف؟ (ما ينفع لو له رواتب — أوقفه بدل الحذف)', 'حذف'))) return;
      busy(t, async () => { await q(sb.from('employees').delete().eq('id', t.dataset.delemp)); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  $('#fMonth').onchange = (e) => { f.month = e.target.value; load(); };
  $('#bAdd').onclick = () => empDlg(null, ctx);
  $('#bPay').onclick = () => payDlg(null, ctx, f.month);
  await load();
}

function empDlg(e, ctx) {
  const isNew = !e;
  e = e || { name: '', job: '', salary: 0, currency: 'SAR', phone: '', active: true, notes: '' };
  const m = modal(isNew ? 'موظف جديد' : 'تعديل موظف', `
    <div class="form">
      <div class="row"><div class="f"><label>الاسم</label><input name="name" value="${esc(e.name)}"></div>
        <div class="f"><label>الوظيفة</label><input name="job" value="${esc(e.job || '')}"></div></div>
      <div class="row"><div class="f"><label>الراتب الشهري</label><input type="number" step="any" name="salary" value="${e.salary}"></div>
        <div class="f"><label>العملة</label><select name="currency">${options(state.currencies, 'code', (c) => c.name, e.currency)}</select></div></div>
      <div class="f"><label>الجوال</label><input name="phone" value="${esc(e.phone || '')}"></div>
      <label class="row" style="align-items:center;gap:6px"><input type="checkbox" name="active" ${e.active ? 'checked' : ''}> على رأس العمل</label>
      <div class="f"><label>ملاحظات</label><input name="notes" value="${esc(e.notes || '')}"></div>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  m.el.querySelector('[data-save]').onclick = (ev) => busy(ev.target, async () => {
    const d = formData(m.body);
    if (!d.name) throw new Error('أدخل الاسم');
    const row = { name: d.name, job: d.job || null, salary: Number(d.salary) || 0, currency: d.currency, phone: d.phone || null, active: d.active, notes: d.notes || null };
    if (isNew) await q(sb.from('employees').insert(row)); else await q(sb.from('employees').update(row).eq('id', e.id));
    toast('تم الحفظ'); m.close(); ctx.refresh();
  });
}

function payDlg(emp, ctx, month) {
  const emps = state.employees.filter((x) => x.active);
  if (!emps.length) return toast('أضف موظف أولاً', 'error');
  const m = modal('صرف راتب', `
    <div class="form">
      <div class="row"><div class="f"><label>الموظف</label><select name="employee_id">${options(emps, 'id', (x) => `${x.name} — ${money(x.salary, x.currency)}`, emp?.id)}</select></div>
        <div class="f"><label>عن شهر</label><input type="month" name="salary_month" value="${month}"></div></div>
      <div class="row"><div class="f"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
        <div class="f"><label>من حساب</label><select name="account_id">${options(state.accounts.filter((a) => a.active), 'id', (a) => `${a.name} (${money(a.balance, a.currency)})`)}</select></div></div>
      <div class="f"><label>المبلغ (بعملة الحساب)</label><input type="number" step="any" name="amount"><span class="hint" id="slHint"></span></div>
      <div class="f"><label>ملاحظات</label><input name="notes" placeholder="مثلاً: سلفة / خصم / مكافأة"></div>
    </div>`, { footer: '<button class="btn" data-save>صرف</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const fill = () => {
    const e = emps.find((x) => String(x.id) === b.querySelector('[name=employee_id]').value);
    const a = accountById(b.querySelector('[name=account_id]').value);
    if (!e || !a) return;
    const v = Number(e.salary) / rateOf(e.currency) * rateOf(a.currency);
    b.querySelector('[name=amount]').value = round(v, a.currency.startsWith('YER') ? 0 : 2);
    b.querySelector('#slHint').textContent = e.currency !== a.currency ? `الراتب ${money(e.salary, e.currency)} محوّل بسعر الصرف الحالي` : '';
  };
  b.querySelector('[name=employee_id]').onchange = fill;
  b.querySelector('[name=account_id]').onchange = fill;
  fill();
  m.el.querySelector('[data-save]').onclick = (ev) => busy(ev.target, async () => {
    const d = formData(b);
    if (!(Number(d.amount) > 0)) throw new Error('أدخل مبلغ صحيح');
    await q(sb.from('transactions').insert({ date: d.date, account_id: Number(d.account_id), direction: 'out', amount: Number(d.amount),
      currency: 'SAR', rate: 0, amount_sar: 0, kind: 'salary', category: 'رواتب', employee_id: Number(d.employee_id), salary_month: d.salary_month, notes: d.notes || null }));
    toast('تم صرف الراتب'); m.close(); ctx.refresh();
  });
}
