import { sb, q, state, sar, money, rateOf, accountById } from '../api.js';
import { $, esc, num, round, today, modal, toast, busy, confirmDlg, options, formData, emptyRow, printModal } from '../ui.js';

const TXT = {
  customer: { title: 'العملاء', one: 'عميل', pay: 'قبض من العميل', payKind: 'customer_receipt', payDir: 'in', back: 'رد مبلغ للعميل', backKind: 'customer_refund', backDir: 'out' },
  supplier: { title: 'الموردين والعمال', one: 'مورد / عامل', pay: 'دفع للمورد', payKind: 'supplier_payment', payDir: 'out', back: 'استرداد من المورد', backKind: 'supplier_refund', backDir: 'in' },
};

function balText(b, kind) {
  b = Number(b) || 0;
  if (Math.abs(b) < 0.005) return '<span class="muted">0</span>';
  if (b > 0) return `<span class="${kind === 'customer' ? 'in' : 'out'}">عليه ${sar(b)}</span>`;
  return `<span class="${kind === 'supplier' ? 'out' : 'in'}">له ${sar(-b)}</span>`;
}

export async function render(view, ctx) {
  const kind = ctx.page === 'suppliers' ? 'supplier' : 'customer';
  const T = TXT[kind];
  const list = state.parties.filter((p) => p.kind === kind);
  const totalBal = list.reduce((s, p) => s + Number(p.balance_sar), 0);

  view.innerHTML = `
    <div class="page-head">
      <h1>${T.title}</h1>
      <div class="actions"><button class="btn" id="bAdd">+ ${T.one} جديد</button></div>
    </div>
    <div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="label">العدد</div><div class="value">${list.length}</div></div>
      <div class="stat"><div class="label">${kind === 'customer' ? 'إجمالي المستحق لنا' : 'إجمالي المستحق علينا'}</div>
        <div class="value">${sar(kind === 'customer' ? totalBal : -totalBal)}</div></div>
    </div>
    <div class="card">
      <div class="filters"><div class="f"><label>بحث</label><input id="fSearch" placeholder="اسم أو جوال"></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>الاسم</th>${kind === 'customer' ? '<th>النوع</th>' : ''}<th>الجوال</th><th class="num">الرصيد</th><th></th></tr></thead>
        <tbody id="ptBody"></tbody>
      </table></div>
      <p class="small muted">${kind === 'customer' ? '«عليه» = مبلغ مستحق لنا عند العميل.' : '«له» = مبلغ مستحق علينا للمورد أو العامل (مشتريات آجلة أو أجور غير مدفوعة).'}</p>
    </div>`;

  function draw() {
    const s = $('#fSearch').value.trim();
    const rows = list.filter((p) => !s || p.name.includes(s) || (p.phone || '').includes(s));
    $('#ptBody').innerHTML = rows.length ? rows.map((p) => `<tr>
      <td>${esc(p.name)} ${!p.active ? '<span class="badge">موقوف</span>' : ''}</td>
      ${kind === 'customer' ? `<td><span class="badge ${p.customer_type === 'agent' ? 'black' : ''}">${p.customer_type === 'agent' ? 'وكيل' : 'تجزئة'}</span></td>` : ''}
      <td>${esc(p.phone || '')}</td>
      <td class="num">${balText(p.balance_sar, kind)}</td>
      <td>
        <button class="btn light sm" data-stmt="${p.id}">كشف حساب</button>
        <button class="btn sm" data-pay="${p.id}">${T.pay}</button>
        <button class="icon-btn" data-edit="${p.id}">✎</button>
        <button class="icon-btn" data-del="${p.id}">🗑</button>
      </td></tr>`).join('') : emptyRow(5);
  }
  $('#fSearch').oninput = draw;
  draw();

  view.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-stmt],[data-pay],[data-edit],[data-del]');
    if (!t) return;
    const id = t.dataset.stmt || t.dataset.pay || t.dataset.edit || t.dataset.del;
    const p = list.find((x) => String(x.id) === id);
    if (t.dataset.stmt) return statement(p, ctx);
    if (t.dataset.pay) return payDlg(p, false, ctx);
    if (t.dataset.edit) return editDlg(p, kind, ctx);
    if (t.dataset.del) {
      if (!(await confirmDlg(`حذف ${p.name}؟ (ما ينفع لو له عمليات — أوقفه بدل الحذف)`, 'حذف'))) return;
      busy(t, async () => { await q(sb.from('parties').delete().eq('id', p.id)); toast('تم الحذف'); ctx.refresh(); });
    }
  });
  $('#bAdd').onclick = () => editDlg(null, kind, ctx);
}

function partyForm(p, kind) {
  return `
    <div class="form">
      <div class="f"><label>الاسم</label><input name="name" value="${esc(p.name || '')}"></div>
      <div class="row">
        ${kind === 'customer' ? `<div class="f"><label>نوع العميل (يحدد السعر)</label><select name="customer_type">
          <option value="retail" ${p.customer_type !== 'agent' ? 'selected' : ''}>تجزئة — السعر الرسمي</option>
          <option value="agent" ${p.customer_type === 'agent' ? 'selected' : ''}>وكيل — سعر الوكلاء</option></select></div>` : ''}
        <div class="f"><label>الجوال</label><input name="phone" value="${esc(p.phone || '')}"></div>
      </div>
      <div class="f"><label>رصيد افتتاحي (ر.س)</label><input type="number" step="any" name="opening_sar" value="${p.opening_sar || 0}">
        <span class="hint">موجب = ${kind === 'customer' ? 'عليه لنا' : 'لنا عنده'}، سالب = ${kind === 'customer' ? 'له عندنا' : 'له علينا'}</span></div>
      <label class="row" style="align-items:center;gap:6px"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}> مفعّل</label>
      <div class="f"><label>ملاحظات</label><input name="notes" value="${esc(p.notes || '')}"></div>
    </div>`;
}

function editDlg(p, kind, ctx) {
  const isNew = !p;
  const m = modal(isNew ? `إضافة ${TXT[kind].one}` : `تعديل ${p.name}`, partyForm(p || {}, kind),
    { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(m.body);
    if (!d.name) throw new Error('أدخل الاسم');
    const row = { name: d.name, kind, customer_type: kind === 'customer' ? d.customer_type : null, phone: d.phone || null,
      opening_sar: Number(d.opening_sar) || 0, active: d.active, notes: d.notes || null };
    if (isNew) await q(sb.from('parties').insert(row));
    else await q(sb.from('parties').update(row).eq('id', p.id));
    toast('تم الحفظ');
    m.close();
    ctx.refresh();
  });
}

// إضافة سريعة من داخل فاتورة
export function quickParty(kind) {
  return new Promise((resolve) => {
    const m = modal(`إضافة ${TXT[kind].one}`, partyForm({}, kind),
      { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
    m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
      const d = formData(m.body);
      if (!d.name) throw new Error('أدخل الاسم');
      const [row] = await q(sb.from('parties').insert({ name: d.name, kind, customer_type: kind === 'customer' ? d.customer_type : null,
        phone: d.phone || null, opening_sar: Number(d.opening_sar) || 0, active: true, notes: d.notes || null }).select());
      state.parties.push({ ...row, balance_sar: row.opening_sar });
      m.close();
      resolve(row);
    });
    m.el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(null)));
  });
}

function payDlg(p, reverse, ctx) {
  const T = TXT[p.kind];
  const kindTx = reverse ? T.backKind : T.payKind;
  const dir = reverse ? T.backDir : T.payDir;
  const m = modal(`${reverse ? T.back : T.pay} — ${p.name}`, `
    <div class="form">
      <p>الرصيد الحالي: <b>${balText(p.balance_sar, p.kind)}</b></p>
      <div class="row">
        <div class="f"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
        <div class="f"><label>الحساب</label><select name="account_id">${options(state.accounts.filter((a) => a.active), 'id', (a) => `${a.name} (${money(a.balance, a.currency)})`)}</select></div>
      </div>
      <div class="f"><label>المبلغ (بعملة الحساب)</label><input type="number" step="any" name="amount"><span class="hint" id="pyHint"></span></div>
      <div class="f"><label>ملاحظات</label><input name="notes"></div>
      <button type="button" class="btn ghost sm" id="pyRev">${reverse ? T.pay : T.back} بدلاً من ذلك</button>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const acc = b.querySelector('[name=account_id]');
  const amt = b.querySelector('[name=amount]');
  const hint = () => {
    const a = accountById(acc.value);
    const bal = Math.abs(Number(p.balance_sar));
    b.querySelector('#pyHint').textContent = a ? `الرصيد بعملة الحساب: ${money(bal * rateOf(a.currency), a.currency)}` + (amt.value && a.currency !== 'SAR' ? ` — المبلغ ≈ ${sar(Number(amt.value) / rateOf(a.currency))}` : '') : '';
  };
  acc.onchange = hint; amt.oninput = hint; hint();
  b.querySelector('#pyRev').onclick = () => { m.close(); payDlg(p, !reverse, ctx); };
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(b);
    if (!(Number(d.amount) > 0)) throw new Error('أدخل مبلغ صحيح');
    await q(sb.from('transactions').insert({ date: d.date, account_id: Number(d.account_id), direction: dir, amount: Number(d.amount),
      currency: 'SAR', rate: 0, amount_sar: 0, kind: kindTx, party_id: p.id, notes: d.notes || null }));
    toast('تم الحفظ');
    m.close();
    ctx.refresh();
  });
}

async function statement(p, ctx) {
  const [sales, purchases, costs, txs] = await Promise.all([
    q(sb.from('sales').select('id, date, total, currency, total_sar').eq('customer_id', p.id)),
    q(sb.from('purchases').select('id, date, total_sar').eq('supplier_id', p.id)),
    q(sb.from('batch_costs').select('id, kind, description, total_amount, currency, total_sar, batches(id, code, date)').eq('party_id', p.id)),
    q(sb.from('transactions').select('id, date, direction, amount, currency, amount_sar, kind, notes, account_id').eq('party_id', p.id)),
  ]);
  const KL = { labor_piece: 'أجرة على الحبة', labor_batch: 'أجرة على الدفعة', misc: 'نثريات' };
  const rows = [];
  for (const s of sales) rows.push({ date: s.date, desc: `فاتورة بيع #${s.id}`, orig: money(s.total, s.currency), dr: Number(s.total_sar), cr: 0 });
  for (const s of purchases) rows.push({ date: s.date, desc: `فاتورة شراء #${s.id}`, orig: '', dr: 0, cr: Number(s.total_sar) });
  for (const c of costs) rows.push({ date: c.batches?.date, desc: `${KL[c.kind]} — دفعة ${c.batches?.code || ''} ${c.description || ''}`, orig: money(c.total_amount, c.currency), dr: 0, cr: Number(c.total_sar) });
  for (const t of txs) {
    const label = { sale_receipt: 'تحصيل', customer_receipt: 'قبض', customer_refund: 'رد مبلغ', purchase_payment: 'دفع فاتورة', supplier_payment: 'دفع', supplier_refund: 'استرداد', batch_cost: 'دفع أجرة' }[t.kind] || t.kind;
    rows.push({ date: t.date, desc: `${label} — ${accountById(t.account_id)?.name || ''} ${t.notes || ''}`, orig: money(t.amount, t.currency),
      dr: t.direction === 'out' ? Number(t.amount_sar) : 0, cr: t.direction === 'in' ? Number(t.amount_sar) : 0 });
  }
  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let bal = Number(p.opening_sar) || 0;
  const body = rows.map((r) => {
    bal += r.dr - r.cr;
    return `<tr><td>${r.date || ''}</td><td class="wrap">${esc(r.desc)}</td><td class="num small muted">${r.orig}</td>
      <td class="num">${r.dr ? sar(r.dr) : ''}</td><td class="num">${r.cr ? sar(r.cr) : ''}</td><td class="num">${balText(bal, p.kind)}</td></tr>`;
  }).join('');
  const m = modal(`كشف حساب — ${p.name}`, `
    <div class="invoice-head"><div><h2 style="margin:0">كشف حساب</h2><div>${esc(p.name)} ${p.phone ? '— ' + esc(p.phone) : ''}</div><div class="small">${today()}</div></div><img src="assets/logo.jpg"></div>
    <div class="table-wrap"><table>
      <thead><tr><th>التاريخ</th><th>البيان</th><th class="num">المبلغ الأصلي</th><th class="num">مدين (عليه)</th><th class="num">دائن (له)</th><th class="num">الرصيد</th></tr></thead>
      <tbody>
        <tr><td></td><td>رصيد افتتاحي</td><td></td><td></td><td></td><td class="num">${balText(p.opening_sar, p.kind)}</td></tr>
        ${body}
      </tbody>
      <tfoot><tr><td colspan="5">الرصيد النهائي</td><td class="num">${balText(bal, p.kind)}</td></tr></tfoot>
    </table></div>
    <p class="small muted">المبالغ محسوبة بالريال السعودي بسعر الصرف وقت كل عملية.</p>`,
  { wide: true, footer: `<button class="btn" data-pay>${TXT[p.kind].pay}</button><button class="btn light" data-print>طباعة</button><button class="btn light" data-close>إغلاق</button>` });
  m.el.querySelector('[data-print]').onclick = printModal;
  m.el.querySelector('[data-pay]').onclick = () => { m.close(); payDlg(p, false, ctx); };
}
