/* Agent Ops v3 controller: screens (hash routing), permission answers, away card, history and replay, projects, ambient.
   create(host) is called once by ui.js. All state is in `st`; nothing here touches live session data (replay uses its own copy). */
(function (root) {
  'use strict';
  var VM = root.VM, Tpl = root.Tpl, F = VM.fmt, esc = Tpl.esc;
  var SCREENS = ['live', 'constellation', 'codemap', 'history', 'projects', 'ambient'];
  var AWAY_KEY = 'agentops.away.v1';

  function create(host) {
    var st = {
      screen: 'live', sub: '', cons: { sel: '' }, permNotes: {}, permErr: {}, permBusy: {}, flash: null, scrollPerm: '', pendingJump: '',
      away: { open: false, loading: false, error: '', data: null, since: 0, until: 0, quietUntil: 0, autoHide: 0, brief: false, checking: false, lastSeen: Date.now(), lastDismissed: 0, lastWrite: 0, init: false },
      hist: { project: '', src: '', day: '', flag: '', q: '', data: null, loading: false, error: '', seq: 0 },
      rp: { sid: '', meta: null, data: null, at: 0, playing: false, speed: 1, error: '', busy: false, pending: null, dragging: false, seq: 0, timer: 0, view: { mode: {}, range: {}, expanded: {} }, seen: {}, cardH: '' },
      proj: { range: '7', src: '', data: null, loading: false, error: '', page: null, pageError: '', seq: 0 },
      amb: { on: false, marks: {}, pulse: {}, prev: {}, lastActive: Date.now(), night: false, dim: false, timer: 0, fs: false, wrap: null, beeped: '', prevOverflow: '' }
    };
    var qT = 0, flashT = 0;
    var cm = root.CodeMapScreen ? root.CodeMapScreen.create(host) : null;
    if (cm) { st.cm = cm.st; st.cmApi = { loadDetail: cm.loadDetail }; }
    function cfg() { var S = host.S(); return (S && S.cfg) || {}; }
    function reduced() { return !!(root.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) || document.documentElement.getAttribute('data-motion') === 'reduced'; }
    function enc(s) { return encodeURIComponent(s); }
    function go(scr, sub) { var h = '#' + scr + (sub ? '/' + enc(sub) : ''); if (location.hash === h) route(); else location.hash = h; }
    function failText(d, off) { return d.error === 'HTTP 404' ? off : (d.error || 'Could not reach the server.'); }

    // ---------- routing ----------
    function route() {
      var parts = String(location.hash || '').replace(/^#/, '').split('/'), scr = parts[0] || (host.startScreen && host.startScreen()) || 'live', sub = '';
      try { sub = parts.length > 1 ? decodeURIComponent(parts.slice(1).join('/')) : ''; } catch (e) { sub = ''; }
      if (SCREENS.indexOf(scr) < 0 || (scr === 'ambient' && cfg().ambient === false) || (scr === 'constellation' && cfg().constellation === false) || (scr === 'codemap' && (cfg().codeMap === false || !cm))) { scr = 'live'; sub = ''; }
      var prev = st.screen, prevSub = st.sub;
      if (prev === 'ambient' && scr !== 'ambient') leaveAmbient();
      st.screen = scr; st.sub = sub;
      if (prev !== scr || prevSub !== sub) { host.closeDrawer(); host.closePop(); }
      if (scr === 'history' && sub) { if (st.rp.sid !== sub) openReplay(sub); } else closeReplay();
      if (scr === 'history' && !sub) loadHistory();
      if (scr === 'projects') { if (sub) loadProjectPage(sub); else loadProjects(); }
      if (scr === 'ambient') enterAmbient();
      if (cm) { if (scr === 'codemap') cm.open(sub); else cm.close(); }
      if (prev !== scr || prevSub !== sub) root.scrollTo(0, 0);
      host.schedule();
    }

    // ---------- permissions (feature 1) ----------
    function firstPending() { var c = host.ctx(); return c ? VM.pendingPerms(c)[0] || null : null; }
    function decide(id, decision) {
      if (st.permBusy[id]) return;
      var note = decision === 'deny' ? String(st.permNotes[id] || '').slice(0, 300) : '';
      st.permBusy[id] = 1; delete st.permErr[id];
      host.post('/api/permission/' + enc(id) + '/decide', { decision: decision, note: note }).then(function (r) {
        delete st.permBusy[id];
        if (r.error) st.permErr[id] = r.error === 'HTTP 409' ? 'Already answered.' : r.error === 'HTTP 404' ? 'That request is gone.' : r.error === 'HTTP 403' ? 'The server refused it (reload the page).' : 'Could not send the answer (' + r.error + ').';
        host.schedule();
      });
    }
    function openPerm(id, sid) {
      st.flash = { id: id, until: Date.now() + 3000 }; st.scrollPerm = id; clearTimeout(flashT); flashT = setTimeout(host.schedule, 3100);
      if (st.screen !== 'live') go('live'); else host.schedule();
      if (!id && sid) st.pendingJump = sid;
    }
    function fallbackPerms(c, sid, html) {
      var miss = VM.permsFor(c, sid, null).filter(function (p) { return html.indexOf('data-perm="' + esc(p.id) + '"') < 0; });
      return miss.length ? html + '<div class="perm-fallback">' + miss.map(function (p) { return host.R('permission', p, c); }).join('') + '</div>' : html;
    }

    // ---------- away card (feature 2) ----------
    function persistSeen(force) {
      var a = st.away, now = Date.now();
      if (!host.live || (!force && now - a.lastWrite < 10000)) return;
      a.lastWrite = now; host.store(AWAY_KEY, { lastSeen: a.lastSeen, lastDismissed: a.lastDismissed });
    }
    function awayMs() { return (cfg().awayMinutes || 10) * 60000; }
    function fetchDigest(since, manual) {
      var a = st.away, now = Date.now();
      a.checking = true; if (manual) { a.loading = true; a.open = true; a.error = ''; a.data = null; a.since = since; a.until = now; a.quietUntil = 0; host.schedule(); }
      host.fetchJson('/api/digest?since=' + Math.floor(since)).then(function (d) {
        a.checking = false; a.loading = false;
        if (!d || d.error || typeof d.since !== 'number') { if (manual) a.error = failText(d || {}, 'The digest is turned off in config.json.'); else a.open = false; host.schedule(); return; }
        a.data = d; a.since = d.since; a.until = d.until || Date.now(); a.error = '';
        if (d.quiet) { a.open = false; a.quietUntil = Date.now() + 6000; a.autoHide = 0; setTimeout(host.schedule, 6100); }
        else { a.open = true; a.quietUntil = 0; a.autoHide = a.brief && st.screen !== 'ambient' ? Date.now() + 20000 : 0; }
        a.brief = false; host.schedule();
      }).catch(function () { a.checking = false; a.loading = false; if (manual) a.error = 'Could not reach the server.'; host.schedule(); });
    }
    function checkAway() {
      var a = st.away, since = Math.max(a.lastSeen, a.lastDismissed);
      if (a.checking || cfg().awayCard === false || Date.now() - since < 60000) return;
      a.brief = st.screen === 'ambient'; fetchDigest(since, false);
    }
    function activity() {
      var a = st.away, now = Date.now();
      st.amb.lastActive = now;
      if (host.live && host.S() && now - a.lastSeen >= awayMs()) checkAway();
      a.lastSeen = now; persistSeen(false);
    }
    function dayStart() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
    function digestRange(v) {
      var a = st.away, now = Date.now(), since = v === 'hour' ? now - 3600000 : v === 'dismissed' ? (a.lastDismissed || dayStart()) : dayStart();
      a.brief = false; fetchDigest(since, true);
    }
    function digestPop() {
      var a = st.away, ds = a.lastDismissed ? F.hm(a.lastDismissed) : 'this morning';
      return '<div class="pop digestpop" role="dialog" aria-label="Digest range"><div class="pop-h"><h2>WHILE YOU WERE AWAY</h2></div><p class="dim mono small">What changed in the range you pick.</p>' +
        '<button type="button" class="btn" data-act="digest-range" data-v="morning">SINCE THIS MORNING</button><button type="button" class="btn" data-act="digest-range" data-v="hour">LAST HOUR</button>' +
        '<button type="button" class="btn" data-act="digest-range" data-v="dismissed">SINCE LAST DISMISSED (' + esc(ds) + ')</button></div>';
    }
    function awayItems(c) { var vm = VM.awayCard(c); return vm ? [{ k: 'away', h: host.R('awayCard', vm, c) }] : []; }

    // ---------- history and replay (feature 3) ----------
    function loadHistory() {
      var h = st.hist, q = [], seq = ++h.seq;
      ['project', 'src', 'day', 'flag', 'q'].forEach(function (k) { if (h[k]) q.push(k + '=' + enc(h[k])); });
      h.loading = true; h.error = '';
      host.fetchJson('/api/history' + (q.length ? '?' + q.join('&') : '')).then(function (d) {
        if (seq !== h.seq) return; h.loading = false;
        if (!d || d.error || !Array.isArray(d.sessions)) { h.error = failText(d || {}, 'History is turned off in config.json.'); h.data = null; } else h.data = d;
        host.schedule();
      }).catch(function () { if (seq === h.seq) { h.loading = false; h.error = 'Could not reach the server.'; host.schedule(); } });
    }
    function stopPlay() { var r = st.rp; r.playing = false; clearInterval(r.timer); r.timer = 0; }
    function closeReplay() { var r = st.rp; stopPlay(); if (r.sid) { r.sid = ''; r.meta = null; r.data = null; r.error = ''; r.seen = {}; r.cardH = ''; r.seq++; r.pending = null; } }
    function openReplay(sid) {
      var r = st.rp; closeReplay();
      r.sid = sid; r.speed = 1; r.view = { mode: {}, range: {}, expanded: {} }; var seq = ++r.seq;
      host.fetchJson('/api/replay/' + enc(sid) + '/meta').then(function (m) {
        if (seq !== r.seq) return;
        if (!m || m.error || !m.first) { r.error = failText(m || {}, 'History is turned off in config.json.'); host.schedule(); return; }
        r.meta = m; seek(m.blackBox || m.first); host.schedule();
      }).catch(function () { if (seq === r.seq) { r.error = 'Could not reach the server.'; host.schedule(); } });
    }
    function seek(at) {
      var r = st.rp, m = r.meta; if (!m) return;
      at = Math.max(m.first, Math.min(m.last, Math.round(at))); r.at = at;
      if (r.busy) { r.pending = at; return; }
      r.busy = true; var seq = r.seq;
      host.fetchJson('/api/replay/' + enc(r.sid) + '?at=' + at).then(function (d) {
        r.busy = false; if (seq !== r.seq) return;
        if (!d || d.error || !d.session) r.error = failText(d || {}, 'Could not load that moment.'); else { r.data = d; r.error = ''; }
        if (r.pending != null) { var p = r.pending; r.pending = null; if (p !== at) seek(p); }
        host.schedule();
      }).catch(function () { r.busy = false; if (seq === r.seq) { r.error = 'Could not reach the server.'; host.schedule(); } });
    }
    function play() {
      var r = st.rp; if (!r.meta) return;
      if (r.playing) { stopPlay(); host.schedule(); return; }
      if (r.at >= r.meta.last) seek(r.meta.first);
      r.playing = true; clearInterval(r.timer);
      r.timer = setInterval(function () { if (r.at >= r.meta.last) { stopPlay(); host.schedule(); return; } seek(r.at + 300 * r.speed); }, 300);
      host.schedule();
    }
    function jumpTo(kind) {
      var r = st.rp, m = r.meta; if (!m) return;
      var n = (m.markers || []).filter(function (k) { return k.kind === kind && k.ts > r.at + 500; }).sort(function (a, b) { return a.ts - b.ts; })[0];
      if (n) seek(n.ts);
    }
    function pin() {
      var r = st.rp, m = r.meta; if (!m) return;
      host.post('/api/session/' + enc(m.id) + (m.pinned ? '/unpin' : '/pin'), {}).then(function (d) { if (!d.error) { m.pinned = !m.pinned; loadHistoryQuiet(); } else r.error = 'Could not change the pin (' + d.error + ').'; host.schedule(); });
    }
    function loadHistoryQuiet() { st.hist.data = null; }
    function replayCtx(c) {
      var r = st.rp, d = r.data; if (!d) return null;
      var S = c.S, rs = d.session, snap = Object.assign({}, S, { sessions: [rs], alerts: [], collisions: [], permissions: [], feed: [] });
      var rc = Object.assign({}, c, { S: snap, now: d.at, quiet: true, seen: r.seen, view: r.view, alertsBy: {}, details: {}, settings: Object.assign({}, c.settings, { muted: {} }), cfg: Object.assign({}, c.cfg, { notifications: false }) });
      rc.details[rs.id] = { rev: rs.rev, data: d.detail, ts: d.at };
      rc.widgets = VM.widgets(rc); rc.renderPart = function (p, v) { return host.R(p, v, rc); };
      return rc;
    }
    function replayHtml(c) {
      var rc = replayCtx(c); if (!rc) return '';
      var r = st.rp, d = r.data, h = host.R('session', VM.session(rc, d.session), rc);
      if (Object.keys(r.seen).length > 3000) r.seen = {};
      var perms = (d.perms || []);
      if (perms.length) h += '<section class="rp-perms"><h3>PERMISSION PROMPTS UP TO NOW</h3>' + perms.map(function (p) {
        return '<div class="rp-perm mono" data-kind="' + ({ allowed: 'done', denied: 'fail' }[p.state] || 'dim') + '"><b>' + esc(F.clock(p.ts)) + '</b><span>' + esc(p.tool) + '</span><span class="rp-t">' + esc(String(p.target || '').slice(0, 300)) + '</span><i>' + esc(String(p.state || '').toUpperCase()) + '</i></div>'; }).join('') + '</section>';
      return h;
    }
    function syncReplay(c) {
      var r = st.rp; if (st.screen !== 'history' || !st.sub) return;
      var inp = rootEl().querySelector('.scrub-in');
      if (inp && !r.dragging && String(inp.value) !== String(r.at)) inp.value = r.at;
      var at = rootEl().querySelector('[data-rp="at"]'), off = rootEl().querySelector('[data-rp="off"]');
      if (r.meta) {
        if (at) at.textContent = new Date(r.at).toLocaleString();
        if (off) off.textContent = '+' + F.dur(r.at - r.meta.first) + (r.busy ? ' · loading' : '');
      }
      var card = rootEl().querySelector('[data-rp="card"]');
      if (card && r.data) { var h = replayHtml(c); if (card.__h !== h) { card.innerHTML = h; card.__h = h; } }
    }
    function rootEl() { return host.rootEl; }

    // ---------- projects (feature 6) ----------
    function loadProjects() {
      var p = st.proj, seq = ++p.seq; p.loading = true; p.error = '';
      host.fetchJson('/api/projects?range=' + enc(p.range)).then(function (d) {
        if (seq !== p.seq) return; p.loading = false;
        if (!d || d.error || !Array.isArray(d.rows)) { p.error = failText(d || {}, 'Projects are turned off in config.json.'); p.data = null; } else p.data = d;
        host.schedule();
      }).catch(function () { if (seq === p.seq) { p.loading = false; p.error = 'Could not reach the server.'; host.schedule(); } });
    }
    function loadProjectPage(id) {
      var p = st.proj, seq = ++p.seq; p.page = null; p.pageError = '';
      host.fetchJson('/api/projects/' + enc(id) + '?range=' + enc(p.range)).then(function (d) {
        if (seq !== p.seq) return;
        if (!d || d.error) p.pageError = failText(d || {}, 'Projects are turned off in config.json.'); else p.page = d;
        host.schedule();
      }).catch(function () { if (seq === p.seq) { p.pageError = 'Could not reach the server.'; host.schedule(); } });
    }

    // ---------- ambient (feature 4) ----------
    function tryFullscreen() { try { var e = document.documentElement; if (document.fullscreenEnabled && !document.fullscreenElement && e.requestFullscreen) { st.amb.fs = true; e.requestFullscreen().catch(function () { st.amb.fs = false; }); } } catch (x) { st.amb.fs = false; } }
    function toggleFullscreen() { try { if (document.fullscreenElement) document.exitFullscreen(); else tryFullscreen(); } catch (x) { /* not allowed */ } }
    function openAmbient() { if (cfg().ambient === false) return; tryFullscreen(); go('ambient'); }
    function enterAmbient() {
      var a = st.amb; if (a.on) return;
      a.on = true; a.marks = {}; a.pulse = {}; a.prev = {}; a.beeped = ''; a.lastActive = Date.now();
      var w = document.createElement('div'); w.id = 'ao-ambient'; w.className = 'ambient'; w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'Ambient display'); host.overlay.appendChild(w); a.wrap = w;
      a.prevOverflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
      if (!reduced()) a.timer = setInterval(drift, 4 * 60000);
    }
    function leaveAmbient() {
      var a = st.amb; if (!a.on) return;
      a.on = false; clearInterval(a.timer); a.timer = 0; if (a.wrap) a.wrap.remove(); a.wrap = null; a.marks = {}; a.pulse = {}; a.prev = {};
      document.documentElement.style.overflow = a.prevOverflow || '';
      if (document.fullscreenElement) { a.fs = false; try { document.exitFullscreen(); } catch (x) { /* already out */ } }
      if (st.away.open && st.away.brief) st.away.autoHide = Date.now() + 20000;
    }
    function drift() { var w = st.amb.wrap; if (!w || reduced()) return; w.style.setProperty('--dx', Math.round(Math.random() * 20 - 10) + 'px'); w.style.setProperty('--dy', Math.round(Math.random() * 20 - 10) + 'px'); }
    function updateMarks(S, now) {
      var a = st.amb, seen = {};
      S.sessions.forEach(function (s) {
        seen[s.id] = 1; var p = a.prev[s.id];
        if (p && (p === 'work' || p === 'wait' || p === 'ask') && (s.status === 'idle' || s.status === 'ended') && !a.marks[s.id]) { a.marks[s.id] = 'done'; a.pulse[s.id] = now; }
        a.prev[s.id] = s.status;
      });
      [a.marks, a.pulse, a.prev].forEach(function (o) { Object.keys(o).forEach(function (k) { if (!seen[k]) delete o[k]; }); });
    }
    function ambientRender(c) {
      var a = st.amb; if (!a.on) enterAmbient();
      var S = c.S, now = c.now; updateMarks(S, now);
      a.night = VM.isNight(now, c.cfg.ambientNight);
      var vm = VM.ambient(c), dimMs = (c.cfg.ambientDimMinutes || 15) * 60000;
      if (vm.level === 3) a.lastActive = Date.now();
      a.dim = vm.level < 3 && Date.now() - a.lastActive > dimMs;
      var w = a.wrap, h = host.R('ambient', vm, c);
      if (w.__h !== h) { var M = root.AoMotion && root.AoMotion.on() ? root.AoMotion : null, cap = M && w.__h ? M.capture(w) : null; w.innerHTML = h; w.__h = h; if (cap) M.morph(w, cap); }
      w.setAttribute('data-level', vm.level); w.setAttribute('data-night', a.night ? '1' : '0'); w.setAttribute('data-dim', a.dim ? '1' : '0'); w.setAttribute('data-theme-mode', 'ambient');
      if (vm.hasTakeover) { var id = vm.takeover[0].id; if (a.beeped !== id) { a.beeped = id; if (c.settings.ambientSound && !a.night) host.beep('alert'); } } else a.beeped = '';
    }

    // ---------- per-render housekeeping ----------
    function tick(c) {
      var a = st.away, now = Date.now(), S = c.S;
      if (!a.init) { a.init = true; var s0 = host.live ? host.store(AWAY_KEY) : null; if (s0) { a.lastSeen = +s0.lastSeen || now; a.lastDismissed = +s0.lastDismissed || 0; if (now - a.lastSeen >= awayMs()) checkAway(); } a.lastSeen = now; persistSeen(true); }
      if (!document.hidden && now - st.amb.lastActive < 60000) { a.lastSeen = now; persistSeen(false); }
      if (a.autoHide && now > a.autoHide) { a.open = false; a.autoHide = 0; }
      var ids = {}; (S.permissions || []).forEach(function (p) { ids[p.id] = 1; });
      ['permNotes', 'permErr', 'permBusy'].forEach(function (k) { Object.keys(st[k]).forEach(function (id) { if (!ids[id]) delete st[k][id]; }); });
      if (st.flash && now > st.flash.until) st.flash = null;
    }
    function afterPatch(c) {
      syncReplay(c);
      if (st.screen === 'live' && st.scrollPerm) {
        var els = rootEl().querySelectorAll('[data-perm]'), id = st.scrollPerm, el = null;
        Array.prototype.forEach.call(els, function (e) { if (e.getAttribute('data-perm') === id) el = e; });
        if (el) { st.scrollPerm = ''; el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' }); }
      }
      if (st.screen === 'live' && st.pendingJump) { var sid = st.pendingJump; st.pendingJump = ''; host.jump(sid); }
    }
    function items(c) {
      var scr = st.screen;
      if (scr === 'history') return st.sub ? [{ k: 'replay', h: host.R('replay', VM.replay(c), c) }] : [{ k: 'history', h: host.R('history', VM.history(c), c) }];
      if (scr === 'constellation') return [{ k: 'constellation', h: host.R('constellation', VM.constellation(c), c) }];
      if (scr === 'codemap') return [{ k: 'codemap', h: host.R('codemap', VM.codemap(c), c) }];
      if (scr === 'projects') return [{ k: st.sub ? 'projectPage' : 'projects', h: st.sub ? host.R('projectPage', VM.projectPage(c), c) : host.R('projects', VM.projects(c), c) }];
      return [];
    }

    // ---------- events ----------
    function typing(t) { return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')); }
    function key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === 'Escape' && st.screen === 'ambient') { go('live'); return true; }
      if (cm && st.screen === 'codemap' && cm.key(e)) return true;
      if (typing(e.target) || !e.key || e.key.length !== 1) return false;
      var k = e.key.toLowerCase();
      if (k === 'a' || k === 'd' || k === 't') { var p = firstPending(); if (!p) return false; e.preventDefault(); decide(p.id, k === 'a' ? 'allow' : k === 'd' ? 'deny' : 'terminal'); return true; }
      if (k === 'f' && cfg().ambient !== false) { e.preventDefault(); if (st.screen === 'ambient') toggleFullscreen(); else openAmbient(); return true; }
      return false;
    }
    function click(act, t) {
      var v = t.getAttribute('data-v'), id = t.getAttribute('data-id');
      switch (act) {
        case 'perm-allow': decide(id, 'allow'); return true;
        case 'perm-deny': decide(id, 'deny'); return true;
        case 'perm-term': decide(id, 'terminal'); return true;
        case 'perm-first': { var p = firstPending(); if (p) openPerm(p.id, p.sid); return true; }
        case 'perm-note': return true;
        case 'digest': host.togglePop({ type: 'digest', anchor: t, sel: '[data-act="digest"]' }); return true;
        case 'digest-range': host.closePop(); digestRange(v); return true;
        case 'away-dismiss': { var a = st.away; a.lastDismissed = a.until || Date.now(); a.open = false; a.quietUntil = 0; persistSeen(true); host.schedule(); return true; }
        case 'ambient': openAmbient(); return true;
        case 'ambient-exit': go('live'); return true;
        case 'ambient-sound': { var s = host.settings; s.ambientSound = !s.ambientSound; host.save(); if (s.ambientSound) host.beep('notify'); host.schedule(); return true; }
        case 'ambient-full': toggleFullscreen(); return true;
        case 'rp-play': play(); return true;
        case 'rp-speed': st.rp.speed = +v || 1; host.schedule(); return true;
        case 'rp-jump': jumpTo(v); return true;
        case 'rp-start': if (st.rp.meta) seek(v === 'black' ? st.rp.meta.blackBox : st.rp.meta.first); return true;
        case 'rp-pin': pin(); return true;
        case 'rp-seek': return true;
        case 'cons-sel': st.cons.sel = t.getAttribute('data-sid') + '|' + (t.getAttribute('data-agent') || 'main'); host.schedule(); return true;
        case 'proj-range': st.proj.range = v; if (st.sub) loadProjectPage(st.sub); else loadProjects(); host.schedule(); return true;
        default: return cm ? cm.click(act, t) : false;
      }
    }
    function onInput(e) {
      var t = e.target, act = t.getAttribute && t.getAttribute('data-act');
      if (cm && act && act.indexOf('cm-') === 0) { cm.input(t); return; }
      if (act === 'perm-note') st.permNotes[t.getAttribute('data-id')] = t.value;
      else if (act === 'rp-seek') seek(+t.value);
      else if (act === 'hist-q') { st.hist.q = t.value; clearTimeout(qT); qT = setTimeout(loadHistory, 300); }
    }
    function onChange(e) {
      var t = e.target, act = t.getAttribute && t.getAttribute('data-act');
      if (cm && act && act.indexOf('cm-') === 0) { cm.change(t); return; }
      if (act === 'hist-filter') { st.hist[t.getAttribute('data-k')] = t.value; loadHistory(); host.schedule(); }
      else if (act === 'proj-src') { st.proj.src = t.value; host.schedule(); }
    }
    function init() {
      root.addEventListener('hashchange', route);
      ['mousemove', 'keydown', 'pointerdown', 'touchstart', 'wheel'].forEach(function (n) { document.addEventListener(n, activity, { passive: true }); });
      document.addEventListener('visibilitychange', function () { if (document.hidden) { st.away.lastSeen = Date.now(); persistSeen(true); } else activity(); });
      document.addEventListener('pointerdown', function (e) { if (e.target.closest && e.target.closest('.scrub-in')) st.rp.dragging = true; });
      var up = function () { st.rp.dragging = false; }; document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
      document.addEventListener('input', onInput); document.addEventListener('change', onChange);
      document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement && st.amb.fs && st.screen === 'ambient') { st.amb.fs = false; go('live'); } });
      route();
    }
    function notice(n) { var a = st.amb; if (a.on && n.kind === 'fail' && n.sid) { a.marks[n.sid] = 'fail'; a.pulse[n.sid] = Date.now(); host.schedule(); } }

    return { st: st, init: init, route: route, screen: function () { return st.screen; }, sub: function () { return st.sub; }, items: items, awayItems: awayItems, tick: tick, afterPatch: afterPatch, ambientRender: ambientRender, click: click, key: key,
      notice: notice, openPerm: openPerm, fallbackPerms: fallbackPerms, digestPop: digestPop, replayCtx: function (c) { return st.screen === 'history' && st.sub ? replayCtx(c) : null; },
      replayDetail: function () { return st.rp.data ? { data: st.rp.data.detail } : null; }, dragging: function () { return st.screen === 'history' && st.sub && st.rp.dragging; }, replayView: function () { return st.rp.view; }, go: go };
  }
  root.V3 = { create: create };
})(typeof self !== 'undefined' ? self : this);
