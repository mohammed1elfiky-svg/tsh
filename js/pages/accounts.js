import { sb, q, rpc, state, money, sar, rateOf, accountById, KIND_LABELS, MANUAL_KINDS } from '../api.js';
import { $, esc, num, round, today, monthStart, modal, toast, busy, confirmDlg, options, formData, emptyRow } from '../ui.js';

export async function render(view, ctx) {
  const f = { account: '', from: monthStart(-1), to: today(), kind: '' };

  view.innerHTML = `
    <div class="page-head">
      <h1>الصناديق والمصارفة</h1>
      <div class="actions">
        <button class="btn" id="bDeposit">+ إيداع / رصيد افتتاحي</button>
        <button class="btn light" id="bWithdraw">− سحب</button>
        <button class="btn light" id="bTransfer">⇄ تحويل / مصارفة</button>
      </div>
    </div>
    <div class="grid" style="margin-bottom:16px">
      ${state.accounts.map((a) => `
        <div class="stat" style="cursor:pointer" data-acc="${a.id}">
          <div class="label">${a.kind === 'kuraimi' ? '🏦' : '💵'} ${esc(a.name)}</div>
          <div class="value ${a.balance < 0 ? 'out' : ''}">${money(a.balance, a.currency)}</div>
          ${a.currency !== 'SAR' ? `<div class="sub">≈ ${sar(a.balance_sar)}</div>` : ''}
        </div>`).join('')}
    </div>
    <div class="card">
      <h3>كشف الحركات</h3>
      <div class="filters">
        <div class="f"><label>الحساب</label><select id="fAcc">${options(state.accounts, 'id', (a) => a.name, '', 'كل الحسابات')}</select></div>
        <div class="f"><label>النوع</label><select id="fKind"><option value="">الكل</option>${Object.entries(KIND_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div class="f"><label>من</label><input type="date" id="fFrom" value="${f.from}"></div>
        <div class="f"><label>إلى</label><input type="date" id="fTo" value="${f.to}"></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>الحساب</th><th>النوع</th><th>البيان</th><th class="num">داخل</th><th class="num">خارج</th><th class="num">بالسعودي</th><th></th></tr></thead>
        <tbody id="txBody"></tbody>
        <tfoot id="txFoot"></tfoot>
      </table></div>
    </div>`;

  async function loadTx() {
    let qr = sb.from('transactions')
      .select('*, parties(name), employees(name)')
      .gte('date', f.from).lte('date', f.to)
      .order('date', { ascending: false }).order('id', { ascending: false }).limit(1000);
    if (f.account) qr = qr.eq('account_id', f.account);
    if (f.kind) qr = qr.eq('kind', f.kind);
    const rows = await q(qr);
    let tin = 0, tout = 0;
    $('#txBody').innerHTML = rows.length ? rows.map((t) => {
      const a = accountById(t.account_id);
      if (t.direction === 'in') tin += Number(t.amount_sar); else tout += Number(t.amount_sar);
      const who = t.parties?.name || t.employees?.name || '';
      const canDel = MANUAL_KINDS.includes(t.kind) && !t.sale_id && !t.purchase_id && !t.batch_id && !t.experiment_id && !t.return_id;
      return `<tr>
        <td>${t.date}</td>
        <td>${esc(a?.name || '')}</td>
        <td><span class="badge">${KIND_LABELS[t.kind] || t.kind}</span>${t.category ? ` <span class="small muted">${esc(t.category)}</span>` : ''}</td>
        <td class="wrap">${esc(who)} ${esc(t.notes || '')}</td>
        <td class="num in">${t.direction === 'in' ? money(t.amount, t.currency) : ''}</td>
        <td class="num out">${t.direction === 'out' ? money(t.amount, t.currency) : ''}</td>
        <td class="num muted">${sar(t.amount_sar)}</td>
        <td>${canDel ? `<button class="icon-btn" data-del="${t.id}" data-group="${t.transfer_group || ''}" title="حذف">🗑</button>` : ''}</td>
      </tr>`;
    }).join('') : emptyRow(8);
    $('#txFoot').innerHTML = rows.length ? `<tr><td colspan="4">الإجمالي (بالسعودي)</td><td class="num in">${sar(tin)}</td><td class="num out">${sar(tout)}</td><td class="num">${sar(tin - tout)}</td><td></td></tr>` : '';
  }

  view.addEventListener('click', async (e) => {
    const accCard = e.target.closest('[data-acc]');
    if (accCard) { $('#fAcc').value = accCard.dataset.acc; f.account = accCard.dataset.acc; loadTx(); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!(await confirmDlg('حذف هذه الحركة؟' + (del.dataset.group ? ' (سيتم حذف طرفي التحويل)' : ''), 'حذف'))) return;
      await busy(del, async () => {
        if (del.dataset.group) await q(sb.from('transactions').delete().eq('transfer_group', del.dataset.group));
        else await q(sb.from('transactions').delete().eq('id', del.dataset.del));
        toast('تم الحذف');
        ctx.refresh();
      });
    }
  });
  $('#fAcc').onchange = (e) => { f.account = e.target.value; loadTx(); };
  $('#fKind').onchange = (e) => { f.kind = e.target.value; loadTx(); };
  $('#fFrom').onchange = (e) => { f.from = e.target.value; loadTx(); };
  $('#fTo').onchange = (e) => { f.to = e.target.value; loadTx(); };

  $('#bDeposit').onclick = () => simpleTx('in', ctx);
  $('#bWithdraw').onclick = () => simpleTx('out', ctx);
  $('#bTransfer').onclick = () => transferDlg(ctx);

  await loadTx();
}

function simpleTx(direction, ctx) {
  const kinds = direction === 'in'
    ? [['deposit', 'إيداع (رأس مال / إضافة)'], ['opening', 'رصيد افتتاحي'], ['other_income', 'إيراد آخر (يدخل في الأرباح)']]
    : [['withdrawal', 'سحب (مسحوبات شخصية)']];
  const m = modal(direction === 'in' ? 'إيداع في حساب' : 'سحب من حساب', `
    <div class="form">
      <div class="row">
        <div class="f"><label>النوع</label><select name="kind">${kinds.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
        <div class="f"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
      </div>
      <div class="row">
        <div class="f"><label>الحساب</label><select name="account_id">${options(state.accounts, 'id', (a) => a.name)}</select></div>
        <div class="f"><label>المبلغ (بعملة الحساب)</label><input type="number" step="any" name="amount" required></div>
      </div>
      <div class="f"><label>ملاحظات</label><input name="notes"></div>
    </div>`, { footer: '<button class="btn" data-save>حفظ</button><button class="btn light" data-close>إلغاء</button>' });
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(m.body);
    if (!(Number(d.amount) > 0)) throw new Error('أدخل مبلغ صحيح');
    await q(sb.from('transactions').insert({
      date: d.date, account_id: Number(d.account_id), direction, amount: Number(d.amount),
      currency: 'SAR', rate: 0, amount_sar: 0, kind: d.kind, notes: d.notes || null,
    }));
    toast('تم الحفظ');
    m.close();
    ctx.refresh();
  });
}

function transferDlg(ctx) {
  const m = modal('تحويل / مصارفة بين الحسابات', `
    <div class="form">
      <div class="f"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
      <div class="row">
        <div class="f"><label>من حساب</label><select name="from">${options(state.accounts, 'id', (a) => `${a.name} (${money(a.balance, a.currency)})`)}</select></div>
        <div class="f"><label>المبلغ الخارج</label><input type="number" step="any" name="amount_from"></div>
      </div>
      <div class="row">
        <div class="f"><label>إلى حساب</label><select name="to">${options(state.accounts, 'id', (a) => `${a.name} (${money(a.balance, a.currency)})`, state.accounts[1]?.id)}</select></div>
        <div class="f"><label>المبلغ الداخل</label><input type="number" step="any" name="amount_to"></div>
      </div>
      <div class="hint muted small" id="trHint"></div>
      <div class="f"><label>ملاحظات</label><input name="notes" placeholder="مثلاً: صرافة عند ..."></div>
    </div>`, { footer: '<button class="btn" data-save>تنفيذ</button><button class="btn light" data-close>إلغاء</button>' });
  const b = m.body;
  const fromSel = b.querySelector('[name=from]');
  const toSel = b.querySelector('[name=to]');
  const aFrom = b.querySelector('[name=amount_from]');
  const aTo = b.querySelector('[name=amount_to]');
  let toEdited = false;
  function recalc() {
    const A = accountById(fromSel.value), B = accountById(toSel.value);
    if (!A || !B) return;
    if (!toEdited && aFrom.value) {
      const v = Number(aFrom.value) / rateOf(A.currency) * rateOf(B.currency);
      aTo.value = round(v, B.currency.startsWith('YER') ? 0 : 2);
    }
    const x = Number(aFrom.value), y = Number(aTo.value);
    let hint = A.currency === B.currency ? 'تحويل بنفس العملة' : `مصارفة: ${A.currency} ← ${B.currency}`;
    if (x > 0 && y > 0 && A.currency !== B.currency) {
      hint += ` — السعر الفعلي: 1 ${A.currency} = ${num(y / x, 4)} ${B.currency} (أو 1 ${B.currency} = ${num(x / y, 4)} ${A.currency})`;
    }
    $('#trHint').textContent = hint;
  }
  aFrom.oninput = recalc;
  aTo.oninput = () => { toEdited = !!aTo.value; recalc(); };
  fromSel.onchange = recalc;
  toSel.onchange = () => { toEdited = false; recalc(); };
  recalc();
  m.el.querySelector('[data-save]').onclick = (e) => busy(e.target, async () => {
    const d = formData(b);
    await rpc('create_transfer', {
      p_date: d.date, p_from: Number(d.from), p_to: Number(d.to),
      p_amount_from: Number(d.amount_from), p_amount_to: Number(d.amount_to), p_notes: d.notes || null,
    });
    toast('تم التحويل');
    m.close();
    ctx.refresh();
  });
}
