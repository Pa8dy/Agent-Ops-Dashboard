/* Theme Lab: renders the real page renderer with sample data so a theme can be checked in every state. */
(function () {
  'use strict';
  var params = new URLSearchParams(location.search), id = params.get('theme') || 'neon';
  var smp = Sample.build(Date.now()), full = smp.snapshot;
  var zero = { in: 0, out: 0, cr: 0, cw: 0, cost: 0 };
  var empty = Object.assign({}, full, { sessions: [], feed: [], alerts: [], collisions: [], repos: [], history: [], totals: zero, limits: { five: null, seven: null, asOf: 0 },
    today: { tools: 0, fails: 0, asks: 0, askMs: 0, waitMs: 0, workMs: 0, longestWaitMs: 0, topFiles: [] }, agentTypes: { rows: [], total: { cost: 0, tokens: 0 } }, activity: new Array(60).fill(0) });
  function fj(url) {
    if (/^\/api\/agent\//.test(url)) return Promise.resolve(Object.assign({}, Sample.AGENT, { startTs: Date.now() - 300000, endTs: Date.now() - 170000 }));
    var m = /^\/api\/session\/([^/]+)\/detail/.exec(url);
    if (m) { var d = smp.details[decodeURIComponent(m[1])]; return Promise.resolve(d ? d.data : { error: 'unknown' }); }
    var v3m = Sample.v3Mock(url, full); if (v3m) return Promise.resolve(v3m);
    if (/^\/api\/agent-types/.test(url)) return Promise.resolve({ range: 'week', rows: full.agentTypes.rows, total: full.agentTypes.total });
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); });
  }
  var app = AgentOps.createApp({ root: document.getElementById('preview'), overlay: document.getElementById('overlay'), live: false, S: full, details: smp.details, fetchJson: fj, post: function (url) { return Promise.resolve(Sample.v3Mock(url, full) || { ok: true }); }, themeId: id });
  app.start();
  document.getElementById('lab-path').textContent = '/theme-lab?theme=' + id + ' · sample data, every state';

  var sel = document.getElementById('lab-theme'), checks = document.getElementById('lab-checks');
  function line(kind, text) { var d = document.createElement('div'), b = document.createElement('b'); b.className = kind.toLowerCase(); b.textContent = kind; var s = document.createElement('span'); s.textContent = text; d.appendChild(b); d.appendChild(s); checks.appendChild(d); }
  function rgb(s) { var m = /(\d+)[, ]+(\d+)[, ]+(\d+)/.exec(s); return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]; }
  function lum(c) { var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function runChecks() {
    checks.textContent = '';
    var t = app.themes().filter(function (x) { return x.id === app.current(); })[0];
    document.getElementById('lab-same').textContent = 'Same checks as: node theme-check.js ' + app.current();
    if (!t) { line('WARN', 'Theme list not available from the server.'); }
    else if (t.error) line('FAIL', t.error);
    else {
      line('PASS', 'theme.json valid, contract ' + t.contract);
      line('PASS', 'No scripts, event attributes or remote URLs');
      (t.warnings || []).forEach(function (w) { line('WARN', w); });
      if (!(t.warnings || []).length) line('PASS', 'No warnings from theme-check');
    }
    // probe the live colours of each state
    var pr = document.getElementById('lab-probes'), cols = {};
    pr.textContent = '';
    ['work', 'wait', 'ask', 'done', 'idle', 'ended', 'fail'].forEach(function (k) {
      var v = getComputedStyle(document.documentElement).getPropertyValue('--' + k).trim(); cols[k] = v;
      var s = document.createElement('span'); s.textContent = k.toUpperCase(); s.style.setProperty('--probe', /^#|^rgb/i.test(v) ? v : '#888'); pr.appendChild(s);
    });
    var ks = Object.keys(cols), bad = [];
    for (var a = 0; a < ks.length; a++) for (var b = a + 1; b < ks.length; b++) {
      var x = cols[ks[a]], y = cols[ks[b]]; if (!x || !y) continue;
      var cx = x.charAt(0) === '#' ? hex(x) : rgb(x), cy = y.charAt(0) === '#' ? hex(y) : rgb(y);
      var r = (Math.max(lum(cx), lum(cy)) + .05) / (Math.min(lum(cx), lum(cy)) + .05), dd = Math.hypot(cx[0] - cy[0], cx[1] - cy[1], cx[2] - cy[2]);
      if (r < 1.5 && dd < 60) bad.push(ks[a] + ' and ' + ks[b] + ' look alike (' + r.toFixed(1) + ':1 apart)');
    }
    if (bad.length) bad.forEach(function (m) { line('WARN', m); }); else line('PASS', 'Every state colour is visibly different');
  }
  function hex(h) { h = h.slice(1); if (h.length === 3) h = h.replace(/./g, '$&$&'); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function fillSelect() {
    sel.textContent = '';
    app.themes().forEach(function (t) { var o = document.createElement('option'); o.value = t.id; o.textContent = String(t.name || t.id).toUpperCase(); if (t.id === app.current()) o.selected = true; sel.appendChild(o); });
  }
  function boot() {
    fetch('/api/themes', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function () { return app.loadThemes(); }).then(function () { fillSelect(); })
      .catch(function () { fillSelect(); });
    var n = 0, iv = setInterval(function () { if (app.ready() || ++n > 40) { clearInterval(iv); fillSelect(); runChecks(); } }, 200);
  }
  boot();
  sel.addEventListener('change', function () {
    var u = new URL(location.href); u.searchParams.set('theme', sel.value); history.replaceState(null, '', u);
    document.getElementById('lab-path').textContent = '/theme-lab?theme=' + sel.value + ' · sample data, every state';
    app.setTheme(sel.value, false).then(function () { setTimeout(runChecks, 250); });
  });
  function group(attr, fn) { var btns = document.querySelectorAll('.lab-seg button[' + attr + ']'); btns.forEach(function (b) { b.addEventListener('click', function () { btns.forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); fn(b.getAttribute(attr)); }); }); }
  group('data-w', function (v) { document.getElementById('lab-frame').classList.toggle('narrow', v === 'narrow'); });
  group('data-d', function (v) { app.setSnapshot(v === 'empty' ? empty : full); });
  group('data-v', function (v) { app.setView(v); });
  fetch('/web/theme-prompt.md', { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) { document.getElementById('lab-prompt').textContent = t; }).catch(function () { document.getElementById('lab-prompt').textContent = 'Could not load the prompt. It is also in THEME-PROMPT.md.'; });
  document.getElementById('lab-copy').addEventListener('click', function () {
    var b = this, txt = document.getElementById('lab-prompt').textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { b.textContent = 'COPIED'; }, function () { var r = document.createRange(); r.selectNodeContents(document.getElementById('lab-prompt')); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = 'SELECTED, PRESS CTRL+C'; });
    setTimeout(function () { b.textContent = 'COPY AGENT PROMPT'; }, 2000);
  });
})();
