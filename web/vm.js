/* Agent Ops view models and built-in widgets. Logic lives here; markup lives in theme templates.
   Every VM field is listed in web/contract.json and THEME-CONTRACT.md. */
(function (root) {
  'use strict';
  var esc = root.Tpl.esc;
  var VM = {};

  // ---------- formatters ----------
  function tok(n) { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
  function cost(c) { return '$' + (c || 0).toFixed(2); }
  function dur(ms) { var s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60) + 'm' : m ? m + 'm ' + (s % 60) + 's' : s + 's'; }
  function clock(ts) { return new Date(ts).toTimeString().slice(0, 8); }
  function hm(ts) { return new Date(ts).toTimeString().slice(0, 5); }
  function secs(ms) { return ms < 950 ? (ms / 1000).toFixed(1) + 's' : dur(ms); }
  VM.fmt = { tok: tok, cost: cost, dur: dur, clock: clock, hm: hm, secs: secs };

  // The one place glyphs are chosen. A theme's "glyphs" map can replace them by tool name or letter.
  var GLYPHS = [['R', /^Read$/], ['E', /^(Edit|MultiEdit|NotebookEdit)$/], ['W', /^Write$/], ['B', /^Bash$/], ['S', /^(Grep|Glob)$/],
    ['F', /^(WebFetch|WebSearch)$/], ['A', /^(Agent|Task)$/], ['T', /^TodoWrite$/], ['M', /^mcp__/]];
  function letter(tool) { for (var i = 0; i < GLYPHS.length; i++) if (GLYPHS[i][1].test(tool || '')) return GLYPHS[i][0]; return '?'; }
  function glyph(tool, map) { var l = letter(tool); return (map && (map[tool] || map[l])) || l; }
  VM.glyph = glyph; VM.letter = letter;

  var STATE_TEXT = { work: 'WORKING', wait: 'WAITING', ask: 'NEEDS YOU', done: 'DONE', idle: 'IDLE', ended: 'ENDED', fail: 'FAILED' };
  var RULE_TAG = { looping: 'LOOPING', repeating: 'REPEATING', churn: 'CHURN', quiet: 'QUIET', stuck: 'STUCK?', longwait: 'LONG WAIT', unanswered: 'NEEDS YOU' };
  function fam(m) { var x = /opus|sonnet|haiku/.exec(String(m || '').toLowerCase()); return x ? x[0] : m ? 'other' : ''; }

  // ---------- agents ----------
  function trailVM(c, a, sid) {
    var list = (a && a.trail) || [], now = c.now;
    return list.map(function (t) {
      var isNew = !c.quiet && !c.seen[t.id];
      c.seen[t.id] = 1;
      return { id: t.id, glyph: glyph(t.tool, c.glyphs), state: t.state, isNew: isNew,
        tip: t.text + '\n' + (t.state === 'running' ? 'running' : t.state === 'unknown' ? 'no result seen' : (t.state === 'failed' ? 'FAILED · ' : '') + secs(t.dur || 0)) + ' · ' + dur(now - t.ts) + ' ago' };
    });
  }
  function agentBase(c, s, a, isMain) {
    var now = c.now, files = a.files || { read: 0, edited: 0 };
    var m = a.model || '', source = a.modelSource || '';
    var modelLabel = m ? m.toUpperCase() + (isMain && a.effort ? ' · ' + a.effort.toUpperCase() : '') + (source === 'expected' ? ' · EXPECTED' : source === 'inherited' ? ' · INHERITED' : '') : '';
    var al = (c.alertsBy[s.id + '|' + (isMain ? 'main' : a.id)] || []);
    var key = s.id + '|' + (isMain ? 'main' : a.id);
    var perms = VM.permsFor ? VM.permsFor(c, s.id, isMain ? 'main' : a.id) : [];
    return { key: key, sid: s.id, agent: isMain ? 'main' : a.id, kind: isMain ? 'main' : 'subagent',
      tokens: tok(isMain ? s.mainTokens : a.tokens), cost: cost(isMain ? s.mainCost : a.cost),
      model: m, modelFull: a.modelFull || '', modelSource: source, modelFamily: fam(m), modelLabel: modelLabel, hasModel: !!m && c.cfg.modelBadges !== false,
      modelExpected: source === 'expected' || source === 'inherited', effort: isMain ? (a.effort || '') : '',
      trail: trailVM(c, a, s.id), hasTrail: c.cfg.toolTrail !== false && (a.trail || []).length > 0,
      filesRead: files.read, filesEdited: files.edited, filesLabel: files.read + ' read · ' + files.edited + ' edited',
      hasFiles: c.cfg.filesPerAgent !== false && (files.read + files.edited) > 0,
      alerts: al.map(function (x) { return { label: x.label, rule: x.rule }; }), hasAlert: al.length > 0, alertLabel: al.length ? al[0].label : '',
      hl: c.view.hlKeys && c.view.hlKeys[key] ? true : false,
      perms: perms, hasPerms: perms.length > 0 };
  }
  VM.subAgent = function (c, s, a) {
    var now = c.now, working = a.status === 'work';
    var quiet = working && now - a.lastTs > c.cfg.quietSeconds * 1000;
    var justDone = !working && now - a.endTs < 3000;
    var state = a.failed ? 'fail' : working ? 'work' : 'done';
    // A quiet agent shows a fixed time and no motion, so an idle dashboard looks idle.
    var timing = quiet ? 'quiet since ' + clock(a.lastTs) : working ? 'running ' + dur(now - a.startTs) : 'took ' + dur(a.endTs - a.startTs);
    var v = agentBase(c, s, a, false);
    return Object.assign(v, { id: a.id, name: a.type, desc: a.desc || '', hasDesc: !!a.desc, state: state, label: a.failed ? 'FAILED' : working ? (a.bg ? 'WORKING (BACKGROUND)' : 'WORKING') : 'DONE',
      line: working ? (a.tool || 'Thinking') : 'Result returned to main · click to read', timing: timing, working: working, quiet: quiet, bg: !!a.bg, justDone: justDone,
      flowDir: working && !quiet ? 'out' : justDone ? 'back' : '', turn: a.turn, startClock: clock(a.startTs), tookLabel: working ? '' : dur(a.endTs - a.startTs), hasLine: true });
  };
  VM.mainAgent = function (c, s) {
    var now = c.now, st = s.status, line = s.tool || '', label;
    if (st === 'wait') { label = 'WAITING ON ' + s.waitingOn + (s.waitingOn === 1 ? ' AGENT' : ' AGENTS'); line = 'for ' + dur(now - s.waitSince); }
    else if (st === 'ask') { label = 'NEEDS YOU'; line = s.attention || 'Permission needed'; }
    else if (st === 'work') label = 'WORKING';
    else if (st === 'idle') { label = 'IDLE'; line = 'Waiting for your next prompt'; }
    else { label = 'ENDED'; line = ''; }
    var main = Object.assign({}, s.main || {}, { effort: (s.main && s.main.effort) || s.effort || '', model: (s.main && s.main.model) || s.model || '' });
    var v = agentBase(c, s, main, true);
    return Object.assign(v, { id: 'main', name: 'MAIN', desc: '', hasDesc: false, state: st, label: label, line: line, hasLine: !!line, timing: 'last event ' + dur(now - s.lastTs) + ' ago',
      waitingOn: s.waitingOn, working: st === 'work', quiet: false, bg: false, justDone: false, flowDir: '', turn: s.turn });
  };

  // ---------- git tags and session strip ----------
  function tagsFor(g, now) {
    var t = [], bits = [];
    function add(text, kind, href) { t.push({ text: text, kind: kind, href: href && /^https:\/\//.test(href) ? href : '', hasHref: !!(href && /^https:\/\//.test(href)) }); }
    add('BRANCH ' + g.branch + (g.detached ? ' (detached)' : ''), 'work');
    if (g.conflicted) add('CONFLICTS ' + g.conflicted, 'fail');
    if (g.dirty) {
      if (g.staged) bits.push(g.staged + ' staged'); if (g.modified) bits.push(g.modified + ' modified'); if (g.untracked) bits.push(g.untracked + ' untracked');
      add('DIRTY ' + bits.join(', '), 'hi');
      if (g.dirtySince && now - g.dirtySince > 600000) add('UNCOMMITTED ' + dur(now - g.dirtySince), now - g.dirtySince > 7200000 ? 'fail' : 'ask');
    } else add('CLEAN', 'done');
    if (g.hasAb) { if (g.ahead) add('UNPUSHED ' + g.ahead, 'hi'); if (g.behind) add('BEHIND ' + g.behind, 'hi'); if (!g.ahead && !g.behind) add('IN SYNC', 'dim'); }
    else if (!g.detached) add('NO UPSTREAM', 'dim');
    if (g.stash) add('STASH ' + g.stash, 'dim');
    if (g.lastCommitTs) add('LAST COMMIT ' + dur(now - g.lastCommitTs) + ' ago', 'dim');
    var p = g.pr;
    if (p) {
      add('PR #' + p.number + ' ' + p.state + (p.draft ? ' DRAFT' : ''), p.state === 'MERGED' ? 'wait' : p.state === 'CLOSED' ? 'fail' : 'work', p.url);
      var ck = p.checks, n = ck.pass + ck.fail + ck.pending;
      if (n) add(ck.fail ? 'CHECKS FAILING ' + ck.fail + '/' + n : ck.pending ? 'CHECKS RUNNING ' + ck.pending + '/' + n : 'CHECKS PASSING ' + ck.pass, ck.fail ? 'fail' : ck.pending ? 'ask' : 'done');
      if (p.review === 'APPROVED') add('APPROVED', 'done'); else if (p.review === 'CHANGES_REQUESTED') add('CHANGES REQUESTED', 'fail'); else if (p.review === 'REVIEW_REQUIRED') add('REVIEW REQUIRED', 'ask');
    }
    return t;
  }
  VM.gitTags = tagsFor;
  function sessionTags(c, s) {
    var now = c.now, t = s.git ? tagsFor(s.git, now) : [];
    function add(text, kind) { t.push({ text: text, kind: kind, href: '', hasHref: false }); }
    ['test', 'build', 'lint'].forEach(function (k) { var ck = s.checks && s.checks[k]; if (ck) add(k.toUpperCase() + ' ' + (ck.ok ? 'PASS' : 'FAIL') + ' ' + dur(now - ck.ts) + ' ago', ck.ok ? 'done' : 'fail'); });
    if (s.ctx != null) add('CONTEXT ' + Math.round(s.ctx) + '%', s.ctx >= 90 ? 'fail' : s.ctx >= 70 ? 'ask' : 'dim');
    if (s.added != null || s.removed != null) add('+' + (s.added || 0) + ' / -' + (s.removed || 0) + ' LINES', 'dim');
    if ((c.S.collisions || []).some(function (x) { return x.sids.indexOf(s.id) >= 0; })) add('FILE COLLISION', 'ask');
    if (s.replayable && s.status === 'ended') t.push({ text: 'OPEN REPLAY ›', kind: 'work', href: '#history/' + encodeURIComponent(s.id), hasHref: true });
    return t;
  }

  // ---------- lineage ----------
  VM.lineage = function (c, s, older) {
    if (!older.length) return { has: false, label: '', turns: [], moreLabel: '', hasMore: false };
    var g = {};
    older.forEach(function (a) { (g[a.turn] = g[a.turn] || []).push(a); });
    var turns = Object.keys(g).map(Number).sort(function (a, b) { return b - a; });
    var out = turns.slice(0, 5).map(function (t) {
      var list = g[t], tk = 0, cs = 0;
      list.forEach(function (a) { tk += a.tokens || 0; cs += a.cost || 0; });
      return { turn: t, turnLabel: t ? 'TURN ' + t : 'EARLIER', tokens: tok(tk), cost: cost(cs), total: tok(tk) + ' · ' + cost(cs),
        chips: list.map(function (a) {
          var trail = (a.trail || []).slice(-8), gl = trail.map(function (x) { return glyph(x.tool, c.glyphs); }).join(' ');
          return { sid: s.id, agent: a.id, type: a.type, desc: a.desc || '', took: dur(a.endTs - a.startTs), bg: !!a.bg, model: a.model || '', modelFamily: fam(a.model), modelFull: a.modelFull || '', hasModel: !!a.model && c.cfg.modelBadges !== false,
            glyphs: gl, hasGlyphs: !!gl, tip: a.type + (a.desc ? ': ' + a.desc : '') + '\ntook ' + dur(a.endTs - a.startTs) + ', ' + tok(a.tokens) + ' tokens' + (gl ? '\n' + gl : '') };
        }) };
    });
    var rest = turns.slice(5), n = 0; rest.forEach(function (t) { n += g[t].length; });
    return { has: true, label: 'EARLIER THIS SESSION · ' + older.length + (older.length === 1 ? ' AGENT' : ' AGENTS') + ' ACROSS ' + turns.length + (turns.length === 1 ? ' TURN' : ' TURNS'),
      turns: out, hasMore: rest.length > 0, moreLabel: '+ ' + n + (n === 1 ? ' agent' : ' agents') + ' in ' + rest.length + (rest.length === 1 ? ' earlier turn' : ' earlier turns') };
  };

  // ---------- session ----------
  VM.session = function (c, s0) {
    var now = c.now;
    var live = s0.subs.filter(function (a) { return a.turn === s0.turn || a.status === 'work'; });
    var older = s0.subs.filter(function (a) { return live.indexOf(a) < 0; });
    var main = VM.mainAgent(c, s0), subs = live.map(function (a) { return VM.subAgent(c, s0, a); });
    var anyWork = live.some(function (a) { return a.status === 'work' && now - a.lastTs <= c.cfg.quietSeconds * 1000; });
    var returning = live.some(function (a) { return a.status === 'done' && now - a.endTs < 3000; });
    var mode = c.cfg.timeline === false ? 'tree' : (c.view.mode[s0.id] || c.settings.viewMode || c.cfg.timelineDefault || 'tree');
    var al = (c.S.alerts || []).filter(function (x) { return x.sid === s0.id; });
    return { id: s0.id, sid: s0.id, name: s0.name, nameUpper: s0.name.toUpperCase(), cwd: s0.cwd, state: s0.status, label: main.label, line: main.line,
      turn: s0.turn, hasTurn: !!s0.turn, elapsed: dur(now - s0.firstTs), tokens: tok(s0.tokens), cost: cost(s0.cost),
      tags: sessionTags(c, s0), hasTags: true, main: main, subs: subs, hasSubs: subs.length > 0, anyWork: anyWork, returning: returning,
      trunkState: anyWork ? 'work' : returning ? 'done' : 'idle', flowDir: anyWork ? 'out' : returning ? 'back' : '',
      older: VM.lineage(c, s0, older).turns, lineage: VM.lineage(c, s0, older), hasOlder: older.length > 0,
      alerts: al.map(function (x) { return { label: x.label, rule: x.rule, who: x.who }; }), hasAlerts: al.length > 0,
      viewMode: mode, viewTimeline: mode === 'timeline', viewTree: mode !== 'timeline', canTimeline: c.cfg.timeline !== false,
      muted: !!c.settings.muted[s0.id], canNotify: c.cfg.notifications !== false, collision: (c.S.collisions || []).some(function (x) { return x.sids.indexOf(s0.id) >= 0; }),
      src: s0.src || '', srcLabel: s0.src && VM.srcLabel ? VM.srcLabel(s0.src) : '', hasSrc: !!s0.src, project: (s0.project && s0.project.name) || '', hasProject: !!(s0.project && s0.project.name),
      replayHref: s0.replayable && s0.status === 'ended' ? '#history/' + encodeURIComponent(s0.id) : '', hasReplay: !!(s0.replayable && s0.status === 'ended') };
  };

  // ---------- page-level parts ----------
  VM.kpis = function (c, ss) {
    var S = c.S, t = S.totals, total = t.in + t.out + t.cr + t.cw, nWork = 0, nWait = 0, nAsk = 0, nDirty = 0;
    ss.forEach(function (s) { if (s.status === 'work') nWork++; if (s.status === 'wait') nWait++; if (s.status === 'ask') nAsk++; s.subs.forEach(function (a) { if (a.status === 'work') nWork++; }); });
    S.repos.forEach(function (r) { r.trees.forEach(function (g) { if (g.dirty) nDirty++; }); });
    var nRepo = S.repos.length;
    return [
      { label: 'AGENTS WORKING', value: String(nWork), sub: ss.length + (ss.length === 1 ? ' session' : ' sessions') + ' tracked', state: 'work' },
      { label: 'WAITING ON AGENTS', value: String(nWait), sub: 'main agents blocked on delegated work', state: 'wait' },
      { label: 'NEEDS YOU', value: String(nAsk), sub: 'permission prompts open', state: 'ask' },
      { label: 'UNCOMMITTED', value: String(nDirty), sub: 'branches with changes, ' + nRepo + (nRepo === 1 ? ' repo' : ' repos'), state: nDirty ? 'hi' : 'done' },
      { label: 'TOKENS TODAY', value: tok(total), sub: 'sessions active today', state: 'hi' },
      { label: 'EST. COST TODAY', value: cost(t.cost), sub: 'best guess from config.json prices', state: 'done' }];
  };
  VM.limitCards = function (c) {
    var now = c.now, L = c.S.limits;
    function card(title, l, weekly) {
      if (!l) return { title: title, empty: true, has: false, pct: 0, state: 'dim', resets: '', note: 'Waiting for the first reading from the status line.', noteState: 'dim', elapsedPct: 0, hasTick: false, pctText: '--' };
      var state = l.pct >= 90 ? 'fail' : l.pct >= 70 ? 'ask' : 'work', note, ns = 'dim';
      if (l.expired) note = 'Waiting for fresh data.';
      else if (weekly) {
        if (l.elapsedFrac == null) note = ''; else { var d = l.pct - l.elapsedFrac * 100;
          if (d > 10) { note = 'AHEAD OF EVEN PACE BY ' + Math.round(d) + ' POINTS'; ns = 'ask'; } else if (d < -10) { note = 'UNDER EVEN PACE BY ' + Math.round(-d) + ' POINTS'; ns = 'done'; } else { note = 'CLOSE TO EVEN PACE'; ns = 'work'; } }
      } else if (l.hitInMs != null && l.projectedAtReset != null && l.projectedAtReset >= 100) { note = 'AT THIS PACE: LIMIT IN ' + dur(l.hitInMs); ns = 'fail'; }
      else if (l.projectedAtReset != null) { note = 'ON PACE FOR ' + Math.round(l.projectedAtReset) + '% AT RESET'; ns = 'done'; }
      else note = 'PACE: NOT ENOUGH DATA YET';
      return { title: title, empty: false, has: true, pct: l.pct, pctText: String(Math.round(l.pct)), state: state, resets: l.resetsAt ? (l.expired ? 'window has reset, awaiting a new reading' : 'resets in ' + dur(l.resetsAt - now)) : '',
        note: note, noteState: ns, elapsedPct: l.elapsedFrac != null && !l.expired ? +(l.elapsedFrac * 100).toFixed(1) : 0, hasTick: l.elapsedFrac != null && !l.expired };
    }
    var cx = L.codex ? [card('CODEX 5-HOUR LIMIT', L.codex.five, false), card('CODEX WEEKLY LIMIT', L.codex.seven, true)] : [];
    if (!L.five && !L.seven) return cx;
    return [card('5-HOUR LIMIT', L.five, false), card('WEEKLY LIMIT', L.seven, true)].concat(cx);
  };
  VM.limitNote = function (c) {
    var L = c.S.limits, now = c.now;
    if (!L.five && !L.seven && !L.codex) return 'No reading yet. It arrives once the status line hook is installed and a session has made its first request. See the README.';
    var stale = L.asOf && now - L.asOf > 20 * 60000;
    return 'Limit figures as of ' + dur(now - L.asOf) + ' ago' + (stale ? ', STALE. They refresh while Claude Code is in use.' : '.');
  };
  VM.alerts = function (c) {
    var now = c.now;
    return (c.S.alerts || []).map(function (a) {
      var s = c.S.sessions.filter(function (x) { return x.id === a.sid; })[0];
      return { key: a.key, sid: a.sid, agent: a.agent, session: s ? s.name.toUpperCase() : '?', who: a.who, rule: a.rule, tag: RULE_TAG[a.rule] || a.rule.toUpperCase(), label: String(a.label).replace(/^(LOOPING|REPEATING|CHURN):\s*|^STUCK\?\s*/, ''), ago: now - a.ts < 5000 ? 'now' : dur(now - a.ts) + ' ago' };
    });
  };
  VM.header = function (c) {
    var S = c.S, now = c.now, L = S.limits, notes = [];
    if (S.gitMissing) notes.push({ text: 'GIT NOT FOUND', tip: '' });
    if (S.gh === 'missing') notes.push({ text: 'GH NOT INSTALLED', tip: 'Install the GitHub CLI (gh) to see pull request status' });
    else if (S.gh === 'auth') notes.push({ text: 'GH SIGN-IN NEEDED', tip: 'Run gh auth login' });
    function lim(l) { return l ? { text: String(Math.round(l.pct)) + '%', state: l.pct >= 90 ? 'fail' : l.pct >= 70 ? 'ask' : 'done', has: true } : { text: '--', state: 'dim', has: false }; }
    var five = lim(L.five), seven = lim(L.seven);
    return { title: 'AGENT OPS', subtitle: 'CLAUDE CODE // LOCAL TELEMETRY', linked: !!c.linked, linkLabel: c.linked ? 'LINK ONLINE' : 'LINK LOST, RETRYING', linkState: c.linked ? 'done' : 'fail',
      host: location.host, clock: clock(now), observer: 'OBSERVER COST 0 TOKENS', notes: notes, hasNotes: notes.length > 0,
      five: five.text, fiveState: five.state, hasFive: five.has, seven: seven.text, sevenState: seven.state, hasSeven: seven.has,
      notifyLabel: c.notifyLabel, themeName: c.themeName };
  };
  VM.feed = function (c) {
    return c.S.feed.map(function (e) { return { clock: clock(e.ts), who: e.sess + '/' + e.agent, kind: e.kind, text: e.text }; });
  };
  VM.stats = function (c) {
    var S = c.S, T = S.today, t = S.totals, total = t.in + t.out + t.cr + t.cw, max = Math.max.apply(null, S.activity.concat([1]));
    function row(l, v) { return { label: l, value: v }; }
    return { rows: [row('Tool calls', String(T.tools)), row('Failed calls', T.fails + (T.tools ? ' (' + Math.round(T.fails / T.tools * 100) + '%)' : '')),
      row('Permission prompts', T.asks + (T.asks ? ', avg reply ' + dur(T.askMs / T.asks) : '')), row('Main waiting on agents', dur(T.waitMs) + (T.longestWaitMs ? ', longest ' + dur(T.longestWaitMs) : '')),
      row('Time sessions were working', dur(T.workMs))],
      activityBars: S.activity.map(function (n, i) { return { h: Math.max(2, Math.round(n / max * 72)), o: +(0.35 + 0.65 * i / 59).toFixed(2) }; }),
      splits: [['INPUT', t.in, 'work'], ['OUTPUT', t.out, 'wait'], ['CACHE READ', t.cr, 'done'], ['CACHE WRITE', t.cw, 'ask']].map(function (x) { return { label: x[0], value: tok(x[1]), pct: total ? Math.max(1, Math.round(x[1] / total * 100)) : 0, state: x[2] }; }),
      history: S.history.map(function (d) { return { day: d.day, sessions: d.sessions, tools: d.tools, agents: d.agents, waiting: dur(d.waitMs) }; }), hasHistory: S.history.length > 0,
      showActivity: true, showToday: true, showHistory: true };
  };
  VM.files = function (c) {
    var rows = (c.S.today.topFiles || []).map(function (f) {
      var hl = c.view.hlFile === f.name;
      return { name: f.name, count: f.count, hl: hl, agents: hl && c.view.hlAgents ? c.view.hlAgents.join(', ') : '' };
    });
    return { rows: rows, has: rows.length > 0, hint: 'Hover a file to light up the agents that touched it' };
  };
  VM.repos = function (c) {
    var now = c.now;
    return { has: c.S.repos.length > 0, repos: c.S.repos.map(function (r) {
      return { name: r.name.toUpperCase(), count: r.trees.length + (r.trees.length === 1 ? ' branch' : ' branches') + ' in use',
        trees: r.trees.map(function (g) { return { tags: tagsFor(g, now), who: g.who.map(function (w) { return { name: w.name, state: w.status }; }) }; }),
        idle: r.idle.map(function (w) { return { branch: w.branch, folder: w.folder }; }), hasIdle: r.idle.length > 0 };
    }) };
  };
  VM.collisions = function (c) {
    return (c.S.collisions || []).map(function (x) { return { file: x.file, actors: x.actors.join(' and ') }; });
  };
  VM.agentTypes = function (c) {
    var at = c.agentTypes, range = at.range, d = range === 'week' ? at.week : { rows: (c.S.agentTypes && c.S.agentTypes.rows) || [], total: (c.S.agentTypes && c.S.agentTypes.total) || { cost: 0, tokens: 0 } };
    var rows = (d && d.rows) || [], max = Math.max.apply(null, rows.map(function (r) { return r.cost; }).concat([0.0001]));
    var worst = rows.filter(function (r) { return r.failRate > 0; }).sort(function (a, b) { return b.failRate - a.failRate; })[0];
    return { range: range, isToday: range === 'today', isWeek: range === 'week', has: rows.length > 0, loading: range === 'week' && !at.week, rows: rows.map(function (r) {
      return { type: r.type, model: r.model || '', modelFamily: fam(r.model), runs: r.runs, avg: r.type === 'main' ? 'n/a' : dur(r.avgMs), total: dur(r.totalMs), tokens: tok(r.tokens), cost: cost(r.cost), barPct: Math.max(2, Math.round(r.cost / max * 100)),
        failRate: Math.round(r.failRate * 100) + '%', share: Math.round(r.share * 100) + '%', detail: 'total ' + dur(r.totalMs) + ' · ' + tok(r.tokens) + ' tok · fail ' + Math.round(r.failRate * 100) + '% · ' + Math.round(r.share * 100) + '% of cost' }; }),
      note: worst ? 'Fail rate highest: ' + worst.type + ', ' + Math.round(worst.failRate * 100) + '% of tool calls' : '', hasNote: !!worst, totalCost: cost(d && d.total ? d.total.cost : 0),
      history: (c.S.history || []).map(function (h) { return { day: h.day, sessions: h.sessions, tools: h.tools, agents: h.agents, waiting: dur(h.waitMs) }; }), hasHistory: !!(c.S.history && c.S.history.length) };
  };

  // ---------- sidebar cards: one header line each, opened and closed by the person ----------
  VM.SIDE = ['types', 'today', 'files', 'activity'];
  VM.sidePanels = function (c, open) {
    var S = c.S, T = S.today || {}, at = (S.agentTypes && S.agentTypes.rows) || [], top = at.slice().sort(function (a, b) { return b.cost - a.cost; })[0];
    var f = (T.topFiles || [])[0], act = S.activity || [], sum = function (l) { return l.reduce(function (a, b) { return a + (b || 0); }, 0); };
    var recent = sum(act.slice(-5)), minute = sum(act);
    var base = function (key, title) { return { key: key, title: title, summary: '', hasSummary: false, badge: '', hasBadge: false, badgeState: 'work', dot: false, dotState: 'done', open: !!(open && open[key]) }; };
    var list = [];
    if (c.cfg.agentTypes !== false) {
      var p = base('types', 'AGENT TYPES');
      p.summary = at.length ? at.length + (at.length === 1 ? ' type' : ' types') + ' · ' + top.type + ' ' + cost(top.cost) : 'none yet';
      list.push(p);
    }
    var q = base('today', 'TODAY');
    q.summary = (T.tools || 0) + ' calls · ' + (T.fails || 0) + ' failed';
    if (T.fails) { q.badge = String(T.fails); q.hasBadge = true; q.badgeState = 'fail'; }
    list.push(q);
    var r = base('files', 'MOST EDITED FILES');
    if (f) { r.summary = String(f.name).split(/[\\/]/).pop() + ' · ' + f.count; r.badge = String(f.count); r.hasBadge = true; r.badgeState = 'work'; } else r.summary = 'none yet';
    list.push(r);
    var a = base('activity', 'ACTIVITY');
    a.summary = minute + ' events / min'; a.dot = recent > 0;
    list.push(a);
    list.forEach(function (x) { x.hasSummary = !!x.summary; });
    return list;
  };
  VM.SIDE_ICONS = {
    types: '<rect x="3" y="4" width="18" height="16"/><path d="M3 10h18M9 4v16"/>',
    today: '<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    files: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
    activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>'
  };
  VM.sideIcon = function (v) {
    return '<span class="side-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">' + (VM.SIDE_ICONS[v.key] || '') + '</svg>' +
      (v.hasBadge ? '<span class="side-badge mono" data-state="' + esc(v.badgeState) + '">' + esc(v.badge) + '</span>' : '') +
      (v.dot ? '<span class="side-dot" data-state="' + esc(v.dotState) + '"></span>' : '') + '</span>';
  };

  // ---------- drawer ----------
  function blocks(text) { // escaped text with code blocks and bullet lists only. No HTML from a transcript is ever rendered.
    var out = '', lines = String(text).split('\n'), i = 0, list = false, para = [];
    function flush() { if (para.length) { out += '<p>' + esc(para.join('\n')) + '</p>'; para = []; } }
    function endList() { if (list) { out += '</ul>'; list = false; } }
    while (i < lines.length) {
      var l = lines[i];
      if (/^\s*```/.test(l)) {
        flush(); endList(); var code = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        out += '<pre>' + esc(code.join('\n')) + '</pre>'; i++; continue;
      }
      var b = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(l);
      if (b) { flush(); if (!list) { out += '<ul>'; list = true; } out += '<li>' + esc(b[1]) + '</li>'; }
      else if (!l.trim()) { flush(); endList(); }
      else { endList(); para.push(l); }
      i++;
    }
    flush(); endList();
    return out;
  }
  VM.blocks = blocks;
  VM.drawer = function (c) {
    var d = c.drawer; if (!d) return null;
    var s = c.S.sessions.filter(function (x) { return x.id === d.sid; })[0];
    if (!s) return { open: false };
    var isMain = d.agent === 'main', a = isMain ? null : s.subs.filter(function (x) { return x.id === d.agent; })[0];
    if (!isMain && !a) return { open: false };
    var info = d.info || {}, det = (c.details[d.sid] && c.details[d.sid].data) || null;
    var da = det ? (isMain ? det.main : det.subs[d.agent]) : null, now = c.now;
    var ag = isMain ? VM.mainAgent(c, s) : VM.subAgent(c, s, a);
    var trail = ((da && da.trail) || (isMain ? s.main : a).trail || []);
    var files = (da && da.files) || [];
    var running = !isMain && a.status === 'work';
    var stats = isMain ? [['TURN', String(s.turn)], ['TOKENS', tok(s.mainTokens)], ['EST. COST', cost(s.mainCost)], ['MODEL', ag.modelLabel || '--']]
      : [['STARTED', clock(a.startTs)], [running ? 'RUNNING' : 'TOOK', dur((running ? now : a.endTs) - a.startTs)], ['TOKENS', tok(a.tokens)], ['EST. COST', cost(a.cost)]];
    return { open: true, sid: s.id, agent: d.agent, session: s.name.toUpperCase(), turnLabel: isMain ? 'TURN ' + s.turn : 'TURN ' + a.turn, name: isMain ? 'MAIN' : a.type, state: ag.state, label: ag.label, desc: isMain ? '' : a.desc, hasDesc: !isMain && !!a.desc,
      model: ag.model, modelFamily: ag.modelFamily, modelFull: ag.modelFull, modelLabel: ag.modelLabel, hasModel: ag.hasModel, modelExpected: ag.modelExpected,
      stats: stats.map(function (x) { return { label: x[0], value: x[1] }; }), isMain: isMain, running: running,
      hasBrief: !isMain, briefTitle: 'BRIEF FROM MAIN', resultTitle: isMain ? 'LATEST REPLY THIS TURN' : running ? 'LATEST MESSAGE (STILL RUNNING)' : 'RESULT RETURNED',
      loading: !d.info && !d.error, error: d.error || '', notes: (info.notes || []).slice(), hasNotes: !!(info.notes && info.notes.length),
      briefHtml: info.brief ? blocks(info.brief) : '', hasBriefText: !!info.brief, resultHtml: info.result ? blocks(info.result) : '', hasResultText: !!info.result, truncated: !!info.truncated,
      activityTitle: 'ACTIVITY · ' + trail.length + ' TOOL CALLS',
      trail: trail.map(function (t) { return { glyph: glyph(t.tool, c.glyphs), state: t.state, clock: clock(t.ts), text: t.text, dur: t.dur == null ? '' : secs(t.dur) }; }), hasTrail: trail.length > 0,
      files: files.map(function (f) { return { rel: f.rel, edited: f.edit > 0, label: (f.edit > 0 ? 'EDITED ' : 'READ ') + f.rel }; }), hasFiles: files.length > 0,
      footnote: "Brief and result are read from this agent's transcript on your PC when you open this panel. They are never written to the log." };
  };

  // ---------- widgets (trusted markup built from escaped values) ----------
  function at(attrs) { var s = ''; for (var k in attrs) if (attrs[k] !== '' && attrs[k] != null && attrs[k] !== false) s += ' ' + k + '="' + esc(attrs[k]) + '"'; return s; }
  VM.widgets = function (c) {
    return {
      trail: function (v) {
        if (!v.hasTrail) return '';
        return '<span class="trail" role="list" aria-label="Recent tool calls">' + v.trail.map(function (t) {
          return '<span class="tg" role="listitem"' + at({ 'data-state': t.state, 'data-new': t.isNew ? '1' : '', 'data-tip': t.tip }) + '>' + esc(t.glyph) + '</span>'; }).join('') + '</span>';
      },
      flow: function (v) { return v.flowDir ? '<i class="pk" data-dir="' + esc(v.flowDir) + '"></i>' : ''; },
      rings: function (v) {
        return '<button type="button" class="core" data-state="' + esc(v.state) + '"' + at({ 'data-act': 'drawer', 'data-sid': v.sid, 'data-agent': 'main', 'aria-label': 'Open main agent details' }) + '><i class="ring r1"></i><i class="ring r2"></i>' +
          '<span class="core-c"><span class="core-name">MAIN</span>' + (v.hasModel ? '<span class="core-model mono">' + esc(v.modelLabel) + '</span>' : '') + '<span class="core-tok mono">' + esc(v.tokens) + '</span></span></button>';
      },
      modelbadge: function (v) {
        return v.hasModel ? '<span class="mbadge mono" data-model="' + esc(v.modelFamily) + '" data-source="' + esc(v.modelSource) + '"' + at({ 'data-tip': v.modelFull }) + '>' + esc(v.modelLabel) + '</span>' : '';
      },
      files: function (v) {
        return v.hasFiles ? '<button type="button" class="filesbtn mono"' + at({ 'data-act': 'files', 'data-sid': v.sid, 'data-agent': v.agent }) + '>' + esc(v.filesLabel) + '</button>' : '';
      },
      alertbadge: function (v) { return v.hasAlert ? '<span class="abadge mono" data-kind="ask">' + esc(v.alertLabel) + '</span>' : ''; },
      tags: function (v) {
        if (!v.tags || !v.tags.length) return '';
        return '<div class="strip">' + v.tags.map(function (t) {
          return t.hasHref ? '<a class="tag mono" data-kind="' + esc(t.kind) + '" href="' + esc(t.href) + '"' + (t.href.charAt(0) === '#' ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' + esc(t.text) + '</a>' : '<span class="tag mono" data-kind="' + esc(t.kind) + '">' + esc(t.text) + '</span>'; }).join('') +
          (v.alerts || []).map(function (x) { return '<span class="tag mono" data-kind="ask" data-alert="1">' + esc(x.label) + '</span>'; }).join('') + '</div>';
      },
      viewswitch: function (v) {
        if (!v.canTimeline) return '';
        return '<span class="seg" role="group" aria-label="View"><button type="button" class="segb" aria-pressed="' + v.viewTree + '"' + at({ 'data-act': 'view', 'data-sid': v.sid, 'data-v': 'tree' }) + '>TREE</button>' +
          '<button type="button" class="segb" aria-pressed="' + v.viewTimeline + '"' + at({ 'data-act': 'view', 'data-sid': v.sid, 'data-v': 'timeline' }) + '>TIMELINE</button></span>';
      },
      bell: function (v) {
        return v.canNotify ? '<button type="button" class="bell" aria-pressed="' + v.muted + '"' + at({ 'data-act': 'mute', 'data-sid': v.sid, 'data-tip': v.muted ? 'Notifications muted for this session. Click to unmute.' : 'Mute notifications for this session', 'aria-label': 'Mute notifications for this session' }) + '>' + (v.muted ? '&#128277;' : '&#128276;') + '</button>' : '';
      },
      limitbar: function (v) {
        return '<div class="gbar" role="img" aria-label="' + esc(v.pctText) + ' percent used" data-state="' + esc(v.state) + '"><div class="fill" style="width:' + (+v.pct || 0) + '%"></div>' + (v.hasTick ? '<div class="tick" style="left:calc(' + (+v.elapsedPct || 0) + '% - 1px)"></div>' : '') + '</div>';
      },
      activity: function (v) {
        return '<div class="bars" role="img" aria-label="Events per second over the last 60 seconds">' + v.activityBars.map(function (b) { return '<div style="height:' + b.h + 'px;opacity:' + b.o + '"></div>'; }).join('') + '</div>' +
          v.splits.map(function (x) { return '<div class="split mono" data-state="' + esc(x.state) + '"><span class="k">' + esc(x.label) + '</span><div class="b"><div style="width:' + x.pct + '%"></div></div><span class="v">' + esc(x.value) + '</span></div>'; }).join('');
      },
      controls: function (v) {
        return (c.renderPart && VM.screens ? c.renderPart('screens', VM.screens(c)) : '') + '<button type="button" class="chipb mono" data-act="feed" aria-haspopup="dialog">&#9679; FEED</button>' +
          '<button type="button" class="chipb mono" data-act="notify" aria-haspopup="dialog">&#128276; ' + esc(v.notifyLabel) + '</button>' +
          '<button type="button" class="chipb mono" data-act="themes" aria-haspopup="dialog">' + c.swatchesHtml + ' THEME: ' + esc(String(v.themeName).toUpperCase()) + ' &#9662;</button>';
      },
      brief: function (v) { return v.loading ? '<p class="dim">Loading from transcript...</p>' : v.hasBriefText ? '<div class="txt">' + v.briefHtml + '</div>' : '<p class="dim">Brief not found in the transcript.</p>'; },
      result: function (v) {
        if (v.loading) return '<p class="dim">Loading from transcript...</p>';
        if (v.error) return '<p class="dim">' + esc(v.error) + '</p>';
        return v.hasResultText ? '<div class="txt">' + v.resultHtml + '</div>' + (v.truncated ? '<p class="dim">Text cut at 20,000 characters.</p>' : '') : '<p class="dim">' + (v.running ? 'Still running. No message yet.' : 'Result not found in the transcript.') + '</p>';
      },
      sideicon: function (v) { return VM.sideIcon(v); },
      sidebody: function (v) { return v.bodyHtml || ''; },
      timeline: function (v) { return root.TL ? root.TL.render(c, v) : ''; }
    };
  };

  root.VM = VM;
})(typeof self !== 'undefined' ? self : this);
