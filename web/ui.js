/* Agent Ops page: state, live connection, theme loading, patching, popovers, drawer, notifications.
   createApp({root, overlay, live, S, fetchJson}) is used by index.html (live) and the Theme Lab (sample data). */
(function (root) {
  'use strict';
  var Tpl = root.Tpl, VM = root.VM, esc = Tpl.esc, F = VM.fmt;
  var PARTS = ['layout', 'header', 'kpi', 'alert', 'session', 'mainAgent', 'agentCard', 'lineageTurn', 'limitCard', 'repoPanel', 'feedItem', 'statsPanel', 'filesPanel', 'agentTypes', 'drawer', 'sideCard', 'screens', 'permission', 'awayCard', 'history', 'historyRow', 'replay', 'projects', 'projectRow', 'projectPage', 'ambient', 'ambientTile', 'constellation', 'codemap'];
  var COLOR_KEYS = { bg: 1, panel: 1, card: 1, line: 1, line2: 1, text: 1, hi: 1, dim: 1, mid: 1, work: 1, wait: 1, ask: 1, done: 1, idle: 1, ended: 1, fail: 1, track: 1, modelOpus: 'model-opus', modelSonnet: 'model-sonnet', modelHaiku: 'model-haiku', modelOther: 'model-other' };
  var COLOR_OK = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%\/]+\)|hsla?\([\d\s.,%deg\/]+\)|transparent)$/i;
  var NOTICE_KINDS = [['ask', 'Needs you'], ['done', 'Turn finished (over 60 s)'], ['fail', 'Turn failed'], ['alert', 'Loop or stuck alert'], ['limit', 'Limit warning (80% and 95%)'], ['subdone', 'Subagent finished']];

  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable: keep going in memory */ } return null; }
  var tokenMeta = typeof document !== 'undefined' && document.querySelector('meta[name="agent-ops-token"]'), TOKEN = tokenMeta ? tokenMeta.getAttribute('content') || '' : '';
  function jget(url, init) {
    return fetch(url, Object.assign({ cache: 'no-store' }, init || {})).then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok && !b.error) b.error = 'HTTP ' + r.status; return b; }); });
  }

  function createApp(opts) {
    var live = opts.live !== false, rootEl = opts.root, overlay = opts.overlay, fetchJson = opts.fetchJson || jget;
    // Every state-changing request carries the action token from the page's own meta tag.
    var post = opts.post || function (url, body) { return jget(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AO-Token': TOKEN }, body: JSON.stringify(body || {}) }); };
    var S = opts.S || null, linked = opts.live === false, skew = 0, pointerDown = false, quiet = true, seen = {};
    var settings = Object.assign({ theme: '', viewMode: '', notifyOn: false, always: false, sound: false, ambientSound: false, muted: {}, lastNotice: 0, notify: { ask: true, done: true, fail: true, alert: true, limit: true, subdone: false } }, live ? store('agentops.page.v1') || {} : {});
    settings.notify = Object.assign({ ask: true, done: true, fail: true, alert: true, limit: true, subdone: false }, settings.notify);
    settings.muted = settings.muted || {};
    settings.side = Object.assign({ mode: 'cards' }, settings.side);
    settings.side.open = Object.assign({ types: true, today: true, files: false, activity: false }, settings.side.open);
    function save() { if (live) store('agentops.page.v1', settings); }
    var view = { mode: {}, range: {}, expanded: {}, hlFile: '', hlAgents: null, hlKeys: null, fly: '' };
    var details = opts.details || {}, detailBusy = {}, agentTypes = { range: 'today', week: null };
    var v3 = root.V3.create({ live: live, rootEl: rootEl, overlay: overlay, S: function () { return S; }, ctx: function () { return S ? ctx() : null; }, R: function (p, v, c) { return R(p, v, c); }, schedule: function () { schedule(); }, jump: function (sid) { jump(sid); },
      beep: function (k) { beep(k); }, fetchJson: fetchJson, post: post, store: store, settings: settings, save: save, closeDrawer: function () { if (drawer) closeDrawer(); }, closePop: function () { if (pop) setPop(null); },
      togglePop: function (p) { setPop(pop && pop.type === p.type ? null : p); } });
    var themes = [], installResults = [], theme = null, baseTheme = null, themeToken = 0, themeId = 'neon';
    var drawer = null, pop = null, es = null, lastFav = '', slotEls = null, layoutKey = '', lastRender = 0, rafId = 0, files = null;

    // ---------- theme loading ----------
    function fetchTheme(id, bust) {
      var q = bust ? '?v=' + Date.now() : '';
      return fetchJson('/themes/' + encodeURIComponent(id) + '/theme.json' + q).then(function (j) {
        if (j.error) throw new Error(j.error);
        var names = id === 'neon' ? PARTS : (j.templates || []).filter(function (p) { return PARTS.indexOf(p) >= 0; });
        return Promise.all(names.map(function (n) {
          return fetch('/themes/' + encodeURIComponent(id) + '/templates/' + n + '.html' + q, { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
            if (!t) return null;
            try { return [n, Tpl.parse(Tpl.sanitize(t))]; } catch (e) { if (root.console) console.warn('Theme ' + id + ' template ' + n + ': ' + e.message); return null; }
          }).catch(function () { return null; });
        })).then(function (list) { var parts = {}; list.forEach(function (x) { if (x) parts[x[0]] = x[1]; }); return { id: id, json: j, parts: parts }; });
      });
    }
    function loadTheme(id, bust) {
      var token = ++themeToken;
      var info = themes.filter(function (t) { return t.id === id; })[0];
      var mismatch = info && (info.tags || []).indexOf('contract-mismatch') >= 0;
      return (baseTheme && !bust ? Promise.resolve(baseTheme) : fetchTheme('neon', bust)).then(function (b) {
        baseTheme = b;
        return id === 'neon' ? b : fetchTheme(id, bust).catch(function () { return null; });
      }).then(function (t) {
        if (token !== themeToken) return;
        if (!t || (info && info.error)) { t = baseTheme; id = 'neon'; }
        var b = baseTheme, tj = t.json, bj = b.json;
        theme = { id: id, json: tj, parts: Object.assign({}, b.parts, mismatch ? {} : t.parts), mismatch: mismatch,
          glyphs: Object.assign({}, bj.glyphs, tj.glyphs) };
        themeId = id;
        applyTheme(b, t);
        layoutKey = ''; quiet = true; schedule();
        // a theme can open on its own screen (theme.json startScreen) when the address names none
        if (!location.hash && /^(live|constellation|codemap|history|projects)$/.test(String(tj.startScreen || ''))) v3.go(tj.startScreen);
      });
    }
    function applyTheme(b, t) {
      var bj = b.json, tj = t.json, css = ':root{';
      var colors = Object.assign({}, bj.colors, tj.colors), fx = Object.assign({ glow: 1, grid: true, corners: 'cut', radius: 0 }, bj.effects, tj.effects), mo = Object.assign({ level: 'full', speed: 1 }, bj.motion, tj.motion);
      Object.keys(colors).forEach(function (k) { if (COLOR_KEYS[k] && COLOR_OK.test(String(colors[k]))) css += '--' + (typeof COLOR_KEYS[k] === 'string' ? COLOR_KEYS[k] : k) + ':' + colors[k] + ';'; });
      var radius = Math.max(0, Math.min(60, +fx.radius || 0));
      css += '--glow:' + Math.max(0, Math.min(2, +fx.glow || 0)) + ';--grid:' + (fx.grid === false ? 0 : 1) + ';--cut:' + (fx.corners === 'cut' ? 16 : 0) + 'px;--radius:' + (fx.corners === 'rounded' ? radius || 16 : fx.corners === 'square' ? 0 : 0) + 'px;--speed:' + Math.max(0.2, Math.min(3, +mo.speed || 1)) + ';';
      var ff = '';
      var fonts = Object.assign({}, bj.fonts, tj.fonts);
      Object.keys(fonts).forEach(function (role) {
        var f = fonts[role] || {}, src = (tj.fonts && tj.fonts[role]) ? t.id : (bj.fonts && bj.fonts[role] ? 'neon' : t.id), fam = String(f.family || '').replace(/[^\w \-]/g, '');
        if (!fam) return;
        var files = f.files || (f.file ? { '100 900': f.file } : {});
        Object.keys(files).forEach(function (w) { if (/^[\w\/.-]+$/.test(files[w]) && files[w].indexOf('..') < 0) ff += '@font-face{font-family:"' + fam + '";font-weight:' + w.replace(/[^\d ]/g, '') + ';font-display:swap;src:url("/themes/' + encodeURIComponent(src) + '/' + files[w] + '")}'; });
        css += '--font-' + (role === 'mono' ? 'mono' : 'display') + ':"' + fam + '",' + (role === 'mono' ? 'Consolas,monospace' : '"Segoe UI",system-ui,sans-serif') + ';';
      });
      css += '}';
      var st = document.getElementById('ao-theme-vars');
      if (!st) { st = document.createElement('style'); st.id = 'ao-theme-vars'; document.head.appendChild(st); }
      st.textContent = ff + css;
      var de = document.documentElement;
      de.setAttribute('data-theme', t.id); de.setAttribute('data-mode', tj.mode === 'light' ? 'light' : 'dark');
      de.setAttribute('data-motion', mo.level === 'full' ? 'full' : 'reduced');
      swapCss('ao-css-base', '/themes/neon/theme.css');
      swapCss('ao-css-theme', t.id === 'neon' ? '' : '/themes/' + encodeURIComponent(t.id) + '/theme.css');
    }
    function swapCss(id, href) {
      var old = document.getElementById(id);
      if (!href) { if (old) old.remove(); return; }
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href + '?v=' + Date.now();
      l.onload = function () { if (old) old.remove(); l.id = id; }; l.onerror = function () { l.remove(); };
      document.head.appendChild(l);
    }
    function loadThemes() {
      return fetchJson('/api/themes').then(function (l) { if (Array.isArray(l)) themes = l; schedule(); }).catch(function () { /* picker stays empty */ });
    }
    function chooseId() {
      var q = (new URLSearchParams(location.search)).get('theme'), cfg = (S && S.cfg) || {};
      return opts.themeId || q || settings.theme || cfg.defaultTheme || 'neon';
    }

    // ---------- context passed to view models ----------
    function swatchHtml(id) {
      var t = themes.filter(function (x) { return x.id === id; })[0], c = (t && t.swatches) || [];
      return '<span class="sw" aria-hidden="true">' + c.slice(1, 4).filter(function (x) { return COLOR_OK.test(String(x)); }).map(function (x) { return '<i style="background:' + x + '"></i>'; }).join('') + '</span>';
    }
    function ctx() {
      var now = Date.now() - skew, by = {};
      ((S && S.alerts) || []).forEach(function (a) { (by[a.sid + '|' + a.agent] = by[a.sid + '|' + a.agent] || []).push(a); });
      var perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      var tn = (themes.filter(function (x) { return x.id === themeId; })[0] || {}).name || (theme && theme.json.name) || 'Neon';
      return { v3: v3.st, renderPart: null, S: S, now: now, cfg: Object.assign({ quietSeconds: 45 }, S.cfg || {}), settings: settings, view: view, details: details, agentTypes: agentTypes, glyphs: theme ? theme.glyphs : {}, alertsBy: by,
        seen: seen, quiet: quiet, linked: linked, drawer: drawer, themeName: tn, swatchesHtml: swatchHtml(themeId),
        notifyLabel: perm === 'granted' && settings.notifyOn ? 'NOTIFY ON' : perm === 'denied' ? 'NOTIFY BLOCKED' : perm === 'unsupported' ? 'NOTIFY N/A' : 'NOTIFY OFF' };
    }

    // ---------- rendering ----------
    // Update a block in place rather than rebuilding it, so elements under the pointer keep their hover state,
    // focus and running animations. Where the shape differs, that branch is rebuilt.
    function syncNode(a, b) {
      if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
      var i, at;
      for (i = a.attributes.length - 1; i >= 0; i--) { at = a.attributes[i]; if (!b.hasAttribute(at.name) && !(at.name === 'open' && a.tagName === 'DETAILS')) a.removeAttribute(at.name); } // a details the user opened stays open
      for (i = 0; i < b.attributes.length; i++) { at = b.attributes[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
      if ((a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a !== document.activeElement && a.value !== (b.getAttribute('value') || b.textContent || '')) a.value = b.tagName === 'TEXTAREA' ? b.textContent : (b.getAttribute('value') || '');
      syncKids(a, b);
    }
    function syncKids(a, b) {
      var ak = a.childNodes, bk = b.childNodes, same = ak.length === bk.length;
      for (var i = 0; same && i < ak.length; i++) if (ak[i].nodeType !== bk[i].nodeType || ak[i].nodeName !== bk[i].nodeName) same = false;
      if (!same) { a.textContent = ''; while (bk.length) a.appendChild(bk[0]); return; }
      for (var j = 0; j < ak.length; j++) syncNode(ak[j], bk[j]);
    }
    function setHtml(d, h) {
      if (d.__h == null || !d.firstChild) { d.innerHTML = h; return; }
      var t = document.createElement('template'); t.innerHTML = h;
      try { syncKids(d, t.content); } catch (e) { d.innerHTML = h; }
    }
    function patch(el, items) {
      var map = el.__w || (el.__w = {}), changed = [], keep = {}, M = root.AoMotion && root.AoMotion.on() && !pointerDown ? root.AoMotion : null, fresh = {}, before = M ? M.snap(map) : null;
      items.forEach(function (it, i) {
        var d = map[it.k];
        if (!d) { d = map[it.k] = document.createElement('div'); d.className = 'ao-w ao-enter'; d.setAttribute('data-k', it.k); d.__h = null; fresh[it.k] = 1; setTimeout(function () { d.classList.remove('ao-enter'); }, 1800); }
        keep[it.k] = 1;
        if (d.__h !== it.h) {
          // keep the caret in a text box (data-keep) when its card is redrawn
          var ae = document.activeElement, kp = ae && ae.getAttribute && d.contains(ae) ? ae.getAttribute('data-keep') : null, sv = kp ? [ae.value, ae.selectionStart, ae.selectionEnd] : null;
          var cap = M && !fresh[it.k] ? M.capture(d) : null;
          setHtml(d, it.h); d.__h = it.h; changed.push(d);
          if (cap) M.morph(d, cap);
          if (kp) { var nn = Array.prototype.filter.call(d.querySelectorAll('[data-keep]'), function (x) { return x.getAttribute('data-keep') === kp; })[0]; if (nn) { nn.value = sv[0]; nn.focus(); try { nn.setSelectionRange(sv[1], sv[2]); } catch (e) { /* not a text field */ } } }
        }
        var at = Array.prototype.filter.call(el.children, function (x) { return !x.__leaving; })[i];
        if (at !== d) el.insertBefore(d, at || null);
      });
      var gone = Object.keys(map).filter(function (k) { return !keep[k]; });
      // a whole slot emptying (screen change) cuts; a card or two finishing animates out
      gone.forEach(function (k) { if (M && items.length && gone.length < 4) M.leave(map[k]); else map[k].remove(); delete map[k]; });
      if (M) {
        M.flip(map, before, fresh);
        var n = 0;
        items.forEach(function (it) { if (fresh[it.k]) M.enter(map[it.k], n++); });
      }
      // CSS animations restart when markup is replaced. Put them back on the wall clock so nothing visibly jumps.
      changed.forEach(function (d) {
        if (!d.getAnimations) return;
        d.getAnimations({ subtree: true }).forEach(function (a) {
          var t = a.effect && a.effect.getTiming && a.effect.getTiming();
          if (t && typeof t.duration === 'number' && t.duration > 0 && t.iterations === Infinity) a.currentTime = Date.now() % t.duration;
        });
      });
    }
    // The sidebar: collapsible cards that stay in view, or a slim icon rail with fly-outs.
    function sideBody(c, key) {
      if (key === 'types') return R('agentTypes', VM.agentTypes(c), c);
      if (key === 'files') return R('filesPanel', VM.files(c), c);
      var st = VM.stats(c);
      st.showToday = key === 'today'; st.showActivity = key === 'activity'; st.showHistory = false;
      return R('statsPanel', st, c);
    }
    function sidebar(c) {
      var sd = settings.side, rail = sd.mode === 'rail', panels = VM.sidePanels(c, sd.open);
      rootEl.setAttribute('data-side', rail ? 'rail' : 'cards');
      if (!rail) {
        var any = panels.some(function (p) { return p.open; });
        var bar = '<div class="side-bar mono"><span>PANELS</span><span class="side-acts">' +
          '<button type="button" class="chipb mono" data-act="side-all" data-v="' + (any ? 'close' : 'open') + '">' + (any ? 'COLLAPSE ALL' : 'EXPAND ALL') + '</button>' +
          '<button type="button" class="chipb mono" data-act="side-mode" data-v="rail" aria-label="Shrink the panels to an icon rail">&#187; RAIL</button></span></div>';
        return [{ k: 'side-bar', h: bar }].concat(panels.map(function (p) {
          p.bodyHtml = p.open ? sideBody(c, p.key) : '';
          return { k: 'side-' + p.key, h: R('sideCard', p, c) };
        }));
      }
      var fly = panels.filter(function (p) { return p.key === view.fly; })[0];
      var h = '<nav class="side-rail" aria-label="Panels"><button type="button" class="side-rb side-x" data-act="side-mode" data-v="cards" aria-label="Expand the panels to cards">&#171;</button>' +
        panels.map(function (p) {
          return '<button type="button" class="side-rb" data-act="side-fly" data-panel="' + esc(p.key) + '" aria-pressed="' + (fly === p) + '" aria-label="' + esc(p.title + (p.hasSummary ? ': ' + p.summary : '')) + '" data-tip="' + esc(p.title + (p.hasSummary ? ' · ' + p.summary : '')) + '">' + VM.sideIcon(p) + '</button>';
        }).join('') + '</nav>';
      var f = fly ? '<div class="panel side-fly" role="dialog" aria-label="' + esc(fly.title) + '"><div class="side-fly-h"><h2>' + esc(fly.title) + '</h2><button type="button" class="chipb mono" data-act="side-fly" data-panel="' + esc(fly.key) + '" aria-label="Close panel">&#10005;</button></div><div class="side-b">' + sideBody(c, fly.key) + '</div></div>' : '';
      return [{ k: 'side-rail', h: h }, { k: 'side-fly', h: f }];
    }
    function R(part, vm, c) { var ast = theme.parts[part]; return ast ? Tpl.render(ast, vm, { parts: theme.parts, widgets: c.widgets }) : ''; }
    function render() {
      rafId = 0;
      if (!S) { rootEl.innerHTML = '<div class="panel empty">CONNECTING TO AGENT OPS SERVER</div>'; return; }
      if (!theme) return;
      if (pointerDown && !v3.dragging()) { pointerDown = 'pending'; return; }
      var t0 = performance.now(), c = ctx();
      c.renderPart = function (part, vm) { return R(part, vm, c); };
      c.widgets = VM.widgets(c);
      var cfg = c.cfg, now = c.now;
      var order = { ask: 0, wait: 1, work: 2, idle: 3, ended: 4 };
      var ss = S.sessions.slice().sort(function (a, b) { return order[a.status] - order[b.status] || b.lastTs - a.lastTs; });

      v3.tick(c);
      if (v3.screen() === 'ambient') { v3.ambientRender(c); chrome(c, ss); quiet = false; lastRender = performance.now() - t0; return; }
      var onLive = v3.screen() === 'live', HIDE = { limits: 1, kpis: 1, repos: 1, agentTypes: 1, files: 1, feed: 1, stats: 1, sidebar: 1 };
      rootEl.setAttribute('data-screen', v3.screen());
      var key = themeId + '|' + (theme.parts.layout ? 1 : 0);
      if (key !== layoutKey || !slotEls) {
        var y = root.scrollY;
        rootEl.innerHTML = R('layout', { title: 'AGENT OPS', themeName: c.themeName, sessionCount: ss.length }, c);
        slotEls = {};
        Array.prototype.forEach.call(rootEl.querySelectorAll('[data-slot]'), function (e) { slotEls[e.getAttribute('data-slot')] = e; });
        layoutKey = key; root.scrollTo(0, y);
      }
      var vms = {}, away = v3.awayItems(c), awayInAlerts = !!slotEls.alerts;
      // each slot returns a list of {k, h}; the sidebar slot is the four sidebar panels together
      var slots = {
        header: function () { return [{ k: 'h', h: R('header', VM.header(c), c) }]; },
        limits: function () {
          var cards = VM.limitCards(c), note = VM.limitNote(c);
          if (!cards.length) return [{ k: 'l', h: '<section class="panel lim" style="flex:1 1 100%"><span class="lbl">ACCOUNT LIMITS</span><span class="mono dim">' + esc(note) + '</span></section>' }];
          return [{ k: 'l', h: '<section class="row limits">' + cards.map(function (x) { return R('limitCard', x, c); }).join('') + '</section><div class="mono limnote' + (S.limits.asOf && now - S.limits.asOf > 20 * 60000 ? ' stale' : '') + '">' + esc(note) + '</div>' }];
        },
        alerts: function () {
          var al = VM.alerts(c), col = VM.collisions(c), h = '';
          if (cfg.alerts === false) al = [];
          if (al.length || col.length) h += '<section class="panel alerts" role="region" aria-label="Alerts" aria-live="polite"><div class="alerts-h"><h2>ALERTS · ' + (al.length + col.length) + '</h2>' + (al.length ? '<span class="mono dim small">click an alert to jump to its session</span>' : '') + '</div>' + al.map(function (a) { return R('alert', a, c); }).join('') +
            col.map(function (x) { return '<div class="alert-row" data-rule="collision"><div class="alert-go"><span class="tagb mono" data-kind="ask">COLLISION</span><span class="aw mono collision" data-file="' + esc(x.file) + '">' + esc(x.file) + '</span><span class="al mono">touched by ' + esc(x.actors) + ' in the last few minutes. Their changes may clash.</span></div></div>'; }).join('') + '</section>';
          return [{ k: 'a', h: h }].concat(awayInAlerts ? away : []);
        },
        kpis: function () { return [{ k: 'k', h: '<section class="row kpis">' + VM.kpis(c, S.sessions).map(function (x) { return R('kpi', x, c); }).join('') + '</section>' }]; },
        sessions: function () {
          var pre = awayInAlerts ? [] : away;
          if (!onLive) return pre.concat(v3.items(c));
          if (!ss.length) return pre.concat([{ k: 'empty', h: '<div class="panel empty">NO ACTIVE SESSIONS.<br>START CLAUDE CODE IN ANY PROJECT AND IT WILL APPEAR HERE.</div>' }]);
          return pre.concat(ss.map(function (s) { vms[s.id] = VM.session(c, s); return { k: s.id, h: v3.fallbackPerms(c, s.id, R('session', vms[s.id], c)) }; }));
        },
        repos: function () { var v = VM.repos(c); return [{ k: 'r', h: v.has ? R('repoPanel', v, c) : '' }]; },
        agentTypes: function () { return cfg.agentTypes === false ? [] : [{ k: 'at', h: R('agentTypes', VM.agentTypes(c), c) }]; },
        files: function () { return [{ k: 'f', h: R('filesPanel', VM.files(c), c) }]; },
        feed: function () {
          var f = VM.feed(c);
          return [{ k: 'fd', h: '<section class="panel feed"><div class="feed-h"><h2>LIVE FEED</h2><span class="live mono" data-state="' + (linked ? 'done' : 'fail') + '">&#9679; ' + (linked ? 'LIVE' : 'OFFLINE') + '</span></div><div class="feed-l">' +
            (f.length ? f.map(function (x) { return R('feedItem', x, c); }).join('') : '<span class="mono dim">No events yet.</span>') + '</div></section>' }];
        },
        stats: function () { return [{ k: 's', h: R('statsPanel', VM.stats(c), c) }]; },
        footer: function () { return [{ k: 'ft', h: '<footer class="mono dim">Token and cost figures are estimates read from local session transcripts. Git state is read locally every few seconds. Test, build and lint badges are inferred from Bash commands.</footer>' }]; }
      };
      Object.keys(slotEls).forEach(function (name) {
        if (!onLive && HIDE[name]) patch(slotEls[name], []);
        else if (name === 'alerts' && !onLive) patch(slotEls[name], away);
        else if (name === 'sidebar') patch(slotEls[name], sidebar(c));
        else if (slots[name]) patch(slotEls[name], slots[name]());
      });

      needs(vms);
      decorate(c);
      v3.afterPatch(c);
      overlays(c);
      chrome(c, ss);
      quiet = false;
      lastRender = performance.now() - t0; root.__aoPerf = lastRender;
    }
    function schedule() { if (!rafId) rafId = requestAnimationFrame(render); }

    // sessions in timeline view, and open popovers/drawer, need the heavy detail data
    function needs(vms) {
      var want = {};
      Object.keys(vms).forEach(function (id) { if (vms[id].viewTimeline) want[id] = 1; });
      if (pop && pop.type === 'files') want[pop.sid] = 1;
      if (drawer) want[drawer.sid] = 1;
      Object.keys(want).forEach(function (id) { ensureDetail(id); });
    }
    function ensureDetail(sid, force) {
      var s = S && S.sessions.filter(function (x) { return x.id === sid; })[0], d = details[sid];
      if (!s || detailBusy[sid] || !live && d) return;
      if (!force && d && d.rev === s.rev && Date.now() - d.ts < 30000) return;
      if (d && Date.now() - d.ts < 1000) return;
      detailBusy[sid] = true;
      return fetchJson('/api/session/' + encodeURIComponent(sid) + '/detail').then(function (data) {
        if (data && !data.error && data.main) details[sid] = { rev: data.rev, data: data, ts: Date.now() };
        else details[sid] = { rev: s.rev, data: (d && d.data) || null, ts: Date.now() };
      }).catch(function () { details[sid] = { rev: s && s.rev, data: (d && d.data) || null, ts: Date.now() }; }).then(function () { detailBusy[sid] = false; recomputeHl(); schedule(); });
    }

    // ---------- highlight, collision lines ----------
    function recomputeHl() {
      if (!view.hlFile) { view.hlKeys = null; view.hlAgents = null; return; }
      var keys = {}, names = [];
      S.sessions.forEach(function (s) {
        var d = details[s.id] && details[s.id].data; if (!d) return;
        var add = function (agent, who, list) { if ((list || []).some(function (f) { return f.rel === view.hlFile; })) { keys[s.id + '|' + agent] = 1; names.push(who); } };
        add('main', 'main', d.main.files);
        Object.keys(d.subs).forEach(function (id) { add(id, d.subs[id].type, d.subs[id].files); });
      });
      view.hlKeys = keys; view.hlAgents = names;
    }
    function decorate(c) {
      var svg = document.getElementById('ao-lines');
      if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'ao-lines'; svg.setAttribute('aria-hidden', 'true'); document.body.appendChild(svg); }
      var d = '', sx = root.scrollX, sy = root.scrollY;
      (S.collisions || []).forEach(function (col) {
        var by = {};
        col.actors.forEach(function (a) { var i = a.lastIndexOf('/'); (by[a.slice(0, i)] = by[a.slice(0, i)] || []).push(a.slice(i + 1)); });
        S.sessions.forEach(function (s) {
          var whos = by[s.name]; if (!whos || whos.length < 2) return;
          var els = Array.prototype.filter.call(rootEl.querySelectorAll('[data-sid="' + s.id.replace(/"/g, '') + '"][data-who]'), function (e) { return whos.indexOf(e.getAttribute('data-who')) >= 0; });
          for (var i = 1; i < els.length; i++) {
            var a = els[i - 1].getBoundingClientRect(), b = els[i].getBoundingClientRect(), x1 = a.left + sx, y1 = a.top + a.height / 2 + sy, x2 = b.left + sx, y2 = b.top + b.height / 2 + sy;
            d += '<path d="M' + x1 + ',' + y1 + ' C' + (x1 - 28) + ',' + y1 + ' ' + (x2 - 28) + ',' + y2 + ' ' + x2 + ',' + y2 + '"/>';
          }
        });
      });
      svg.style.width = '0px'; svg.style.height = '0px'; // measure the page without the overlay, or it keeps the page as tall as it ever was
      svg.style.width = document.documentElement.scrollWidth + 'px'; svg.style.height = document.documentElement.scrollHeight + 'px';
      if (svg.__d !== d) { svg.innerHTML = d; svg.__d = d; }
    }

    // ---------- tab title, icon ----------
    function chrome(c, ss) {
      var n = ss.filter(function (s) { return s.status === 'ask'; }).length;
      var title = (n ? '(' + n + ') ' : '') + 'Agent Ops';
      if (!live) return;
      if (document.title !== title) document.title = title;
      var st = ss.some(function (s) { return s.status === 'ask'; }) ? 'ask' : (S.alerts || []).length ? 'ask' : ss.some(function (s) { return s.status === 'wait'; }) ? 'wait' : ss.some(function (s) { return s.status === 'work'; }) ? 'work' : 'idle';
      if (st === lastFav) return; lastFav = st;
      try {
        var cv = document.createElement('canvas'); cv.width = cv.height = 32; var g = cv.getContext('2d');
        g.fillStyle = (getComputedStyle(document.documentElement).getPropertyValue('--' + st) || '#22E3FF').trim(); g.beginPath(); g.arc(16, 16, 11, 0, 7); g.fill();
        var l = document.querySelector('link[rel=icon]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }));
        l.href = cv.toDataURL('image/png');
      } catch (e) { /* no canvas: keep the default icon */ }
    }

    // ---------- overlays: popovers and the drawer (rendered outside the patched page so redraws never disturb them) ----------
    var tip = null;
    function overlays(c) {
      var d = '';
      var dc = (drawer && v3.replayCtx(c)) || c; // a drawer opened from a replay reads the replay's session, not the live map
      if (dc !== c) dc.drawer = drawer;
      var dv = drawer ? VM.drawer(dc) : null;
      if (dv && dv.open) {
        var body = R('drawer', dv, dc), scrim = '<div class="drawer-scrim" data-act="close-drawer"></div>';
        var h = scrim + '<aside class="drawer" role="dialog" aria-modal="true" aria-label="Agent details" data-state="' + esc(dv.state) + '">' + body + '</aside>';
        if (overlay.__drawerH !== h) {
          var old = overlay.querySelector('.drawer'), top = old ? old.scrollTop : 0, had = !!old;
          var hold = overlay.querySelector('.ao-drawer-host') || overlay.appendChild(Object.assign(document.createElement('div'), { className: 'ao-drawer-host' }));
          hold.innerHTML = h; overlay.__drawerH = h;
          var nb = hold.querySelector('.drawer');
          // Rebuilt every second for the live timers: keep scroll and don't replay the slide-in (any theme).
          if (nb && had) { nb.style.animation = 'none'; nb.scrollTop = top; var sc = hold.querySelector('.drawer-scrim'); if (sc) sc.style.animation = 'none'; }
          if (!had) { var cb = hold.querySelector('.close'); if (cb) cb.focus(); }
        }
      } else { var hh = overlay.querySelector('.ao-drawer-host'); if (hh) { hh.remove(); overlay.__drawerH = ''; } }
      var ph = pop ? popHtml(c) : '';
      var pe = overlay.querySelector('.ao-pop-host') || overlay.appendChild(Object.assign(document.createElement('div'), { className: 'ao-pop-host' }));
      if (pe.__h !== ph) { var op = pe.firstChild, fs = op ? op.scrollTop : 0; pe.innerHTML = ph; pe.__h = ph; var p = pe.firstChild; if (p) { place(p); p.scrollTop = fs; if (op) p.style.animation = 'none'; } }
    }
    function place(p) {
      var a = pop && pop.anchor && pop.anchor.isConnected ? pop.anchor : (pop && document.querySelector(pop.sel || '')), r = a ? a.getBoundingClientRect() : null;
      if (r && pop) pop.rect = { left: r.left, right: r.right, bottom: r.bottom, top: r.top };
      var rc = (pop && pop.rect) || { left: 24, right: innerWidth - 24, bottom: 70, top: 40 };
      var w = Math.min(p.offsetWidth || 420, innerWidth - 16);
      p.style.top = Math.min(rc.bottom + 8, innerHeight - 80) + 'px';
      p.style.left = Math.max(8, Math.min(rc.right - w, innerWidth - w - 8)) + 'px';
      p.style.maxHeight = (innerHeight - rc.bottom - 24) + 'px';
    }
    function popHtml(c) {
      if (pop.type === 'notify') {
        var perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
        var h = '<div class="pop" role="dialog" aria-label="Notification settings"><div class="pop-h"><h2>NOTIFICATIONS</h2></div>';
        if (perm === 'unsupported') h += '<p class="dim mono">This browser does not support notifications.</p>';
        else if (perm === 'denied') h += '<p class="mono" data-kind="ask">Notifications are blocked for this address. Allow them in the browser\'s site settings, then reload.</p>';
        else h += '<label class="chk"><input type="checkbox" data-act="notify-toggle"' + (perm === 'granted' && settings.notifyOn ? ' checked' : '') + '> <span>' + (perm === 'granted' ? 'Show desktop notifications' : 'Enable desktop notifications (asks the browser)') + '</span></label>';
        h += '<p class="dim mono">Triggers</p>' + NOTICE_KINDS.map(function (k) { return '<label class="chk"><input type="checkbox" data-act="notify-kind" data-v="' + k[0] + '"' + (settings.notify[k[0]] ? ' checked' : '') + '> <span>' + esc(k[1].replace('60 s', ((c.cfg.notifyTurnSeconds || 60) + ' s'))) + '</span></label>'; }).join('');
        h += '<p class="dim mono">When</p><label class="chk"><input type="radio" name="when" data-act="notify-when" data-v="hidden"' + (!settings.always ? ' checked' : '') + '> <span>Only while this tab is hidden</span></label><label class="chk"><input type="radio" name="when" data-act="notify-when" data-v="always"' + (settings.always ? ' checked' : '') + '> <span>Always</span></label>';
        h += '<label class="chk"><input type="checkbox" data-act="notify-sound"' + (settings.sound ? ' checked' : '') + '> <span>Play a short tone</span></label>';
        h += '<p class="dim mono">Default view for sessions</p><span class="seg"><button type="button" class="segb" aria-pressed="' + (settings.viewMode !== 'timeline') + '" data-act="default-view" data-v="tree">TREE</button><button type="button" class="segb" aria-pressed="' + (settings.viewMode === 'timeline') + '" data-act="default-view" data-v="timeline">TIMELINE</button></span>';
        return h + '<p class="dim mono small">Notifications only work while this dashboard is open in a browser tab. Use the bell on a session card to mute that session.</p></div>';
      }
      if (pop.type === 'feed') {
        var f = VM.feed(c);
        return '<div class="pop feedpop" role="dialog" aria-label="Live feed"><div class="pop-h"><h2>LIVE FEED</h2><span class="live mono" data-state="' + (linked ? 'done' : 'fail') + '">&#9679; ' + (linked ? 'LIVE' : 'OFFLINE') + '</span></div><div class="feed-l">' +
          (f.length ? f.map(function (x) { return R('feedItem', x, c); }).join('') : '<span class="mono dim">No events yet.</span>') + '</div></div>';
      }
      if (pop.type === 'themes') {
        var cur = themeId;
        var h2 = '<div class="pop themes" role="dialog" aria-label="Themes"><div class="pop-h"><h2>THEMES</h2><span class="mono dim">' + themes.length + ' installed</span></div><div class="trows">' + themes.map(function (t) {
          var tags = (t.layout ? '<span class="tagb mono">LAYOUT</span>' : '') + ((t.tags || []).indexOf('low-contrast') >= 0 ? '<span class="tagb mono" data-kind="ask">LOW CONTRAST</span>' : '') + ((t.tags || []).indexOf('contract-mismatch') >= 0 ? '<span class="tagb mono" data-kind="ask">OLD CONTRACT</span>' : '') + (t.error ? '<span class="tagb mono" data-kind="fail">REJECTED</span>' : '');
          return '<div class="trow' + (t.id === cur ? ' on' : '') + '"><button type="button" class="tpick" data-act="pick" data-id="' + esc(t.id) + '"' + (t.error ? ' disabled' : '') + '><span class="tchk">' + (t.id === cur ? '&#10003;' : '') + '</span>' +
            '<span class="sw">' + (t.swatches || []).filter(function (x) { return COLOR_OK.test(String(x)); }).map(function (x) { return '<i style="background:' + x + '"></i>'; }).join('') + '</span><span class="tmeta"><b>' + esc(String(t.name || t.id).toUpperCase()) + '</b><span class="mono dim">' +
            esc((t.builtin ? 'built-in' : (t.author || 'unknown') + ' · v' + t.version) + ' · ' + t.mode) + '</span>' + (t.error ? '<span class="mono" data-kind="fail">' + esc(t.error) + '</span>' : '') + '</span>' + tags + '</button>' +
            '<a class="export" href="/api/themes/' + encodeURIComponent(t.id) + '/export" download aria-label="Export ' + esc(t.name || t.id) + '" data-tip="Export as zip">&#8681;</a></div>';
        }).join('') + '</div><div class="pop-f"><button type="button" class="btn" data-act="install">&#8679; INSTALL THEME (.ZIP)</button><a class="btn" href="/theme-lab?theme=' + encodeURIComponent(cur) + '" target="_blank" rel="noopener">OPEN THEME LAB</a></div>' +
          '<p class="dim mono small">Or drop a .zip into the themes folder. Add ?theme=bridge to the address for a different theme on a second screen.</p>';
        if (installResults.length) h2 += '<div class="results"><h2>INSTALL RESULTS</h2>' + installResults.map(function (r, i) {
          return '<div class="result" data-kind="' + (r.ok ? 'done' : 'fail') + '"><b class="mono">' + (r.ok ? '&#10003; INSTALLED: ' : r.needsConfirm ? '? ' : '&#10005; REJECTED: ') + esc(r.title) + '</b>' + (r.report || []).map(function (x) { return '<span class="mono">' + esc(x) + '</span>'; }).join('') +
            (r.needsConfirm ? '<button type="button" class="btn" data-act="install-force" data-i="' + i + '">REPLACE ANYWAY</button>' : '') + '</div>'; }).join('') + '</div>';
        return h2 + '</div>';
      }
      if (pop.type === 'digest') return v3.digestPop();
      if (pop.type === 'files') {
        var dd = (pop.replay ? v3.replayDetail() : details[pop.sid]) && (pop.replay ? v3.replayDetail() : details[pop.sid]).data, a = dd && (pop.agent === 'main' ? dd.main : dd.subs[pop.agent]);
        var list = (a && a.files) || [];
        return '<div class="pop files" role="dialog" aria-label="Files touched by this agent"><div class="pop-h"><h2>FILES</h2></div>' + (!dd ? '<p class="dim mono">Loading...</p>' : !list.length ? '<p class="dim mono">No files yet.</p>' :
          list.map(function (f) { return '<div class="frow mono"><span data-kind="' + (f.edit ? 'done' : 'dim') + '">' + (f.edit ? 'EDITED' : 'READ') + '</span><span class="fn">' + esc(f.rel) + '</span><span class="dim">' + (f.edit ? f.edit + 'x edit' : f.read + 'x read') + (f.edit && f.read ? ', ' + f.read + 'x read' : '') + ' · ' + F.dur(c.now - f.last) + ' ago</span></div>'; }).join('')) +
          '<p class="dim mono small">Edits made through Bash commands (for example sed -i or a script) are not tracked.</p></div>';
      }
      return '';
    }

    // ---------- actions ----------
    function jump(sid) {
      if (v3.screen() !== 'live') { v3.st.pendingJump = sid; v3.go('live'); return; }
      var e = Array.prototype.filter.call(rootEl.querySelectorAll('[data-slot="sessions"] > .ao-w'), function (x) { return x.getAttribute('data-k') === sid; })[0];
      if (e && e.firstElementChild) e.firstElementChild.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
    function openDrawer(sid, agent) {
      drawer = { sid: sid, agent: agent, info: null, error: '' }; schedule(); pollDrawer(true);
    }
    var drawerTimer = null;
    function pollDrawer(first) {
      clearTimeout(drawerTimer);
      if (!drawer) return;
      var dr = drawer;
      fetchJson('/api/agent/' + encodeURIComponent(dr.sid) + '/' + encodeURIComponent(dr.agent)).then(function (r) {
        if (drawer !== dr) return;
        if (r.error) { dr.error = r.error; dr.info = null; } else { dr.info = r; dr.error = ''; }
        schedule();
        if (!r.error && r.state === 'running') drawerTimer = setTimeout(function () { pollDrawer(); }, 3000);
      }).catch(function () { if (drawer === dr) { dr.error = 'Could not reach the server.'; schedule(); } });
    }
    function closeDrawer() { drawer = null; clearTimeout(drawerTimer); schedule(); }
    function setPop(p) { pop = p; var pe = overlay.querySelector('.ao-pop-host'); if (pe) pe.__h = null; schedule(); }
    function toggleNotice() {
      if (typeof Notification === 'undefined') return;
      if (Notification.permission === 'granted') settings.notifyOn = !settings.notifyOn;
      else if (Notification.permission === 'default') Notification.requestPermission().then(function (p) { settings.notifyOn = p === 'granted'; save(); schedule(); });
      save(); schedule();
    }
    var fileInput = null;
    function install(file, force) {
      return fetch('/api/themes/install' + (force ? '?force=1' : ''), { method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-AO-Token': TOKEN }, body: file }).then(function (r) { return r.json(); }).then(function (r) {
        installResults.unshift({ ok: !!r.ok, needsConfirm: !!r.needsConfirm, title: r.ok ? (r.id + ' v' + r.version) : file.name, report: r.report || [], file: file });
        if (installResults.length > 5) installResults.length = 5;
        loadThemes(); setPop(pop);
      }).catch(function () { installResults.unshift({ ok: false, title: file.name, report: ['Could not reach the server.'] }); setPop(pop); });
    }
    function onClick(e) {
      var t = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!t) { if (pop && !e.target.closest('.pop')) setPop(null); if (view.fly && !e.target.closest('.side-fly')) { view.fly = ''; schedule(); } return; }
      var act = t.getAttribute('data-act'), sid = t.getAttribute('data-sid'), v = t.getAttribute('data-v');
      if (act !== 'notify' && act !== 'themes' && act !== 'files' && act !== 'feed' && act !== 'digest' && pop && !t.closest('.pop')) pop = null;
      var vw = t.closest('.rp-card') ? v3.replayView() : view; // controls inside a replay change the replay's own view state
      if (v3.click(act, t)) return;
      switch (act) {
        case 'view': vw.mode[sid] = v; schedule(); break;
        case 'range': vw.range[sid] = v; schedule(); break;
        case 'fold': vw.expanded[sid + '|' + t.getAttribute('data-turn')] = !vw.expanded[sid + '|' + t.getAttribute('data-turn')]; schedule(); break;
        case 'mute': if (settings.muted[sid]) delete settings.muted[sid]; else settings.muted[sid] = 1; save(); schedule(); break;
        case 'drawer': openDrawer(sid, t.getAttribute('data-agent')); break;
        case 'close-drawer': closeDrawer(); break;
        case 'files': setPop(pop && pop.type === 'files' && pop.sid === sid && pop.agent === t.getAttribute('data-agent') ? null : { type: 'files', replay: !!t.closest('.rp-card'), sid: sid, agent: t.getAttribute('data-agent'), anchor: t, sel: '[data-act="files"][data-sid="' + (window.CSS && CSS.escape ? CSS.escape(sid) : String(sid).replace(/["\\]/g, '\\$&')) + '"]' }); break;
        case 'feed': setPop(pop && pop.type === 'feed' ? null : { type: 'feed', anchor: t, sel: '[data-act="feed"]' }); break;
        case 'notify': setPop(pop && pop.type === 'notify' ? null : { type: 'notify', anchor: t, sel: '[data-act="notify"]' }); break;
        case 'themes': setPop(pop && pop.type === 'themes' ? null : { type: 'themes', anchor: t, sel: '[data-act="themes"]' }); loadThemes(); break;
        case 'jump': jump(sid); break;
        case 'dismiss': post('/api/alerts/dismiss', { key: t.getAttribute('data-key') }).catch(function () {}); break;
        case 'side-toggle': { var k = t.getAttribute('data-panel'); settings.side.open[k] = !settings.side.open[k]; save(); schedule(); break; }
        case 'side-all': Object.keys(settings.side.open).forEach(function (k) { settings.side.open[k] = v === 'open'; }); save(); schedule(); break;
        case 'side-mode': settings.side.mode = v === 'rail' ? 'rail' : 'cards'; view.fly = ''; save(); schedule(); break;
        case 'side-fly': { var k2 = t.getAttribute('data-panel'); view.fly = view.fly === k2 ? '' : k2; schedule(); break; }
        case 'atrange': agentTypes.range = v; if (v === 'week') fetchJson('/api/agent-types?range=week').then(function (r) { agentTypes.week = r.rows ? r : { rows: [], total: { cost: 0, tokens: 0 } }; schedule(); }); schedule(); break;
        case 'pick': setTheme(t.getAttribute('data-id'), true); break;
        case 'install': if (!fileInput) { fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = '.zip,application/zip'; fileInput.hidden = true; fileInput.addEventListener('change', function () { var f = fileInput.files[0]; fileInput.value = ''; if (f) install(f, false); }); document.body.appendChild(fileInput); } fileInput.click(); break;
        case 'install-force': { var r = installResults[+t.getAttribute('data-i')]; if (r && r.file) install(r.file, true); break; }
        case 'notify-toggle': toggleNotice(); break;
        case 'notify-kind': settings.notify[v] = t.checked; save(); break;
        case 'notify-when': settings.always = v === 'always'; save(); break;
        case 'notify-sound': settings.sound = t.checked; save(); if (t.checked) beep('notify'); break;
        case 'default-view': settings.viewMode = v; view.mode = {}; save(); setPop(pop); break;
        default: break;
      }
    }
    function setTheme(id, persist) {
      if (persist && live) { settings.theme = id; save(); try { var u = new URL(location.href); if (u.searchParams.has('theme')) { u.searchParams.set('theme', id); history.replaceState(null, '', u); } } catch (e) { /* no history */ } }
      return loadTheme(id);
    }

    // ---------- tooltips, highlight, keyboard ----------
    function showTip(el, x, y) {
      if (!tip) { tip = document.createElement('div'); tip.id = 'ao-tip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
      var t = el.getAttribute('data-tip'); if (!t) { tip.style.display = 'none'; return; }
      tip.textContent = t; tip.style.display = 'block';
      var w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(4, Math.min(x + 12, innerWidth - w - 4)) + 'px'; tip.style.top = (y + 18 + h > innerHeight ? y - h - 10 : y + 18) + 'px';
    }
    var tipEl = null;
    function onOver(e) {
      var t = e.target.closest ? e.target.closest('[data-tip]') : null;
      if (t) { tipEl = t; showTip(t, e.clientX, e.clientY); } else if (tip) { tip.style.display = 'none'; tipEl = null; }
      var f = e.target.closest ? e.target.closest('[data-file]') : null, name = f ? f.getAttribute('data-file') : '';
      if (name !== view.hlFile) {
        view.hlFile = name; view.hlKeys = null; view.hlAgents = null;
        if (name && S) { Promise.all(S.sessions.map(function (s) { return ensureDetail(s.id, true); })).then(function () { recomputeHl(); schedule(); }); }
        schedule();
      }
    }
    function onMove(e) { if (tipEl && tip && tip.style.display === 'block') { if (!tipEl.isConnected) { tip.style.display = 'none'; tipEl = null; } else showTip(tipEl, e.clientX, e.clientY); } }
    function onKey(e) {
      if (v3.key(e)) return;
      if (e.key === 'Escape') { if (pop) setPop(null); else if (drawer) closeDrawer(); else if (view.fly) { view.fly = ''; schedule(); } }
      else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
    }

    // ---------- notices ----------
    var audio = null;
    function beep(kind) {
      try {
        var f = theme && theme.json.sounds && theme.json.sounds[kind === 'alert' ? 'alert' : 'notify'], own = theme && theme.json.sounds && theme.json.sounds[kind === 'alert' ? 'alert' : 'notify'] ? themeId : '';
        if (!f && baseTheme) { f = baseTheme.json.sounds && baseTheme.json.sounds[kind === 'alert' ? 'alert' : 'notify']; own = 'neon'; }
        if (f && /^[\w\/.-]+$/.test(f) && f.indexOf('..') < 0) { new Audio('/themes/' + encodeURIComponent(own) + '/' + f).play().catch(function () {}); return; }
        audio = audio || new (root.AudioContext || root.webkitAudioContext)();
        var o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = kind === 'alert' ? 660 : 880; g.gain.setValueAtTime(0.08, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
        o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.26);
      } catch (e) { /* audio unavailable */ }
    }
    function onNotice(e) {
      var n; try { n = JSON.parse(e.data); } catch (x) { return; }
      if (!n || !(n.id > settings.lastNotice)) return;
      v3.notice(n);
      settings.lastNotice = n.id; save();
      var cfg = (S && S.cfg) || {};
      if (cfg.notifications === false || !settings.notifyOn || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      if (!settings.notify[n.kind] || settings.muted[n.sid]) return;
      if (!document.hidden && !settings.always) return;
      var pm = n.permId && S && (S.permissions || []).filter(function (x) { return x.id === n.permId; })[0], body = String(n.body || '');
      if (pm && body.indexOf(pm.tool) < 0) body = pm.tool + ': ' + String(pm.target || '').slice(0, 140) + (body ? ' · ' + body : '');
      var no = new Notification(String(n.title || 'Agent Ops'), { body: body, tag: 'ao-' + n.id });
      no.onclick = function () { root.focus(); if (n.permId) v3.openPerm(n.permId, n.sid); else jump(n.sid); no.close(); };
      if (settings.sound) beep(n.kind === 'alert' || n.kind === 'ask' ? 'alert' : 'notify');
    }

    // ---------- start ----------
    function pruneMuted() {
      if (!S) return;
      var live2 = {}; S.sessions.forEach(function (s) { if (s.status !== 'ended') live2[s.id] = 1; });
      var dirty = false; Object.keys(settings.muted).forEach(function (k) { if (!live2[k]) { delete settings.muted[k]; dirty = true; } }); if (dirty) save();
    }
    function setSnapshot(snap) { S = snap; skew = Date.now() - S.now; pruneMuted(); schedule(); }
    function start() {
      document.addEventListener('click', onClick); document.addEventListener('mouseover', onOver); document.addEventListener('mousemove', onMove); document.addEventListener('keydown', onKey);
      document.addEventListener('pointerdown', function () { pointerDown = true; });
      var up = function () { var p = pointerDown === 'pending'; pointerDown = false; if (p) schedule(); };
      document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
      root.addEventListener('resize', function () { if (pop) { var pe = overlay.querySelector('.ao-pop-host'); if (pe && pe.firstChild) place(pe.firstChild); } });
      document.addEventListener('visibilitychange', schedule);
      v3.init();
      setInterval(schedule, 1000);
      // Alerts strip dismiss/jump buttons come from the alert template via data-act hooks.
      var boot = function () { return loadThemes().then(function () { return loadTheme(chooseId()); }); };
      if (live) {
        es = new EventSource('/events');
        es.onopen = function () { linked = true; schedule(); };
        es.onerror = function () { linked = false; schedule(); };
        es.onmessage = function (e) { var first = !S; try { setSnapshot(JSON.parse(e.data)); } catch (x) { return; } linked = true; if (first) boot(); };
        es.addEventListener('notice', onNotice);
        es.addEventListener('theme', function (e) {
          var j; try { j = JSON.parse(e.data); } catch (x) { return; }
          loadThemes().then(function () { if (j.id === themeId || j.id === 'neon') loadTheme(j.id === 'neon' ? themeId : (j.change === 'removed' ? 'neon' : j.id), true); });
        });
      } else boot();
      schedule();
    }
    function setView(m) { (S ? S.sessions : []).forEach(function (s) { view.mode[s.id] = m; }); schedule(); }
    return { v3: v3, start: start, setSnapshot: setSnapshot, setView: setView, setTheme: setTheme, loadThemes: loadThemes, themes: function () { return themes; }, current: function () { return themeId; }, render: render, ready: function () { return !!theme; } };
  }
  root.AgentOps = { createApp: createApp };
})(typeof self !== 'undefined' ? self : this);
