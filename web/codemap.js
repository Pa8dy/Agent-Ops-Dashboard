/* Agent Ops Code map screen: a repository's files as a treemap (tile size = lines), with live agent activity laid over it:
   files being edited or read, agent positions and trails, collisions, uncommitted changes, 7-day hotspots and test cover.
   CodeMapScreen.create(host) is called by v3.js; VM.codemap(c) turns its state into the template's fields. */
(function (root) {
  'use strict';
  var VM = root.VM;
  var POLL = 3000, MAXT = 40, CAP = 60, W = 1000, H = 560;
  var LAYERS = [['heat', 'Live heat', 'work'], ['trails', 'Trails', 'work'], ['collisions', 'Collisions', 'ask'], ['changes', 'Uncommitted', 'wait'], ['hot7', '7-day hotspots', 'hi'], ['tests', 'Test cover', 'done']];
  var KEY = 'agentops.codemap.v1';

  function num(n) { return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function ago(ms) { ms = Math.max(0, ms); var s = Math.round(ms / 1000), m = Math.round(s / 60), h = Math.round(m / 60), d = Math.round(h / 24); return s < 60 ? s + 's' : m < 60 ? m + 'm' : h < 48 ? h + 'h' : d + 'd'; }
  function base(p) { var i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); }
  function under(p, dir) { return !dir || p === dir || p.indexOf(dir + '/') === 0; }
  function pc(v) { return (Math.round(v * 100) / 100) + '%'; }
  function modelKey(m) { m = String(m || '').toLowerCase(); return m.indexOf('opus') >= 0 ? 'opus' : m.indexOf('sonnet') >= 0 ? 'sonnet' : m.indexOf('haiku') >= 0 ? 'haiku' : 'other'; }

  // ---------- tree from the flat file list ----------
  function buildTree(files) {
    var rootN = { path: '', name: '', dir: true, kids: {}, size: 0, files: 0 };
    files.forEach(function (f) {
      var parts = f[0].split('/'), n = rootN, p = '';
      for (var i = 0; i < parts.length - 1; i++) {
        p = p ? p + '/' + parts[i] : parts[i];
        n = n.kids[parts[i]] || (n.kids[parts[i]] = { path: p, name: parts[i], dir: true, kids: {}, size: 0, files: 0 });
      }
      n.kids[parts[parts.length - 1]] = { path: f[0], name: parts[parts.length - 1], dir: false, size: Math.max(1, f[1] || 0), lines: f[1] || 0, bin: !!f[2], test: !!f[3], cover: f.length > 4 ? f[4] : -1, files: 1 };
    });
    (function sum(n) { if (!n.dir) return; var s = 0, c = 0; Object.keys(n.kids).forEach(function (k) { sum(n.kids[k]); s += n.kids[k].size; c += n.kids[k].files; }); n.size = Math.max(1, s); n.files = c; })(rootN);
    return rootN;
  }
  function nodeAt(tree, p) {
    if (!p) return tree;
    var parts = p.split('/'), n = tree;
    for (var i = 0; i < parts.length; i++) { n = n && n.dir ? n.kids[parts[i]] : null; if (!n) return null; }
    return n;
  }
  // A folder with one child folder shows as "a/b"; small folders open in place until there are about MAXT tiles.
  function compact(n) { while (n.dir) { var ks = Object.keys(n.kids); if (ks.length !== 1 || !n.kids[ks[0]].dir) break; n = n.kids[ks[0]]; } return n; }
  function tilesFor(dirNode) {
    var items = Object.keys(dirNode.kids).map(function (k) { return compact(dirNode.kids[k]); });
    for (var guard = 0; guard < 200; guard++) {
      var best = null;
      items.forEach(function (x) { if (x.dir && items.length - 1 + Object.keys(x.kids).length <= MAXT && (!best || x.files < best.files)) best = x; });
      if (!best) break;
      items.splice(items.indexOf(best), 1);
      Object.keys(best.kids).forEach(function (k) { items.push(compact(best.kids[k])); });
    }
    items.sort(function (a, b) { return b.size - a.size; });
    if (items.length > CAP) {
      var rest = items.slice(CAP - 1), more = { path: '', name: '+' + rest.length + ' smaller', dir: false, more: true, size: 0, files: 0, members: rest };
      rest.forEach(function (x) { more.size += x.size; more.files += x.files; });
      items = items.slice(0, CAP - 1).concat([more]);
    }
    return items;
  }
  // Squarified treemap in a W x H box.
  function squarify(items, x, y, w, h) {
    // every tile gets at least 3% of the area so small files stay visible and clickable
    var raw = items.reduce(function (a, b) { return a + b.size; }, 0) || 1, floor = raw * 0.03, sz = function (it) { return Math.max(it.size, floor); };
    var out = [], total = items.reduce(function (a, b) { return a + sz(b); }, 0) || 1, scale = w * h / total;
    var rest = items.map(function (it) { return { it: it, a: sz(it) * scale }; });
    function worst(row, side) { var s = 0, mx = 0, mn = Infinity; row.forEach(function (r) { s += r.a; mx = Math.max(mx, r.a); mn = Math.min(mn, r.a); }); var s2 = s * s, l2 = side * side; return Math.max(l2 * mx / s2, s2 / (l2 * mn)); }
    while (rest.length) {
      var side = Math.min(w, h), row = [rest[0]], i = 1;
      while (i < rest.length && worst(row.concat([rest[i]]), side) <= worst(row, side)) { row.push(rest[i]); i++; }
      rest = rest.slice(i);
      var sum = row.reduce(function (a, r) { return a + r.a; }, 0);
      if (w >= h) { var cw = sum / h, cy = y; row.forEach(function (r) { var rh = r.a / cw; out.push({ it: r.it, x: x, y: cy, w: cw, h: rh }); cy += rh; }); x += cw; w -= cw; }
      else { var rh2 = sum / w, cx = x; row.forEach(function (r) { var rw = r.a / rh2; out.push({ it: r.it, x: cx, y: y, w: rw, h: rh2 }); cx += rw; }); y += rh2; h -= rh2; }
    }
    return out;
  }

  function create(host) {
    var saved = (host.live && host.store(KEY)) || {};
    var st = {
      open: false, repos: [], reposAt: 0, repo: saved.repo || '', dir: '', sel: '', layers: Object.assign({ heat: true, trails: true, collisions: true, changes: true, hot7: false, tests: false }, saved.layers || {}),
      map: null, mapRepo: '', live: null, loading: false, error: '', detail: {}, detailAt: {}, timer: 0, seq: 0, rescanning: false,
      gh: { open: false, text: '', busy: false, error: '' }, tree: null, treeId: ''
    };
    function save() { if (host.live) host.store(KEY, { repo: st.repo, layers: st.layers }); }
    function enc(s) { return encodeURIComponent(s); }

    function loadRepos() {
      return host.fetchJson('/api/codemap/repos').then(function (d) {
        st.repos = (d && d.repos) || []; st.reposAt = Date.now();
        if (d && d.error) st.error = d.error;
        if (!st.repo || !st.repos.some(function (r) { return r.id === st.repo; })) st.repo = st.repos.length ? st.repos[0].id : '';
        host.schedule();
      }).catch(function () { st.error = 'Could not reach the server.'; host.schedule(); });
    }
    function loadMap(rescan) {
      if (!st.repo) return Promise.resolve();
      var seq = ++st.seq, id = st.repo; st.loading = !st.map || st.mapRepo !== id; st.rescanning = !!rescan;
      return host.fetchJson('/api/codemap?repo=' + enc(id) + (rescan ? '&rescan=1' : '')).then(function (d) {
        if (seq !== st.seq) return;
        st.loading = false; st.rescanning = false;
        if (!d || d.error && !d.files) { st.error = (d && d.error) || 'Could not load the map.'; host.schedule(); return; }
        st.error = d.error || ''; st.map = d; st.mapRepo = id;
        if (st.treeId !== id + '|' + d.scanId) { st.tree = buildTree(d.files || []); st.treeId = id + '|' + d.scanId; st.detail = {}; st.detailAt = {}; }
        if (st.dir && !nodeAt(st.tree, st.dir)) st.dir = '';
        loadLive(); host.schedule();
      }).catch(function () { if (seq === st.seq) { st.loading = false; st.error = 'Could not reach the server.'; host.schedule(); } });
    }
    function loadLive() {
      if (!st.repo || !st.open) return;
      var id = st.repo;
      host.fetchJson('/api/codemap/live?repo=' + enc(id)).then(function (d) {
        if (id !== st.repo || !d || d.error) return;
        st.live = d;
        if (st.map && d.scanId && d.scanId !== st.map.scanId && st.mapRepo === id) loadMap(false);
        host.schedule();
      }).catch(function () { /* next poll */ });
      if (Date.now() - st.reposAt > 30000) loadRepos();
    }
    function loadDetail(p) {
      if (!p || !st.repo) return;
      var k = st.repo + '|' + p, now = Date.now();
      if (st.detailAt[k] && now - st.detailAt[k] < 15000) return;
      st.detailAt[k] = now;
      host.fetchJson('/api/codemap/file?repo=' + enc(st.repo) + '&path=' + enc(p)).then(function (d) { st.detail[k] = d || {}; host.schedule(); }).catch(function () { delete st.detailAt[k]; });
    }
    function open(sub) {
      if (sub && sub !== st.repo) { st.repo = sub; st.map = null; st.live = null; st.dir = ''; st.sel = ''; save(); }
      if (!st.open) { st.open = true; st.timer = setInterval(function () { if (!document.hidden) loadLive(); }, POLL); }
      loadRepos().then(function () { loadMap(false); });
    }
    function close() { st.open = false; if (st.timer) clearInterval(st.timer); st.timer = 0; }
    function pickRepo(id) { if (id === st.repo) return; st.repo = id; st.map = null; st.live = null; st.tree = null; st.treeId = ''; st.dir = ''; st.sel = ''; st.error = ''; save(); loadMap(false); host.schedule(); }

    function click(act, t) {
      var v = t.getAttribute('data-v') || '';
      switch (act) {
        case 'cm-dir': st.dir = v; st.sel = v; host.schedule(); return true;
        case 'cm-sel': st.sel = v; host.schedule(); return true;
        case 'cm-up': { var i = st.dir.lastIndexOf('/'); st.dir = i < 0 ? '' : st.dir.slice(0, i); host.schedule(); return true; }
        case 'cm-layer': st.layers[v] = !st.layers[v]; save(); host.schedule(); return true;
        case 'cm-rescan': loadMap(true); host.schedule(); return true;
        case 'cm-gh': st.gh.open = !st.gh.open; st.gh.error = ''; host.schedule(); return true;
        case 'cm-gh-add': ghAdd(); return true;
        case 'cm-gh-remove': host.post('/api/codemap/github/remove', { id: st.repo }).then(function () { st.repo = ''; st.map = null; loadRepos().then(function () { loadMap(false); }); }); return true;
        default: return false;
      }
    }
    function ghAdd() {
      var g = st.gh; if (!g.text.trim() || g.busy) return;
      g.busy = true; g.error = ''; host.schedule();
      host.post('/api/codemap/github', { repo: g.text.trim() }).then(function (d) {
        g.busy = false;
        if (!d || d.error || !d.id) { g.error = (d && d.error) || 'Could not add that repository.'; host.schedule(); return; }
        g.open = false; g.text = '';
        loadRepos().then(function () { pickRepo(d.id); });
      }).catch(function () { g.busy = false; g.error = 'Could not reach the server.'; host.schedule(); });
    }
    function change(t) { var act = t.getAttribute('data-act'); if (act === 'cm-repo') { pickRepo(t.value); return true; } return false; }
    function input(t) { var act = t.getAttribute('data-act'); if (act === 'cm-gh-text') { st.gh.text = t.value; return true; } return false; }
    function key(e) {
      if (!st.open) return false;
      var t = e.target; if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) { if (e.key === 'Enter' && t.getAttribute('data-act') === 'cm-gh-text') { e.preventDefault(); ghAdd(); return true; } return false; }
      if (e.key === 'Backspace' && st.dir) { e.preventDefault(); click('cm-up', t); return true; }
      return false;
    }
    return { st: st, open: open, close: close, click: click, change: change, input: input, key: key, loadDetail: loadDetail };
  }

  // ---------- view model ----------
  VM.codemap = function (c) {
    var st = c.v3 && c.v3.cm, cmApi = c.v3 && c.v3.cmApi;
    var out = { repos: [], hasRepos: false, loading: true, error: '', note: '', hasNote: false, crumbs: [], canUp: false, layers: [], kpis: [], tiles: [], dots: [], trails: [], hasMap: false, sel: [], hasSel: false,
      hot: [], hasHot: false, hotTitle: '', sourceLabel: '', sourceState: 'idle', scanLabel: '', ghOpen: false, ghBusy: false, ghError: '', hasGhError: false, ghText: '', isGh: false, emptyText: '', hasEmpty: false, rescanning: false, legend: [] };
    if (!st) return Object.assign(out, { loading: false, hasEmpty: true, emptyText: 'The code map is not available.' });
    var now = Date.now(), L = st.layers, map = st.map, live = st.live || { files: [], agents: [], changes: [], hot: [], checks: {}, days: [] };
    out.repos = st.repos.map(function (r) { return { id: r.id, label: (r.source === 'github' ? 'GitHub · ' : '') + r.name + (r.live ? ' · ' + r.live + ' live' : ''), selected: r.id === st.repo }; });
    out.hasRepos = out.repos.length > 0;
    out.ghOpen = st.gh.open; out.ghBusy = st.gh.busy; out.ghError = st.gh.error; out.hasGhError = !!st.gh.error; out.ghText = st.gh.text; out.rescanning = st.rescanning;
    out.layers = LAYERS.map(function (x) { return { key: x[0], label: x[1], kind: x[2], on: !!L[x[0]] }; });
    if (!out.hasRepos && st.reposAt) return Object.assign(out, { loading: false, hasEmpty: true, emptyText: 'No repositories yet. Start Claude Code or Codex in a project folder and it appears here, or add a GitHub repository.' });
    if (!map || !st.tree) return Object.assign(out, { loading: !st.error, error: st.error });
    out.loading = false; out.error = st.error || map.error || '';
    out.isGh = map.source === 'github';
    out.sourceLabel = map.source === 'github' ? 'GITHUB · ' + map.root + (map.branch ? ' @ ' + map.branch : '') : 'LOCAL SCAN · ' + map.root + (map.branch ? ' @ ' + map.branch : '');
    out.sourceState = map.source === 'github' ? 'wait' : 'done';
    out.scanLabel = 'scanned ' + ago(now - map.scannedAt) + ' ago · ' + num(map.files.length) + ' files' + (map.truncated ? ' (capped)' : '') + (map.approx ? ' · size from bytes' : '');
    if (live.note) { out.note = live.note; out.hasNote = true; }

    // index live data by path
    var F = {}, CH = {}, HOT = {}, hotMax = 1;
    (live.files || []).forEach(function (f) { F[f.rel] = f; });
    (live.changes || []).forEach(function (x) { CH[x.rel] = x; });
    (live.hot || []).forEach(function (x) { HOT[x.rel] = x; hotMax = Math.max(hotMax, x.edits); });
    function agg(p, dir) {
      var a = { editing: false, read: false, collision: false, mods: 0, add: 0, del: 0, hot: 0, agents: {} };
      function take(rel) {
        var f = F[rel]; if (f) { if (f.editing) a.editing = true; if (f.read) a.read = true; if (f.collision) a.collision = true; f.agents.forEach(function (g) { a.agents[g.key] = g; }); }
        var ch = CH[rel]; if (ch) { a.mods++; a.add += ch.add || 0; a.del += ch.del || 0; }
        var h = HOT[rel]; if (h) a.hot += h.edits;
      }
      if (!dir) take(p); else { Object.keys(F).concat(Object.keys(CH), Object.keys(HOT)).forEach(function (rel) { if (under(rel, p) && rel !== p) take(rel); }); }
      return a;
    }

    // navigation
    var dirNode = nodeAt(st.tree, st.dir) || st.tree, crumbs = [{ label: map.name, path: '', last: !st.dir }];
    if (st.dir) { var acc = ''; st.dir.split('/').forEach(function (part, i, arr) { acc = acc ? acc + '/' + part : part; crumbs.push({ label: part, path: acc, last: i === arr.length - 1 }); }); }
    out.crumbs = crumbs; out.canUp = !!st.dir;

    // auto selection: a collision, else a file being edited, else this week's busiest file
    var selPath = st.sel;
    if (!selPath) {
      var pick = (live.files || []).filter(function (f) { return f.collision; })[0] || (live.files || []).filter(function (f) { return f.editing; })[0] || (live.hot || [])[0];
      selPath = pick ? pick.rel : '';
    }

    // tiles
    var placed = squarify(tilesFor(dirNode), 0, 0, W, H), tileOf = {}, tests = 0;
    out.tiles = placed.map(function (t) {
      var it = t.it, isDir = it.dir, p = it.path, a = it.more ? { editing: false, read: false, collision: false, mods: 0, add: 0, del: 0, hot: 0, agents: {} } : agg(p, isDir);
      var label = it.more ? it.name : st.dir && p.indexOf(st.dir + '/') === 0 ? p.slice(st.dir.length + 1) : p;
      if (!isDir && !it.more && t.w < 170) label = base(p);
      var heat = L.heat ? (a.editing ? 'edit' : a.read ? 'read' : '') : '', hotLvl = L.hot7 && a.hot ? Math.min(4, 1 + Math.floor(a.hot / hotMax * 3.999)) : 0;
      var cover = '';
      if (L.tests && !isDir && !it.more && !it.bin) cover = it.test ? 'test' : it.cover > 0 ? 'yes' : it.cover === 0 ? 'no' : '';
      if (it.test) tests++;
      var sub = it.more ? num(it.files) + ' files' : isDir ? num(it.files) + (it.files === 1 ? ' file · ' : ' files · ') + num(it.size) + ' lines' : it.bin ? 'binary' : num(it.lines) + (it.lines === 1 ? ' line' : ' lines');
      var tile = { path: p, label: label, sub: sub, x: pc(t.x / W * 100), y: pc(t.y / H * 100), w: pc(t.w / W * 100), h: pc(t.h / H * 100), isDir: isDir, isMore: !!it.more,
        act: it.more ? 'cm-sel' : isDir ? 'cm-dir' : 'cm-sel', heat: heat, collision: L.collisions && a.collision, mod: L.changes && a.mods > 0,
        modLabel: isDir ? a.mods + ' M' : CH[p] ? (CH[p].untracked ? 'NEW +' + num(CH[p].add) : 'M +' + num(CH[p].add) + (CH[p].del ? ' -' + num(CH[p].del) : '')) : '',
        hot: hotLvl, cover: cover, selected: p === selPath || (isDir && selPath && under(selPath, p) && !st.sel), tiny: t.w < 70 || t.h < 34, small: t.w < 130 || t.h < 60,
        aria: (isDir ? 'Folder ' : 'File ') + label + ', ' + sub + (a.editing ? ', being edited' : a.read ? ', read recently' : '') + (a.collision ? ', two agents editing' : '') + (a.mods ? ', uncommitted changes' : ''),
        cx: (t.x + t.w / 2) / W * 100, cy: (t.y + t.h / 2) / H * 100, tx: t.x / W * 100, ty: t.y / H * 100, tw: t.w / W * 100, th: t.h / H * 100 };
      if (it.more) it.members.forEach(function (m) { tileOf[m.path] = tile; }); else tileOf[p] = tile;
      return tile;
    });
    function tileFor(rel) {
      if (!rel || !under(rel, st.dir)) return null;
      if (tileOf[rel]) return tileOf[rel];
      var p = rel; while (p.indexOf('/') > 0) { p = p.slice(0, p.lastIndexOf('/')); if (tileOf[p]) return tileOf[p]; }
      return null;
    }
    out.hasMap = out.tiles.length > 0;
    if (!out.hasMap) { out.hasEmpty = true; out.emptyText = map.error || 'No files found in this repository.'; }

    // agents and trails
    var stack = {};
    (live.agents || []).forEach(function (g) {
      var t = tileFor(g.at), mk = modelKey(g.model);
      if (L.trails && g.trail && g.trail.length > 1) {
        var pts = []; g.trail.forEach(function (x) { var tt = tileFor(x.rel); if (tt) { var pt = [tt.cx, tt.cy]; if (!pts.length || pts[pts.length - 1][0] !== pt[0] || pts[pts.length - 1][1] !== pt[1]) pts.push(pt); } });
        if (pts.length > 1) out.trails.push({ d: 'M' + pts.map(function (q) { return q[0].toFixed(2) + ' ' + q[1].toFixed(2); }).join(' L'), model: mk });
      }
      if (!t || g.state === 'ended') return;
      var k = (stack[t.path] = (stack[t.path] || 0) + 1) - 1;
      var right = t.tx + t.tw / 2 > 60;
      out.dots.push({ pos: right ? 'right:' + pc(Math.max(100 - t.tx - t.tw + 0.8, 0.5)) : 'left:' + pc(t.tx + 0.8), x: pc(t.tx + 0.8), y: pc(Math.min(t.ty + Math.max(t.th * 0.55, 6) + k * 5.2, 95)), label: (g.name === 'main' ? g.session + ' · main' : g.name) + (g.model ? ' · ' + g.model.toLowerCase() : ''),
        model: mk, state: g.state, working: g.state === 'work', aria: g.name + ' in ' + g.session + ' is at ' + g.at });
    });

    // KPIs
    var editing = (live.files || []).filter(function (f) { return f.editing; }).length, cols = (live.files || []).filter(function (f) { return f.collision; }).length;
    var chk = live.checks && live.checks.test;
    out.kpis = [
      { label: 'AGENTS HERE', value: String((live.agents || []).filter(function (g) { return g.state !== 'ended'; }).length), state: 'work' },
      { label: 'BEING EDITED', value: String(editing), state: editing ? 'work' : 'idle' },
      { label: 'COLLISIONS', value: String(cols), state: cols ? 'ask' : 'idle' },
      { label: 'UNCOMMITTED', value: String((live.changes || []).length), state: (live.changes || []).length ? 'wait' : 'idle' },
      { label: 'TESTS', value: chk ? (chk.ok ? 'PASS' : 'FAIL') : tests ? tests + ' files' : 'none', state: chk ? (chk.ok ? 'done' : 'fail') : 'idle', sub: chk ? ago(now - chk.ts) + ' ago' : '' }
    ];
    out.kpis.forEach(function (k) { k.sub = k.sub || ''; k.hasSub = !!k.sub; });
    out.legend = [{ state: 'work', text: 'being edited' }, { state: 'wait', text: 'read recently / uncommitted' }, { state: 'ask', text: 'two agents on one file' }];
    if (L.hot7) out.legend.push({ state: 'fail', text: 'top strip: busiest this week' });
    if (L.tests) out.legend.push({ state: 'done', text: 'bottom strip: covered by tests (red: not covered)' });
    if (L.trails) out.legend.push({ state: 'hi', text: 'dashed line: agent trail, last 10 min' });

    // side panel
    if (selPath) {
      var node = nodeAt(st.tree, selPath), isDir2 = !!(node && node.dir), k2 = st.repo + '|' + selPath, det = st.detail[k2];
      if (cmApi) cmApi.loadDetail(selPath);
      var f2 = F[selPath], ch2 = CH[selPath], h2 = HOT[selPath], a2 = isDir2 ? agg(selPath, true) : null;
      var agents = f2 ? f2.agents : a2 ? Object.keys(a2.agents).map(function (x) { return a2.agents[x]; }) : [];
      var days = live.days || [], spark = h2 ? h2.days.slice() : days.map(function () { return 0; });
      if (isDir2) (live.hot || []).forEach(function (h) { if (under(h.rel, selPath)) (h.days || []).forEach(function (n, i) { spark[i] = (spark[i] || 0) + n; }); });
      var smax = Math.max.apply(null, spark.concat([1]));
      var stats = [];
      if (isDir2) { stats.push({ v: num(node.files), k: 'files', state: '' }, { v: num(node.size), k: 'lines', state: '' }, { v: String(a2.mods), k: 'uncommitted', state: a2.mods ? 'wait' : '' }); }
      else {
        stats.push({ v: ch2 ? (ch2.untracked ? 'NEW' : '+' + num(ch2.add)) : '0', k: 'uncommitted', state: ch2 ? 'wait' : '' });
        stats.push({ v: det && det.lastCommit ? ago(now - det.lastCommit) : det ? 'never' : '…', k: 'since commit', state: '' });
        stats.push({ v: det ? String(det.testCount || 0) : '…', k: 'tests cover it', state: det ? (det.test ? 'done' : det.testCount ? 'done' : 'fail') : '' });
      }
      var blastN = det && !isDir2 ? (det.blastTotal || 0) : 0;
      out.sel = [{ path: selPath, title: isDir2 ? selPath + '/' : selPath, kicker: st.sel ? 'SELECTED' : 'AUTO-SELECTED', isDir: isDir2,
        hasCollision: !!(f2 && f2.collision) || !!(a2 && a2.collision),
        collisionText: (function () { var ed = agents.filter(function (g) { return g.edit && now - g.last < 5 * 60000; }).map(function (g) { return g.name; }); return ed.length > 1 ? ed.slice(0, 3).join(' and ') + ' both edited this in the last few minutes.' : 'Two agents edited this in the last few minutes.'; })(),
        agents: agents.slice(0, 6).map(function (g) { var verb = g.edit ? 'Edit ×' + g.edit : g.read ? 'Read ×' + g.read : 'Search ×' + g.search; return { name: g.name, model: modelKey(g.model), text: verb + ' · ' + ago(now - g.last) + ' ago' }; }),
        hasAgents: agents.length > 0,
        stats: stats,
        showBlast: !isDir2 && !(map.source === 'github'),
        blastText: !det ? 'Working out what depends on this…' : blastN ? num(blastN) + (blastN === 1 ? ' file depends' : ' files depend') + ' on this' + (det.importerCount && det.importerCount < blastN ? ' (' + det.importerCount + ' directly)' : '') : 'Nothing in this repository loads this file.',
        blast: det && det.importers ? det.importers.slice(0, 10).map(function (p) { return { path: p, label: base(p) === p ? p : p }; }) : [], hasBlast: !!(det && det.importers && det.importers.length),
        tests: det && det.tests ? det.tests.slice(0, 6).map(function (p) { return { path: p }; }) : [], hasTests: !!(det && det.tests && det.tests.length),
        spark: spark.map(function (n, i) { return { h: Math.max(4, Math.round(n / smax * 100)) + '%', on: i === spark.length - 1 && n > 0, tip: (days[i] || '') + ': ' + n + (n === 1 ? ' edit' : ' edits') }; }),
        sparkText: h2 ? h2.edits + (h2.edits === 1 ? ' edit' : ' edits') + ' by ' + (h2.agents || 0) + (h2.agents === 1 ? ' agent' : ' agents') + ' in 7 days' : a2 && a2.hot ? a2.hot + ' edits in this folder in 7 days' : 'No edits in the last 7 days.',
        canOpen: isDir2 && st.dir !== selPath }];
      out.hasSel = true;
    }

    // hotspots without tests
    var hl = (live.hot || []).filter(function (h) { return !h.test; }).slice(0, 8);
    out.hot = hl.map(function (h) { return { path: h.rel, edits: h.edits + (h.edits === 1 ? ' edit' : ' edits'), tests: h.tests ? h.tests + (h.tests === 1 ? ' test' : ' tests') : 'no tests', state: h.tests ? 'done' : h.edits >= 10 ? 'fail' : 'ask' }; });
    out.hasHot = out.hot.length > 0;
    out.hotTitle = map.source === 'github' ? 'BUSIEST FILES · LAST 7 DAYS OF COMMITS' : 'HOTSPOTS · AGENT EDITS, LAST 7 DAYS';
    return out;
  };

  root.CodeMapScreen = { create: create, _squarify: squarify, _tiles: tilesFor, _tree: buildTree };
})(typeof window !== 'undefined' ? window : globalThis);
