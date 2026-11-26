// صفحة العامل: حاسبة التركيبة (بدون تسجيل دخول وبدون أسعار)
(function () {
  var URL_ = 'https://usysfjowaqvcvrqlxfuc.supabase.co';
  var KEY = 'sb_publishable_d85dmZXDlz_wOTqhBYYm0A_MW-knYEk';
  var app = document.getElementById('app');
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n, d) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: d == null ? 1 : d }); };
  var token = new URLSearchParams(location.search).get('t');
  if (!token) { app.innerHTML = '<div class="card err">الرابط غير صحيح</div>'; return; }

  var sb = window.supabase.createClient(URL_, KEY);
  sb.rpc('get_recipe_public', { p_token: token }).then(function (res) {
    var r = res.data;
    if (res.error || !r) { app.innerHTML = '<div class="card err">الرابط غير صالح أو تم إيقافه</div>'; return; }
    var sizes = r.sizes || [];
    var items = r.items || [];
    app.innerHTML =
      '<div class="card"><h1>' + esc(r.product) + '</h1><div class="muted">نسخة التركيبة ' + r.version + ' — ' + String(r.updated).slice(0, 10) + '</div>' +
      '<div style="margin-top:8px">' + items.map(function (i) { return '<span class="badge">' + esc(i.label) + ': <b>' + fmt(i.percent, 2) + '%</b></span>'; }).join('') + '</div></div>' +
      '<div class="card"><table><thead><tr><th>الحجم</th><th>عدد الحبات</th></tr></thead><tbody>' +
      sizes.map(function (s) { return '<tr><td><b>' + fmt(s) + ' مل</b></td><td><input type="number" inputmode="numeric" min="0" data-sz="' + s + '" placeholder="0"></td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div id="out"></div>' +
      (r.aging_days ? '<div class="card"><b>مدة التعتيق:</b> ' + r.aging_days + ' يوم</div>' : '') +
      (r.notes ? '<div class="card"><b>ملاحظات التصنيع</b><div class="notes">' + esc(r.notes) + '</div></div>' : '');

    function draw() {
      var total = 0, count = 0;
      document.querySelectorAll('[data-sz]').forEach(function (i) {
        var q = Number(i.value) || 0;
        total += q * Number(i.dataset.sz);
        count += q;
      });
      var out = document.getElementById('out');
      if (!total) { out.innerHTML = ''; return; }
      out.innerHTML = '<div class="res"><div class="muted" style="color:#aaa">إجمالي الخلطة: ' + fmt(total) + ' مل — ' + fmt(count, 0) + ' حبة</div>' +
        items.map(function (i) {
          return '<div class="row"><span>' + esc(i.label) + ' <small style="color:#aaa">(' + fmt(i.percent, 2) + '%)</small></span><b>' + fmt(total * i.percent / 100) + ' مل</b></div>';
        }).join('') + '</div>';
    }
    app.addEventListener('input', draw);
  });
})();
