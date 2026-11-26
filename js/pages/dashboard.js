import { state, rpc, sar, money, sarMulti, rateLabel, variantLabel, materialLabel, UNIT_LABELS } from '../api.js';
import { esc, num, monthStart, today, emptyRow } from '../ui.js';

export async function render(view) {
  const pl = await rpc('profit_loss', { p_from: monthStart(), p_to: today() });
  const netSales = pl.sales - pl.returns;
  const gross = netSales - (pl.cogs - pl.returns_cost);
  const net = gross + pl.delivery_income + pl.other_income - pl.expenses - pl.salaries - pl.experiments - pl.marketing - pl.stock_loss;

  const totalSar = state.accounts.reduce((s, a) => s + Number(a.balance_sar), 0);
  const receivable = state.parties.filter((p) => p.balance_sar > 0.005).reduce((s, p) => s + Number(p.balance_sar), 0);
  const payable = state.parties.filter((p) => p.balance_sar < -0.005).reduce((s, p) => s - Number(p.balance_sar), 0);
  const matValue = state.materials.reduce((s, m) => s + Number(m.stock) * Number(m.avg_cost), 0);
  const prodValue = state.variants.reduce((s, v) => s + Number(v.value_sar), 0);
  const lowMats = state.materials.filter((m) => m.active && Number(m.stock) <= Number(m.min_stock));
  const stock = state.variants.filter((v) => v.active);

  view.innerHTML = `
    <div class="page-head">
      <h1>الرئيسية</h1>
      <div class="actions">
        <a class="btn" href="#/sales?new=1">+ فاتورة بيع</a>
        <a class="btn light" href="#/batches?new=1">+ دفعة تصنيع</a>
        <a class="btn light" href="#/expenses?new=1">+ مصروف</a>
      </div>
    </div>

    <div class="summary" style="margin-bottom:16px">
      <div class="muted small">إجمالي النقد في كل الحسابات (بسعر الصرف الحالي)</div>
      <div style="font-size:26px;font-weight:700;direction:ltr;text-align:right">${sar(totalSar)}</div>
      <div class="tri">
        ${state.currencies.map((c) => {
          const bal = state.accounts.filter((a) => a.currency === c.code).reduce((s, a) => s + Number(a.balance), 0);
          return `<div><span>${esc(c.name)}</span><b>${money(bal, c.code)}</b></div>`;
        }).join('')}
      </div>
    </div>

    <h3>الحسابات</h3>
    <div class="grid" style="margin-bottom:18px">
      ${state.accounts.filter((a) => a.active).map((a) => `
        <div class="stat">
          <div class="label">${a.kind === 'kuraimi' ? '🏦' : '💵'} ${esc(a.name)}</div>
          <div class="value ${a.balance < 0 ? 'out' : ''}">${money(a.balance, a.currency)}</div>
          ${a.currency !== 'SAR' ? `<div class="sub">≈ ${sar(a.balance_sar)}</div>` : ''}
        </div>`).join('')}
    </div>

    <h3>هذا الشهر</h3>
    <div class="grid" style="margin-bottom:18px">
      <div class="stat"><div class="label">المبيعات (${pl.sales_count} فاتورة)</div><div class="value">${sar(netSales)}</div>${pl.returns ? `<div class="sub">بعد مرتجعات ${sar(pl.returns)}</div>` : ''}</div>
      <div class="stat"><div class="label">تكلفة المبيعات</div><div class="value">${sar(pl.cogs - pl.returns_cost)}</div></div>
      <div class="stat"><div class="label">إجمالي الربح</div><div class="value ${gross < 0 ? 'out' : 'in'}">${sar(gross)}</div></div>
      <div class="stat"><div class="label">المصاريف + الرواتب</div><div class="value">${sar(pl.expenses + pl.salaries)}</div></div>
      <div class="stat"><div class="label">تجارب + عينات وهدايا + تالف</div><div class="value">${sar(pl.experiments + pl.marketing + pl.stock_loss)}</div></div>
      <div class="stat dark"><div class="label">صافي الربح</div><div class="value">${sar(net)}</div></div>
    </div>

    <div class="grid" style="margin-bottom:18px">
      <div class="stat"><div class="label">لنا عند العملاء</div><div class="value in">${sar(receivable)}</div></div>
      <div class="stat"><div class="label">علينا للموردين والعمال</div><div class="value out">${sar(payable)}</div></div>
      <div class="stat"><div class="label">قيمة مخزون المواد</div><div class="value">${sar(matValue)}</div></div>
      <div class="stat"><div class="label">قيمة المنتجات الجاهزة</div><div class="value">${sar(prodValue)}</div></div>
    </div>

    <div class="grid g2">
      <div class="card">
        <h3>مخزون المنتجات الجاهزة</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>المنتج</th><th class="num">المتوفر</th><th class="num">القيمة</th></tr></thead>
          <tbody>${stock.length ? stock.map((v) => `
            <tr><td>${esc(variantLabel(v))}</td>
            <td class="num">${Number(v.qty) <= 0 ? '<span class="badge red">نفد</span>' : num(v.qty)}${Number(v.aging_qty) ? ` <span class="badge amber">+${num(v.aging_qty)} تعتيق</span>` : ''}</td>
            <td class="num">${sar(v.value_sar)}</td></tr>`).join('') : emptyRow(3, 'أضف منتجات من صفحة المنتجات')}
          </tbody>
        </table></div>
      </div>
      <div class="card">
        <h3>مواد قاربت على النفاد</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>المادة</th><th class="num">المتوفر</th><th class="num">الحد الأدنى</th></tr></thead>
          <tbody>${lowMats.length ? lowMats.map((m) => `
            <tr><td>${esc(materialLabel(m))}</td>
            <td class="num out">${num(m.stock)} ${UNIT_LABELS[m.unit]}</td>
            <td class="num">${num(m.min_stock)}</td></tr>`).join('') : emptyRow(3, 'كل المواد متوفرة ✔')}
          </tbody>
        </table></div>
      </div>
    </div>

    <div class="card">
      <h3>أسعار الصرف الحالية <a class="btn light sm" href="#/settings">تعديل</a></h3>
      <div class="row">${state.currencies.filter((c) => c.code !== 'SAR').map((c) => `<span class="badge">${esc(rateLabel(c))}</span>`).join(' ')}</div>
    </div>
  `;
}
