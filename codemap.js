'use strict';
// Agent Ops code map: a map of a repository's files with live agent activity laid over it.
// The structure comes from a scan of the local folder (git ls-files when it is a git repo), or from GitHub through gh.
// Nothing here costs tokens or writes to the repository: git is read-only and gh only reads.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CODE_EXT = /\.(c?m?[jt]sx?|vue|svelte|py|css|scss|less|html?)$/i;
const BIN_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|psd|blend\d?|mp[34]|mov|avi|mkv|webm|wav|ogg|flac|zip|7z|rar|gz|tgz|bz2|xz|exe|dll|so|dylib|bin|pdf|docx?|xlsx?|pptx?|woff2?|ttf|otf|eot|class|jar|pyc|o|a|lib|db|sqlite)$/i;
const TEST_RE = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$/i;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', 'coverage', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj', '.cache', '.idea', '.vs']);
const RESOLVE_EXT = ['', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.css', '.scss', '.py', '/index.js', '/index.ts', '/index.tsx', '/index.jsx', '/__init__.py'];
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep', 'Glob']);
const MAX_READ = 2e6;

module.exports = function makeCodeMap(d) {
  // d: cfg, git, run, nk, normPath, projectOf, sessions(), indexRows(), dispName(s), statusOf, mainModel, subModel, LOG_DIR, EDIT_TOOLS, NO_GIT
  const scans = new Map();      // repo id -> { root, files: Map(rel -> entry), scanId, at, busy, error, branch, git }
  const ghMaps = new Map();     // repo id -> { full, at, busy, error, files, hot, branch }
  let hotCache = { at: 0, days: {}, byKey: new Map() };
  const GH_FILE = path.join(d.LOG_DIR, 'codemap-repos.json');
  const maxFiles = () => Math.max(500, Math.min(60000, Number(d.cfg.codeMapMaxFiles) || 20000));
  const rescanMs = () => Math.max(5, Number(d.cfg.codeMapRescanSeconds) || 30) * 1000;
  const lc = (s) => String(s).toLowerCase();
  const slash = (s) => String(s || '').replace(/\\/g, '/');

  // ---------- which repositories can be mapped ----------
  function ghList() { try { const a = JSON.parse(fs.readFileSync(GH_FILE, 'utf8')); return Array.isArray(a) ? a.filter((x) => x && /^[\w.-]+\/[\w.-]+$/.test(x.full)) : []; } catch (e) { return []; } }
  function ghSave(list) { try { fs.mkdirSync(d.LOG_DIR, { recursive: true }); fs.writeFileSync(GH_FILE, JSON.stringify(list, null, 1)); } catch (e) { /* read-only disk: list lives in memory only */ } }
  const ghId = (full) => 'gh-' + crypto.createHash('sha1').update(lc(full)).digest('hex').slice(0, 10);

  function repos() {
    const out = new Map(), now = Date.now();
    const add = (cwd, last, live) => {
      if (!cwd) return;
      const p = d.projectOf(cwd);
      if (!p || !p.root || p.key === 'unknown') return;
      let ok = false; try { ok = fs.statSync(p.root).isDirectory(); } catch (e) { ok = false; }
      if (!ok) return;
      const r = out.get(p.id) || { id: p.id, name: p.name, root: p.root, source: 'local', last: 0, live: 0 };
      r.last = Math.max(r.last, last || 0); if (live) r.live++;
      out.set(p.id, r);
    };
    d.sessions().forEach((s) => add(s.cwd, s.lastTs, !s.ended && now - s.lastTs < 30 * 60000));
    (d.indexRows() || []).forEach((r) => add(r.cwd, r.last, false));
    const list = Array.from(out.values()).sort((a, b) => b.live - a.live || b.last - a.last).slice(0, 40);
    ghList().forEach((g) => list.push({ id: ghId(g.full), name: g.full, root: '', source: 'github', last: g.added || 0, live: 0 }));
    return list;
  }
  const findRepo = (id) => repos().filter((r) => r.id === id)[0] || null;

  // ---------- local scan ----------
  async function listLocal(root) {
    if (!d.NO_GIT) {
      const r = await d.run('git', ['--no-optional-locks', '-c', 'core.quotepath=off', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], root, 20000);
      if (!r.err) return Array.from(new Set(r.stdout.split('\0').filter(Boolean))).slice(0, maxFiles());
    }
    const out = [], stack = [''];
    while (stack.length && out.length < maxFiles()) {
      const rel = stack.pop();
      let ents = [];
      try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (e) { continue; }
      ents.forEach((e) => {
        if (e.name.startsWith('.') && e.name !== '.github') { if (e.isDirectory()) return; }
        const r2 = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !/^backup-/i.test(e.name)) stack.push(r2); } else if (e.isFile()) out.push(r2);
      });
    }
    return out;
  }
  function importsOf(rel, text) {
    const ext = path.extname(rel).toLowerCase(), specs = [];
    const grab = (re) => { let m; re.lastIndex = 0; while ((m = re.exec(text)) && specs.length < 400) specs.push(m[1]); };
    if (/\.(c?m?[jt]sx?|vue|svelte)$/.test(ext)) {
      grab(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g); grab(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g);
      grab(/require\s*\(\s*['"]([^'"]+)['"]\s*\)/g); grab(/^\s*import\s+['"]([^'"]+)['"]/gm);
    } else if (/\.html?$/.test(ext)) {
      grab(/<script[^>]+src\s*=\s*["']([^"']+)["']/gi); grab(/<link[^>]+href\s*=\s*["']([^"']+)["']/gi);
    } else if (/\.(css|scss|less)$/.test(ext)) {
      grab(/@import\s+(?:url\()?\s*["']([^"']+)["']/g);
    } else if (ext === '.py') {
      let m; const a = /^\s*from\s+(\.*[\w.]*)\s+import\s+\(?([\w, ]+)/gm, b = /^\s*import\s+([\w.]+)/gm;
      while ((m = a.exec(text))) { specs.push('py:' + m[1]); m[2].split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean).slice(0, 20).forEach((n) => specs.push('py:' + m[1] + (/\.$/.test(m[1]) ? '' : '.') + n)); }
      while ((m = b.exec(text))) specs.push('py:' + m[1]);
    }
    return specs;
  }
  function resolveSpec(from, spec, lcSet) {
    const dir = path.posix.dirname(from), cands = [];
    if (spec.startsWith('py:')) {
      const s = spec.slice(3), dots = /^\.*/.exec(s)[0].length, mod = s.slice(dots).replace(/\./g, '/');
      let base = dots ? dir : '';
      for (let k = 1; k < dots; k++) base = path.posix.dirname(base);
      const p = base && base !== '.' ? (mod ? base + '/' + mod : base) : mod;
      if (p) { cands.push(p + '.py', p + '/__init__.py'); if (!dots && dir !== '.') cands.push(dir + '/' + mod + '.py'); }
    } else {
      let s = spec.split(/[?#]/)[0];
      if (/^[a-z]+:\/\//i.test(s) || s.startsWith('//') || s.startsWith('data:')) return null;
      let p;
      if (s.startsWith('.')) p = path.posix.normalize(dir + '/' + s);
      else if (s.startsWith('/')) p = s.slice(1);
      else if (s.startsWith('@/') || s.startsWith('~/')) p = 'src/' + s.slice(2);
      else if (/\.(html?|css)$/i.test(from) && !s.startsWith('@')) p = path.posix.normalize(dir + '/' + s);
      else return null; // a package, not a file in this repo
      RESOLVE_EXT.forEach((e) => cands.push(p + e));
    }
    for (const c of cands) { const k = lc(c.replace(/^\.\//, '')); if (lcSet.has(k)) return lcSet.get(k); }
    return null;
  }
  async function scanLocal(repo) {
    let sc = scans.get(repo.id);
    if (!sc) { sc = { root: repo.root, files: new Map(), scanId: '', at: 0, busy: null, error: '', branch: '', git: false, words: new Map() }; scans.set(repo.id, sc); }
    if (sc.busy) return sc.busy;
    sc.busy = (async () => {
      try {
        const list = await listLocal(repo.root), keep = new Map();
        let changed = list.length !== sc.files.size;
        for (const rel0 of list) {
          const rel = slash(rel0), abs = path.join(repo.root, rel);
          let st; try { st = fs.statSync(abs); } catch (e) { continue; }
          if (!st.isFile()) continue;
          const old = sc.files.get(rel);
          if (old && old.size === st.size && old.mtime === st.mtimeMs) { keep.set(rel, old); continue; }
          changed = true;
          const ent = { size: st.size, mtime: st.mtimeMs, lines: 0, bin: false, specs: [], test: TEST_RE.test(rel), words: null };
          if (BIN_EXT.test(rel) || st.size > MAX_READ) ent.bin = true;
          else {
            let buf; try { buf = fs.readFileSync(abs); } catch (e) { buf = null; }
            if (!buf || buf.subarray(0, 8000).includes(0)) ent.bin = true;
            else {
              const text = buf.toString('utf8');
              let n = 0; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
              ent.lines = text.length && text.charCodeAt(text.length - 1) !== 10 ? n + 1 : n;
              if (CODE_EXT.test(rel)) ent.specs = importsOf(rel, text);
              if (ent.test) ent.words = Array.from(new Set((text.slice(0, 400000).match(/[A-Za-z_][\w-]{2,}/g) || []).map(lc))).slice(0, 20000);
            }
          }
          keep.set(rel, ent);
        }
        sc.files = keep;
        if (changed || !sc.graph) buildGraph(sc);
        if (!d.NO_GIT) {
          const b = await d.git(repo.root, ['rev-parse', '--abbrev-ref', 'HEAD']);
          sc.git = !b.err; sc.branch = b.err ? '' : b.stdout.trim();
        }
        if (changed || !sc.scanId) sc.scanId = Date.now().toString(36) + '-' + sc.files.size;
        sc.at = Date.now(); sc.error = '';
      } catch (e) { sc.error = 'Could not read the folder: ' + e.message; sc.at = Date.now(); }
      sc.busy = null;
      return sc;
    })();
    return sc.busy;
  }
  function buildGraph(sc) {
    const lcSet = new Map(); sc.files.forEach((v, k) => lcSet.set(lc(k), k));
    const out = new Map(), inn = new Map(), words = new Map();
    sc.files.forEach((ent, rel) => {
      const to = new Set();
      ent.specs.forEach((s) => { const t = resolveSpec(rel, s, lcSet); if (t && t !== rel) to.add(t); });
      out.set(rel, Array.from(to));
      to.forEach((t) => { if (!inn.has(t)) inn.set(t, []); inn.get(t).push(rel); });
      if (ent.words) ent.words.forEach((w) => { if (!words.has(w)) words.set(w, []); words.get(w).push(rel); });
    });
    sc.graph = { out, inn, lcSet }; sc.words = words;
  }
  // Tests that cover a file: a test that imports it (directly or one step through a helper), or names it.
  function testsFor(sc, rel) {
    const set = new Set(), inn = sc.graph ? sc.graph.inn : new Map();
    (inn.get(rel) || []).forEach((a) => { if (sc.files.get(a) && sc.files.get(a).test) set.add(a); else (inn.get(a) || []).forEach((b) => { if (sc.files.get(b) && sc.files.get(b).test) set.add(b); }); });
    const stem = lc(path.posix.basename(rel).replace(/\.[^.]+$/, ''));
    if (stem.length >= 4 && !/^(index|main|init|__init__|utils?|config|readme)$/.test(stem)) (sc.words.get(stem) || []).forEach((t) => { if (t !== rel) set.add(t); });
    if (sc.files.get(rel) && sc.files.get(rel).test) set.delete(rel);
    return Array.from(set);
  }
  function blast(sc, rel) {
    const inn = sc.graph ? sc.graph.inn : new Map(), seen = new Set([rel]), q = [rel];
    while (q.length && seen.size < 3000) { const x = q.shift(); (inn.get(x) || []).forEach((y) => { if (!seen.has(y)) { seen.add(y); q.push(y); } }); }
    seen.delete(rel);
    return { direct: (inn.get(rel) || []).slice().sort(), total: seen.size };
  }
  async function gitChanges(root) {
    const res = new Map();
    if (d.NO_GIT) return res;
    const [st, ns, nsC] = await Promise.all([
      d.git(root, ['-c', 'core.quotepath=off', 'status', '--porcelain=v1', '-z', '--untracked-files=all']),
      d.git(root, ['-c', 'core.quotepath=off', 'diff', '--numstat']),
      d.git(root, ['-c', 'core.quotepath=off', 'diff', '--numstat', '--cached'])]);
    if (st.err) return res;
    const parts = st.stdout.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i]; if (e.length < 4) continue;
      const code = e.slice(0, 2), p = slash(e.slice(3));
      if (code[0] === 'R' || code[0] === 'C') i++;
      res.set(p, { code: code.trim() || 'M', add: 0, del: 0, untracked: code === '??' });
    }
    [ns, nsC].forEach((r) => r.stdout.split(/\r?\n/).forEach((l) => {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l); if (!m) return;
      let p = slash(m[3]); const arrow = / => /.exec(p); if (arrow) p = p.replace(/\{[^}]* => ([^}]*)\}/, '$1').replace(/^.* => /, '');
      const x = res.get(p) || { code: 'M', add: 0, del: 0 };
      x.add += +m[1] || 0; x.del += +m[2] || 0; res.set(p, x);
    }));
    return res;
  }

  // ---------- 7-day edit history, from the day logs ----------
  function hotspots() {
    const now = Date.now();
    if (now - hotCache.at < 60000) return hotCache.byKey;
    const days = Math.max(1, Math.min(31, Number(d.cfg.retentionDays) || 7)), want = new Set();
    for (let k = 0; k < 7 && k < days; k++) { const t = new Date(now - k * 86400000); want.add(t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0')); }
    const byKey = new Map(), cache = {};
    want.forEach((day) => {
      const f = path.join(d.LOG_DIR, day + '.jsonl');
      let st; try { st = fs.statSync(f); } catch (e) { return; }
      const old = hotCache.days[day];
      let rows = old && old.mtime === st.mtimeMs && old.size === st.size ? old.rows : null;
      if (!rows) {
        rows = [];
        let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch (e) { return; }
        text.split('\n').forEach((line) => {
          if (line.indexOf('PostToolUse"') < 0) return;
          let o; try { o = JSON.parse(line); } catch (e) { return; }
          if (o.hook_event_name !== 'PostToolUse' || !d.EDIT_TOOLS.has(o.tool_name) || !o.tool_input) return;
          const fp = o.tool_input.file_path || o.tool_input.notebook_path; if (!fp) return;
          rows.push([d.normPath(fp, o.cwd), (o.session_id || '') + '|' + (o.agent_id || 'main')]);
        });
      }
      cache[day] = { mtime: st.mtimeMs, size: st.size, rows };
      rows.forEach(([key, who]) => {
        let h = byKey.get(key); if (!h) { h = { edits: 0, byDay: {}, who: new Set() }; byKey.set(key, h); }
        h.edits++; h.byDay[day] = (h.byDay[day] || 0) + 1; h.who.add(who);
      });
    });
    hotCache = { at: now, days: cache, byKey };
    return byKey;
  }
  const last7 = () => { const out = [], now = Date.now(); for (let k = 6; k >= 0; k--) { const t = new Date(now - k * 86400000); out.push(t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0')); } return out; };

  // ---------- live agent activity in a repository ----------
  function liveIn(repo, now) {
    const prefix = lc(slash(repo.root)).replace(/\/+$/, '') + '/', winTrail = 10 * 60000, winHot = 5 * 60000;
    const colMs = (Number(d.cfg.collisionMinutes) || 5) * 60000;
    const files = new Map(), agents = [], checks = {};
    const relOf = (key) => (key.startsWith(prefix) ? key.slice(prefix.length) : null);
    d.sessions().forEach((s) => {
      if (d.projectOf(s.cwd).id !== repo.id) return;
      ['test', 'build', 'lint'].forEach((k) => { const c = s.checks && s.checks[k]; if (c && (!checks[k] || c.ts > checks[k].ts)) checks[k] = { ok: c.ok, ts: c.ts }; });
      if (s.ended && now - s.lastTs > winTrail) return;
      const so = d.statusOf(s), sname = d.dispName(s);
      const list = [['main', s.main, d.mainModel(s), so.status]].concat(Object.keys(s.subs).map((k) => { const y = s.subs[k]; return [y.id, y, d.subModel(s, y), y.status === 'work' ? (so.status === 'ask' ? 'work' : 'work') : 'done']; }));
      list.forEach(([aid, ag, model, state]) => {
        const cwd = ag.cwd || s.cwd, name = aid === 'main' ? 'main' : (ag.type || 'subagent'), key = s.id + '|' + aid;
        const trail = [];
        (ag.trail || []).forEach((t) => {
          if (!FILE_TOOLS.has(t.tool) || !t.tgt || now - t.ts > winTrail) return;
          const rel = relOf(d.normPath(t.tgt, cwd)); if (rel == null) return;
          const kind = d.EDIT_TOOLS.has(t.tool) ? 'edit' : t.tool === 'Read' ? 'read' : 'search';
          if (!trail.length || trail[trail.length - 1].rel !== rel) trail.push({ rel, ts: t.ts, kind }); else trail[trail.length - 1].ts = t.ts;
        });
        let touched = 0;
        ag.files.forEach((f) => {
          const rel = relOf(d.normPath(f.path, cwd)); if (rel == null || now - f.last > 3600000) return;
          touched++;
          let x = files.get(rel); if (!x) { x = { rel, editTs: 0, readTs: 0, agents: [] }; files.set(rel, x); }
          if (f.edit) x.editTs = Math.max(x.editTs, f.last); else x.readTs = Math.max(x.readTs, f.last);
          x.agents.push({ key, name, model: model.short || '', edit: f.edit, read: f.read, search: f.search, last: f.last });
        });
        const active = state === 'work' || state === 'wait' || state === 'ask';
        if (!trail.length && !(active && touched)) return;
        const at = trail.length ? trail[trail.length - 1].rel : '';
        agents.push({ key, sid: s.id, agent: aid, session: sname, name, model: model.short || '', state: s.ended ? 'ended' : state, at, trail: trail.slice(-12) });
      });
    });
    const out = [];
    files.forEach((x) => {
      const editors = new Set(x.agents.filter((a) => a.edit && now - a.last < colMs).map((a) => a.key));
      out.push({ rel: x.rel, editing: now - x.editTs < winHot, read: !(now - x.editTs < winHot) && now - x.readTs < winHot, editTs: x.editTs, readTs: x.readTs,
        collision: editors.size >= 2, agents: x.agents.sort((a, b) => b.last - a.last).slice(0, 8) });
    });
    return { files: out, agents, checks };
  }

  // ---------- public: structure, live layers, one file ----------
  async function structure(id, force) {
    const repo = findRepo(id);
    if (!repo) return { code: 404, body: { error: 'Unknown repository.' } };
    if (repo.source === 'github') return ghStructure(repo, force);
    let sc = scans.get(repo.id);
    if (!sc || force || Date.now() - sc.at > rescanMs()) sc = await scanLocal(repo);
    const files = [];
    sc.files.forEach((e, rel) => files.push([rel, e.bin ? Math.max(1, Math.round(e.size / 400)) : e.lines, e.bin ? 1 : 0, e.test ? 1 : 0, !e.bin && !e.test && CODE_EXT.test(rel) ? testsFor(sc, rel).length : -1]));
    return { code: 200, body: { id: repo.id, name: repo.name, source: 'local', root: repo.root, branch: sc.branch, git: sc.git, scanId: sc.scanId, scannedAt: sc.at, error: sc.error,
      truncated: files.length >= maxFiles(), files } };
  }
  async function live(id) {
    const repo = findRepo(id), now = Date.now();
    if (!repo) return { code: 404, body: { error: 'Unknown repository.' } };
    if (repo.source === 'github') {
      const g = ghMaps.get(repo.id) || {};
      return { code: 200, body: { id: repo.id, scanId: g.scanId || '', now, files: [], agents: [], changes: [], hot: g.hot || [], days: last7(), checks: {}, source: 'github', note: 'GitHub repository: live agent layers appear when agents work in a local copy.' } };
    }
    let sc = scans.get(repo.id);
    if (!sc) sc = await scanLocal(repo); else if (now - sc.at > rescanMs() && !sc.busy) scanLocal(repo);
    const L = liveIn(repo, now), ch = await gitChanges(repo.root), H = hotspots(), prefix = lc(slash(repo.root)).replace(/\/+$/, '') + '/';
    const lcSet = sc.graph ? sc.graph.lcSet : new Map(), days = last7(), hot = [];
    H.forEach((h, key) => {
      if (!key.startsWith(prefix)) return;
      const lrel = key.slice(prefix.length), rel = lcSet.get(lrel) || lrel;
      hot.push({ rel, edits: h.edits, agents: h.who.size, days: days.map((x) => h.byDay[x] || 0), tests: sc.files.has(rel) ? testsFor(sc, rel).length : 0, test: TEST_RE.test(rel) });
    });
    hot.sort((a, b) => b.edits - a.edits);
    const changes = []; ch.forEach((v, rel) => changes.push({ rel, code: v.code, add: v.untracked && sc.files.get(rel) ? sc.files.get(rel).lines : v.add, del: v.del, untracked: !!v.untracked }));
    return { code: 200, body: { id: repo.id, scanId: sc.scanId, now, files: L.files, agents: L.agents, checks: L.checks, changes: changes.slice(0, 2000), hot: hot.slice(0, 400), days, branch: sc.branch } };
  }
  async function file(id, rel) {
    const repo = findRepo(id);
    if (!repo) return { code: 404, body: { error: 'Unknown repository.' } };
    rel = slash(rel).replace(/^\/+/, '');
    if (!rel || rel.split('/').some((p) => p === '..')) return { code: 400, body: { error: 'Bad path.' } };
    if (repo.source === 'github') {
      const g = ghMaps.get(repo.id) || {}, f = (g.files || []).filter((x) => x[0] === rel)[0];
      const h = (g.hot || []).filter((x) => x.rel === rel)[0];
      return { code: 200, body: { rel, exists: !!f, lines: f ? f[1] : 0, approx: true, importers: [], blastTotal: 0, imports: [], tests: [], lastCommit: h ? h.lastTs : 0, change: null, source: 'github' } };
    }
    let sc = scans.get(repo.id); if (!sc) sc = await scanLocal(repo);
    const ent = sc.files.get(rel), isDir = !ent && Array.from(sc.files.keys()).some((k) => k.startsWith(rel + '/'));
    if (isDir) {
      let lines = 0, n = 0; sc.files.forEach((e, k) => { if (k.startsWith(rel + '/')) { n++; lines += e.lines; } });
      return { code: 200, body: { rel, dir: true, files: n, lines } };
    }
    const b = blast(sc, rel), tests = ent ? testsFor(sc, rel) : [];
    let lastCommit = 0;
    if (!d.NO_GIT && ent) { const r = await d.git(repo.root, ['log', '-1', '--format=%ct', '--', rel]); if (!r.err && r.stdout.trim()) lastCommit = +r.stdout.trim() * 1000; }
    return { code: 200, body: { rel, exists: !!ent, lines: ent ? ent.lines : 0, bin: !!(ent && ent.bin), test: !!(ent && ent.test), importers: b.direct.slice(0, 40), importerCount: b.direct.length, blastTotal: b.total,
      imports: ((sc.graph && sc.graph.out.get(rel)) || []).slice(0, 40), tests: tests.slice(0, 20), testCount: tests.length, lastCommit } };
  }

  // ---------- GitHub (read-only through gh) ----------
  async function gh(args, timeout) {
    const r = await d.run('gh', args, process.cwd(), timeout || 20000);
    if (r.err) { const msg = r.err.code === 'ENOENT' ? 'The GitHub CLI (gh) is not installed.' : /auth|login/i.test(r.stderr) ? 'gh is not signed in: run gh auth login.' : /Not Found|404/.test(r.stderr) ? 'Repository not found, or gh cannot see it.' : 'gh failed: ' + (r.stderr || r.err.message).trim().slice(0, 160); throw new Error(msg); }
    try { return JSON.parse(r.stdout); } catch (e) { throw new Error('gh gave an answer that could not be read.'); }
  }
  async function ghAdd(full) {
    full = String(full || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(full)) return { code: 400, body: { error: 'Give the repository as owner/name.' } };
    try { const j = await gh(['api', 'repos/' + full]); full = j.full_name || full; } catch (e) { return { code: 400, body: { error: e.message } }; }
    const list = ghList().filter((x) => lc(x.full) !== lc(full)); list.push({ full, added: Date.now() }); ghSave(list.slice(-20));
    return { code: 200, body: { ok: true, id: ghId(full), name: full } };
  }
  function ghRemove(id) { ghSave(ghList().filter((x) => ghId(x.full) !== id)); ghMaps.delete(id); return { code: 200, body: { ok: true } }; }
  async function ghStructure(repo, force) {
    let g = ghMaps.get(repo.id);
    if (g && !force && Date.now() - g.at < 600000 && g.files) return ghBody(repo, g);
    if (!g) { g = { at: 0 }; ghMaps.set(repo.id, g); }
    try {
      const info = await gh(['api', 'repos/' + repo.name]), br = info.default_branch || 'main';
      const tree = await gh(['api', 'repos/' + repo.name + '/git/trees/' + encodeURIComponent(br) + '?recursive=1'], 40000);
      g.files = (tree.tree || []).filter((x) => x.type === 'blob').slice(0, maxFiles()).map((x) => [x.path, Math.max(1, Math.round((x.size || 0) / 40)), BIN_EXT.test(x.path) ? 1 : 0, TEST_RE.test(x.path) ? 1 : 0]);
      g.branch = br; g.truncated = !!tree.truncated;
      const since = new Date(Date.now() - 7 * 86400000).toISOString(), commits = await gh(['api', 'repos/' + repo.name + '/commits?since=' + since + '&per_page=30']);
      const days = last7(), hot = new Map();
      for (const c of (Array.isArray(commits) ? commits : []).slice(0, 25)) {
        let full; try { full = await gh(['api', 'repos/' + repo.name + '/commits/' + c.sha]); } catch (e) { continue; }
        const t = Date.parse((full.commit && full.commit.author && full.commit.author.date) || '') || 0, dd = new Date(t), dk = dd.getFullYear() + '-' + String(dd.getMonth() + 1).padStart(2, '0') + '-' + String(dd.getDate()).padStart(2, '0');
        (full.files || []).forEach((f) => { let h = hot.get(f.filename); if (!h) { h = { rel: f.filename, edits: 0, agents: 0, byDay: {}, lastTs: 0, tests: 0, test: TEST_RE.test(f.filename) }; hot.set(f.filename, h); } h.edits++; h.byDay[dk] = (h.byDay[dk] || 0) + 1; h.lastTs = Math.max(h.lastTs, t); });
      }
      g.hot = Array.from(hot.values()).sort((a, b) => b.edits - a.edits).map((h) => Object.assign(h, { days: days.map((x) => h.byDay[x] || 0) }));
      g.scanId = 'gh-' + Date.now().toString(36); g.error = '';
    } catch (e) { g.error = e.message; g.files = g.files || []; }
    g.at = Date.now();
    return ghBody(repo, g);
  }
  function ghBody(repo, g) {
    return { code: 200, body: { id: repo.id, name: repo.name, source: 'github', root: 'github.com/' + repo.name, branch: g.branch || '', git: true, scanId: g.scanId || '', scannedAt: g.at, error: g.error || '', truncated: !!g.truncated, approx: true, files: g.files || [] } };
  }

  return { repos: () => repos().map((r) => ({ id: r.id, name: r.name, source: r.source, live: r.live, last: r.last, root: r.source === 'local' ? r.root : 'github.com/' + r.name })),
    structure, live, file, ghAdd, ghRemove, _resolve: resolveSpec, _imports: importsOf, TEST_RE };
};
