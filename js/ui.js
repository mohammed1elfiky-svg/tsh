// أدوات الواجهة المشتركة

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function num(n, d = 2) {
  const x = Number(n) || 0;
  return x.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
}

export function round(n, d = 2) {
  const f = 10 ** d;
  return Math.round((Number(n) || 0) * f) / f;
}

export function today() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

export function monthStart(offset = 0) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

export function monthEnd(offset = 0) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset + 1);
  d.setDate(0);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

export function fmtDate(s) {
  if (!s) return '';
  return String(s).slice(0, 10);
}

// ---------- Toast ----------
export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.textContent = msg;
  document.getElementById('toast-root').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 3000);
}

// ---------- Modal ----------
export function modal(title, bodyHtml, { wide = false, footer = '' } = {}) {
  const root = document.getElementById('modal-root');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}">
      <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close>✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(back);
  const close = () => {
    back.remove();
    document.body.classList.remove('printing-modal');
  };
  back.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });
  const m = back.querySelector('.modal');
  return { el: m, body: m.querySelector('.modal-body'), close };
}

export function confirmDlg(msg, okText = 'تأكيد') {
  return new Promise((resolve) => {
    const m = modal('تأكيد', `<p>${esc(msg)}</p>`, {
      footer: `<button class="btn danger" data-ok>${esc(okText)}</button><button class="btn light" data-close>إلغاء</button>`,
    });
    m.el.querySelector('[data-ok]').onclick = () => { m.close(); resolve(true); };
    m.el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(false)));
  });
}

export function printModal() {
  document.body.classList.add('printing-modal');
  window.print();
  setTimeout(() => document.body.classList.remove('printing-modal'), 500);
}

// تشغيل عملية مع تعطيل الزر وإظهار الخطأ
export async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), 'error');
    return undefined;
  } finally {
    if (btn) btn.disabled = false;
  }
}

// قراءة حقول نموذج كـ object
export function formData(root) {
  const o = {};
  $$('[name]', root).forEach((el) => {
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else o[el.name] = el.value.trim();
  });
  return o;
}

export function options(list, valueKey, labelFn, selected, placeholder) {
  let h = placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '';
  for (const it of list) {
    const v = it[valueKey];
    h += `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(labelFn(it))}</option>`;
  }
  return h;
}

export function emptyRow(cols, text = 'لا توجد بيانات') {
  return `<tr><td colspan="${cols}" class="empty">${esc(text)}</td></tr>`;
}
