/* Agent Ops v3 view models: permission panels, away card, history, replay, projects, ambient, screens.
   Pure functions of (context, data). State lives in c.v3 (see web/v3.js). Every field is listed in web/contract.json. */
(function (root) {
  'use strict';
  var VM = root.VM, F = VM.fmt, tok = F.tok, cost = F.cost, dur = F.dur;

  function durm(ms) { var m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60) + 'm' : m + 'm'; }
  function p2(n) { return n < 10 ? '0' + n : String(n); }
  function stamp(ts) { var d = new Date(ts); return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function opt(v, l, sel) { return { value: v, label: l, selected: !!sel }; }
  function srcLabel(s) { return s === 'codex' ? 'CX' : 'CC'; }
  VM.srcLabel = srcLabel; VM.durm = durm;
  var SRC_ITEMS = [['', 'ALL SOURCES'], ['claude', 'CLAUDE CODE'], ['codex', 'CODEX']];

  // ---------- permissions (feature 1) ----------
  var PSTATE = { pending: 'WAITING FOR YOUR ANSWER', allowed: 'ALLOWED', denied: 'DENIED', terminal: 'HANDED TO THE TERMINAL', answered: 'ANSWERED IN THE TERMINAL' };
  var PTONE = { pending: 'ask', allowed: 'done', denied: 'fail', terminal: 'idle', answered: 'ended' };
  function permsOn(c) { return c.cfg.permissionApproval !== false && Array.isArray(c.S.permissions) ? c.S.permissions : []; }
  VM.pendingPerms = function (c) { return permsOn(c).filter(function (p) { return p.state === 'pending'; }); };
  VM.permission = function (c, p, firstId, qn, qi) {
    var v3 = c.v3 || {}, pending = p.state === 'pending', left = Math.max(0, (p.expiresAt || 0) - c.now), total = Math.max(1000, (p.expiresAt || 0) - (p.ts || 0));
    var s = (c.S.sessions || []).filter(function (x) { return x.id === p.sid; })[0], lines = [], more = '', d = p.diff;
    function add(sign, kind, text) { String(text || '').split('\n').forEach(function (l) { lines.push({ sign: sign, kind: kind, text: l.length > 240 ? l.slice(0, 240) + '...' : l }); }); }
    if (d) { if (d.old) add('-', 'del', d.old); if (d.new) add('+', 'add', d.new); if (lines.length > 28) { more = (lines.length - 28) + ' more lines not shown'; lines.length = 28; } }
    var fl = v3.flash && v3.flash.id === p.id && c.now < v3.flash.until;
    return { id: p.id, sid: p.sid, agent: p.agent || 'main', who: p.who === 'main' || !p.who ? 'MAIN' : p.who, session: s ? s.name : '', src: p.src || 'claude', srcLabel: srcLabel(p.src), tool: p.tool || '', target: p.target || '',
      cwd: p.cwd || (s && s.cwd) || '', hasCwd: !!(p.cwd || (s && s.cwd)), hasDiff: lines.length > 0, diffKind: d ? d.kind : '', diffFile: d ? d.file : '', diffLines: lines, diffMore: more, hasMore: !!more,
      pending: pending, state: p.state, tone: PTONE[p.state] || 'idle', stateLabel: PSTATE[p.state] || String(p.state || '').toUpperCase(), answered: p.state === 'answered',
      leftLabel: dur(left), pct: pending ? Math.max(0, Math.min(100, Math.round(left / total * 100))) : 0, note: (v3.permNotes && v3.permNotes[p.id]) || '', error: (v3.permErr && v3.permErr[p.id]) || '', hasError: !!(v3.permErr && v3.permErr[p.id]),
      isFirst: pending && p.id === firstId, queueLabel: qn > 1 ? 'REQUEST ' + qi + ' OF ' + qn : '', hasQueue: qn > 1 && pending, flash: !!fl };
  };
  // Every permission row for one agent (agent null = whole session).
  VM.permsFor = function (c, sid, agent) {
    var all = permsOn(c), pend = all.filter(function (p) { return p.state === 'pending'; }), first = pend[0] && pend[0].id;
    return all.filter(function (p) { return p.sid === sid && (agent == null || (p.agent || 'main') === agent); })
      .map(function (p) { return VM.permission(c, p, first, pend.length, pend.indexOf(p) + 1); });
  };

  // ---------- header switch ----------
  VM.screens = function (c) {
    var v3 = c.v3 || {}, scr = v3.screen || 'live', cfg = c.cfg, n = VM.pendingPerms(c).length;
    var items = [['live', 'LIVE', true], ['constellation', 'CONSTELLATION', cfg.constellation !== false], ['codemap', 'CODE MAP', cfg.codeMap !== false], ['history', 'HISTORY', cfg.history !== false], ['projects', 'PROJECTS', cfg.projects !== false]].filter(function (x) { return x[2]; })
      .map(function (x) { return { key: x[0], label: x[1], href: '#' + x[0], active: scr === x[0] }; });
    return { items: items, hasDigest: cfg.awayCard !== false, hasAmbient: cfg.ambient !== false, hasPerms: n > 0, permCount: n, permLabel: n + (n === 1 ? ' PROMPT' : ' PROMPTS') };
  };

  // ---------- away card (feature 2) ----------
  var CHECK = { pass: 'done', fail: 'fail' };
  function awayRow(c, o) {
    var live = c.S.sessions.filter(function (x) { return x.id === o.sid && x.status !== 'ended'; })[0];
    var can = o.permId && VM.pendingPerms(c).some(function (p) { return p.id === o.permId; });
    return { sid: o.sid || '', name: o.name || '', project: (o.project && o.project.name) || (typeof o.project === 'string' ? o.project : ''), srcLabel: o.src ? srcLabel(o.src) : '', hasSrc: !!o.src, text: o.text || '', meta: o.meta || '', isLive: !!live,
      href: !live && o.sid && o.replayable !== false ? '#history/' + encodeURIComponent(o.sid) : '', hasLink: !!o.sid, permId: o.permId || '', canDecide: !!can, kind: o.kind || '', checks: o.checks || [] };
  }
  VM.awayCard = function (c) {
    var a = (c.v3 || {}).away;
    if (!a) return null;
    if (a.quietUntil && c.now < a.quietUntil) return { open: true, loading: false, error: '', quiet: true, headline: '', range: '', needs: [], hasNeeds: false, finished: [], hasFinished: false, problems: [], hasProblems: false, commits: [], hasGit: false, spend: '', hasSpend: false, limitMoves: '', hasLimits: false, quietText: 'All quiet while you were away' };
    if (!a.open) return null;
    var d = a.data || {}, now = c.now, since = d.since || a.since, until = d.until || a.until || now;
    var needs = (d.needsYou || []).map(function (x) { return awayRow(c, { sid: x.sid, name: x.name, project: x.project, src: x.src, text: x.what || 'Needs you', meta: 'waiting ' + dur(now - x.since), permId: x.permId, kind: 'ask' }); });
    var fin = (d.finished || []).map(function (x) {
      var ck = []; ['test', 'build', 'lint'].forEach(function (k) { var v = x.checks && x.checks[k]; if (v) ck.push({ text: k.toUpperCase() + ' ' + (v === 'pass' ? 'PASS' : 'FAIL'), kind: CHECK[v] || 'dim', href: '', hasHref: false }); });
      return awayRow(c, { sid: x.sid, name: x.name, project: x.project, src: x.src, text: x.turns + (x.turns === 1 ? ' turn' : ' turns') + ' · ' + dur(x.ms || 0) + ' · ' + cost(x.cost) + ' · ' + tok(x.tokens) + ' tok' + (x.ended ? ' · session ended' : ''), replayable: x.replayable, checks: ck, kind: 'done' });
    });
    var prob = (d.problems || []).map(function (x) { return awayRow(c, { sid: x.sid, name: x.name, text: x.text, meta: String(x.kind || '').toUpperCase() + ' · ' + F.hm(x.ts), kind: x.kind === 'failed' || x.kind === 'limit' ? 'fail' : 'ask' }); });
    var git = [];
    ((d.git && d.git.commits) || []).forEach(function (x) { git.push(awayRow(c, { name: x.project, text: x.count + (x.count === 1 ? ' commit' : ' commits'), meta: (x.subjects || []).join(' · '), kind: 'work' })); });
    ((d.git && d.git.prs) || []).forEach(function (x) { git.push(awayRow(c, { name: x.project, text: 'PR #' + x.number + ' ' + x.title, meta: String(x.state || '').toUpperCase(), kind: 'wait' })); });
    var sp = d.spend || {}, moves = [];
    if (sp.five) moves.push('5H ' + Math.round(sp.five.from) + '% to ' + Math.round(sp.five.to) + '%');
    if (sp.seven) moves.push('7D ' + Math.round(sp.seven.from) + '% to ' + Math.round(sp.seven.to) + '%');
    var span = until - since;
    return { open: true, loading: !!a.loading, error: a.error || '', quiet: false, quietText: '',
      headline: 'AWAY ' + (span >= 3600000 ? Math.floor(span / 3600000) + ' h ' + Math.round(span % 3600000 / 60000) + ' m' : Math.max(1, Math.round(span / 60000)) + ' m'),
      range: (span > 86400000 ? stamp(since) : F.hm(since)) + ' to ' + (span > 86400000 ? stamp(until) : F.hm(until)),
      needs: needs, hasNeeds: needs.length > 0, finished: fin, hasFinished: fin.length > 0, problems: prob, hasProblems: prob.length > 0, commits: git, hasGit: git.length > 0,
      spend: cost(sp.cost || 0) + ' · ' + tok(sp.tokens || 0) + ' tokens', hasSpend: !!d.spend, limitMoves: moves.join(' · '), hasLimits: moves.length > 0 };
  };

  // ---------- history and replay (feature 3) ----------
  var HSTATE = { finished: ['FINISHED', 'done'], failed: ['FAILED', 'fail'], ended: ['ENDED', 'ended'], active: ['ACTIVE', 'work'] };
  VM.historyRow = function (c, r) {
    var st = HSTATE[r.state] || [String(r.state || '').toUpperCase(), 'idle'], live = (c.S.sessions || []).some(function (x) { return x.id === r.id && x.status !== 'ended'; });
    return { sid: r.id, name: r.name || r.id, nameUpper: String(r.name || r.id).toUpperCase(), project: (r.project && r.project.name) || '', src: r.src || 'claude', srcLabel: srcLabel(r.src), cwd: r.cwd || '',
      startLabel: stamp(r.first), endLabel: r.last ? stamp(r.last) : '', duration: dur(Math.max(0, (r.last || r.first) - r.first)), turns: r.turns || 0, agents: r.agents || 0, cost: cost(r.cost), state: st[1], stateLabel: st[0],
      alerts: r.alerts || 0, hasAlerts: (r.alerts || 0) > 0, fails: r.fails || 0, hasFails: (r.fails || 0) > 0, pinned: !!r.pinned, href: '#history/' + encodeURIComponent(r.id), live: live };
  };
  VM.history = function (c) {
    var h = c.v3.hist, d = h.data || {}, rows = d.sessions || [];
    return { count: rows.length, countLabel: rows.length + (rows.length === 1 ? ' session' : ' sessions'), has: rows.length > 0, loading: h.loading && !h.data, error: h.error || '', q: h.q || '',
      projects: [opt('', 'ALL PROJECTS', !h.project)].concat((d.projects || []).map(function (p) { return opt(p.id, p.name, h.project === p.id); })),
      days: [opt('', 'ANY DAY', !h.day)].concat((d.days || []).map(function (x) { return opt(x, x, h.day === x); })),
      srcItems: SRC_ITEMS.map(function (x) { return opt(x[0], x[1], h.src === x[0]); }),
      flagItems: [['', 'ANY OUTCOME'], ['failures', 'HAD FAILURES'], ['alerts', 'HAD ALERTS']].map(function (x) { return opt(x[0], x[1], h.flag === x[0]); }),
      rows: rows.map(function (r) { return VM.historyRow(c, r); }) };
  };
  var SPEEDS = [1, 10, 60, 600];
  VM.replay = function (c) {
    var rp = c.v3.rp, m = rp.meta, S = c.S;
    if (!m) return { sid: rp.sid, name: rp.sid, nameUpper: String(rp.sid).toUpperCase(), project: '', src: '', srcLabel: '', cwd: '', loading: !rp.error, error: rp.error || '', pinned: false, canPin: false, hasBlackBox: false, live: false, liveHref: '',
      first: 0, last: 0, markers: [], playing: false, speed: 1, speedItems: [], totalLabel: '', hasMarkers: false, backHref: '#history' };
    var span = Math.max(1, m.last - m.first), live = (S.sessions || []).some(function (x) { return x.id === m.id && x.status !== 'ended'; });
    return { sid: m.id, name: m.name || m.id, nameUpper: String(m.name || m.id).toUpperCase(), project: (m.project && m.project.name) || '', src: m.src || 'claude', srcLabel: srcLabel(m.src), cwd: m.cwd || '',
      loading: false, error: rp.error || '', pinned: !!m.pinned, canPin: c.cfg.pinnedSessions !== false, hasBlackBox: !!(m.blackBox && m.blackBox > m.first + 1000), live: live, liveHref: live ? '#live' : '',
      first: m.first, last: m.last, markers: (m.markers || []).map(function (k) { return { pct: +(Math.max(0, Math.min(100, (k.ts - m.first) / span * 100))).toFixed(2), kind: k.kind, label: k.label || k.kind, ts: k.ts, clock: F.clock(k.ts) }; }), hasMarkers: (m.markers || []).length > 0,
      playing: !!rp.playing, speed: rp.speed, speedItems: SPEEDS.map(function (s) { return { value: String(s), label: s + 'x', selected: s === rp.speed }; }), totalLabel: dur(span), backHref: '#history' };
  };

  // ---------- projects (feature 6) ----------
  var RANGES = [['today', 'TODAY'], ['7', '7 DAYS'], ['30', '30 DAYS'], ['all', 'ALL']];
  function pct(x) { return Math.round((x || 0) * 100) + '%'; }
  function spark(list, key) {
    var v = (list || []).map(function (d) { return d[key] || 0; });
    if (v.length < 2) return '';
    var mx = Math.max.apply(null, v.concat([1e-9]));
    return v.map(function (n, i) { return (i / (v.length - 1) * 100).toFixed(1) + ',' + (22 - n / mx * 20).toFixed(1); }).join(' ');
  }
  function projRow(c, r, src) {
    var b = src && r.bySrc && r.bySrc[src], dash = '--';
    return { id: r.id || '', name: r.name || '', href: r.id ? '#projects/' + encodeURIComponent(r.id) : '', activeLabel: src ? dash : durm(r.activeMs), agentLabel: src ? dash : durm(r.agentMs), yourLabel: src ? dash : durm(r.yourMs),
      sessions: src ? (b ? b.sessions : 0) : r.sessions, turns: src ? dash : r.turns, cost: cost(src ? (b && b.cost) : r.cost), tokens: tok(src ? (b && b.tokens) : r.tokens), tools: src ? dash : r.tools,
      failRate: src ? dash : pct(r.failRate), subShare: src ? dash : pct(r.subShare), commits: src ? dash : (r.commits || 0), sparkPoints: spark(r.spark, 'cost'), hasSpark: (r.spark || []).length > 1,
      sparkTip: 'Daily cost, ' + (r.spark || []).length + ' days' };
  }
  VM.projects = function (c) {
    var p = c.v3.proj, d = p.data || {}, rows = (d.rows || []).filter(function (r) { return !p.src || (r.bySrc && r.bySrc[p.src]); });
    return { rangeItems: RANGES.map(function (x) { return opt(x[0], x[1], p.range === x[0]); }), srcItems: SRC_ITEMS.map(function (x) { return opt(x[0], x[1], p.src === x[0]); }),
      rows: rows.map(function (r) { return projRow(c, r, p.src); }), has: rows.length > 0, loading: p.loading && !p.data, error: p.error || '', csvHref: '/api/projects.csv?range=' + encodeURIComponent(p.range),
      total: d.total ? [projRow(c, Object.assign({ id: '', name: 'ALL PROJECTS', spark: [] }, d.total), p.src)] : [], hasTotal: !!d.total && rows.length > 0, rangeLabel: (RANGES.filter(function (x) { return x[0] === p.range; })[0] || [0, ''])[1] };
  };
  VM.projectPage = function (c) {
    var p = c.v3.proj, d = p.page, base = { id: c.v3.sub, rangeItems: RANGES.map(function (x) { return opt(x[0], x[1], p.range === x[0]); }), backHref: '#projects', csvHref: '/api/projects.csv?range=' + encodeURIComponent(p.range) };
    if (!d) return Object.assign(base, { name: c.v3.sub, loading: !p.pageError, error: p.pageError || '', bars: [], hasBars: false, types: [], hasTypes: false, srcRows: [], hasSrc: false, files: [], hasFiles: false, sessions: [], hasSessions: false, totalLabel: '' });
    var mx = Math.max.apply(null, (d.days || []).map(function (x) { return x.cost || 0; }).concat([1e-9])), tmx = Math.max.apply(null, (d.byType || []).map(function (x) { return x.cost || 0; }).concat([1e-9]));
    var tot = (d.days || []).reduce(function (a, x) { a.c += x.cost || 0; a.m += x.activeMs || 0; return a; }, { c: 0, m: 0 });
    return Object.assign(base, { name: d.name || c.v3.sub, loading: false, error: '',
      bars: (d.days || []).map(function (x) { return { day: String(x.day).slice(5), pct: Math.max(2, Math.round((x.cost || 0) / mx * 100)), tip: x.day + '\n' + cost(x.cost) + ' · active ' + durm(x.activeMs) + ' · agents ' + durm(x.agentMs) }; }), hasBars: (d.days || []).length > 0,
      types: (d.byType || []).map(function (x) { return { type: x.type, runs: x.runs, cost: cost(x.cost), tokens: tok(x.tokens), time: dur(x.ms || 0), barPct: Math.max(2, Math.round((x.cost || 0) / tmx * 100)) }; }), hasTypes: (d.byType || []).length > 0,
      srcRows: Object.keys(d.bySrc || {}).map(function (k) { var b = d.bySrc[k]; return { label: k === 'codex' ? 'CODEX' : 'CLAUDE CODE', value: cost(b.cost) + ' · ' + tok(b.tokens) + ' tok · ' + b.sessions + (b.sessions === 1 ? ' session' : ' sessions') }; }), hasSrc: Object.keys(d.bySrc || {}).length > 0,
      files: (d.files || []).map(function (f) { return { name: f.name, count: f.count, hl: false, agents: '' }; }), hasFiles: (d.files || []).length > 0,
      sessions: (d.sessions || []).map(function (s) { var st = HSTATE[s.state] || [String(s.state || '').toUpperCase(), 'idle']; return { sid: s.id, name: s.name || s.id, srcLabel: srcLabel(s.src), startLabel: stamp(s.first), cost: cost(s.cost), turns: s.turns || 0, state: st[1], stateLabel: st[0], href: s.replayable === false ? '' : '#history/' + encodeURIComponent(s.id), hasHref: s.replayable !== false }; }), hasSessions: (d.sessions || []).length > 0,
      totalLabel: cost(tot.c) + ' · active ' + durm(tot.m) });
  };

  // ---------- ambient (feature 4) ----------
  VM.isNight = function (now, range) {
    if (!range || range.length < 2) return false;
    function mins(s) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(s)); return m ? +m[1] * 60 + +m[2] : null; }
    var a = mins(range[0]), b = mins(range[1]), d = new Date(now), t = d.getHours() * 60 + d.getMinutes();
    if (a == null || b == null || a === b) return false;
    return a < b ? t >= a && t < b : t >= a || t < b;
  };
  var ASTATE = { ask: 'NEEDS YOU', wait: 'WAITING ON AGENTS', work: 'WORKING', idle: 'IDLE', ended: 'ENDED' };
  VM.ambientTile = function (c, s, compact) {
    var v3 = c.v3, amb = v3.amb, now = c.now, mk = amb.marks[s.id], subsWork = (s.subs || []).filter(function (a) { return a.status === 'work'; }).length;
    var since = s.status === 'wait' ? s.waitSince : s.status === 'work' ? (s.turnTs || s.lastTs) : s.lastTs;
    var tool = s.status === 'idle' ? '' : s.status === 'ask' ? (s.attention || s.tool || '') : (s.tool || (s.status === 'wait' ? 'Waiting for ' + s.waitingOn + (s.waitingOn === 1 ? ' agent' : ' agents') : 'Thinking'));
    return { sid: s.id, name: s.name, nameUpper: s.name.toUpperCase(), project: (s.project && s.project.name) || '', src: s.src || 'claude', srcLabel: s.src ? srcLabel(s.src) : '', hasSrc: !!s.src, state: s.status === 'ended' ? 'ended' : s.status, label: ASTATE[s.status] || '',
      tool: tool, hasTool: !!tool, subs: subsWork, subsLabel: subsWork + (subsWork === 1 ? ' AGENT RUNNING' : ' AGENTS RUNNING'), hasSubs: subsWork > 0, since: durm(now - since), compact: !!compact,
      marker: mk || '', markerLabel: mk === 'fail' ? 'FAILED' : mk === 'done' ? 'FINISHED' : '', hasMarker: !!mk, pulse: !!(mk && amb.pulse[s.id] && now - amb.pulse[s.id] < 4000) };
  };
  VM.ambient = function (c) {
    var S = c.S, now = c.now, amb = c.v3.amb, order = { ask: 0, wait: 1, work: 2, idle: 3 }, tiles = [], strip = [];
    S.sessions.filter(function (s) { return s.status !== 'ended'; }).sort(function (a, b) { return order[a.status] - order[b.status] || b.lastTs - a.lastTs; }).forEach(function (s) {
      if (s.status === 'idle' && now - s.lastTs > 3 * 60000) strip.push(VM.ambientTile(c, s, true)); else tiles.push(VM.ambientTile(c, s, false));
    });
    var pend = VM.pendingPerms(c), take = pend[0] ? VM.permission(c, pend[0], pend[0].id, pend.length, 1) : null;
    var rings = VM.limitCards(c).map(function (x) { return { title: x.title, titleWords: String(x.title || '').split(/\s+/).filter(Boolean), has: x.has, pct: x.pct, pctText: x.pctText, state: x.state, resets: x.resets || (x.has ? '' : 'no reading'), sub: x.note }; });
    var level = pend.length || S.sessions.some(function (s) { return s.status === 'ask'; }) ? 3 : Object.keys(amb.marks).length ? 2 : 1, d = new Date(now);
    return { clock: p2(d.getHours()) + ':' + p2(d.getMinutes()), date: d.toDateString().toUpperCase(), spend: cost((S.totals && S.totals.cost) || 0), spendLabel: 'SPENT TODAY', level: level, levelLabel: ['', 'ALL CALM', 'SOMETHING CHANGED', 'NEEDS YOU'][level],
      tiles: tiles, hasTiles: tiles.length > 0, strip: strip, hasStrip: strip.length > 0, rings: rings, hasRings: rings.length > 0, takeover: take ? [take] : [], hasTakeover: !!take, queueLabel: pend.length > 1 ? pend.length + ' REQUESTS WAITING' : '', hasQueue: pend.length > 1,
      soundLabel: c.settings.ambientSound ? 'SOUND ON' : 'SOUND OFF', night: !!amb.night };
  };
  // ---------- widgets (trusted markup built from escaped values) ----------
  var esc = root.Tpl.esc;
  function at(attrs) { var s = ''; for (var k in attrs) if (attrs[k] !== '' && attrs[k] != null && attrs[k] !== false) s += ' ' + k + '="' + esc(attrs[k]) + '"'; return s; }
  var baseWidgets = VM.widgets;
  VM.widgets = function (c) {
    var w = baseWidgets(c);
    w.scrubber = function (v) {
      var sp = v.speedItems.map(function (x) { return '<button type="button" class="segb" aria-pressed="' + x.selected + '"' + at({ 'data-act': 'rp-speed', 'data-v': x.value }) + '>' + esc(x.label) + '</button>'; }).join('');
      var jm = [['turn', 'NEXT TURN'], ['fail', 'NEXT FAILURE'], ['prompt', 'NEXT PROMPT']].map(function (x) { return '<button type="button" class="segb" data-act="rp-jump" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('');
      var mk = (v.markers || []).map(function (m) { return '<i class="mk" data-kind="' + esc(m.kind) + '" style="left:' + (+m.pct || 0) + '%"' + at({ 'data-tip': m.kind.toUpperCase() + ' · ' + m.clock + '\n' + m.label }) + '></i>'; }).join('');
      return '<div class="scrub" data-playing="' + (v.playing ? 1 : 0) + '"><div class="scrub-row"><button type="button" class="btn scrub-play" data-act="rp-play">' + (v.playing ? '&#10074;&#10074; PAUSE' : '&#9654; PLAY') + '</button>' +
        '<span class="seg" role="group" aria-label="Speed">' + sp + '</span><span class="seg" role="group" aria-label="Jump">' + jm + '</span>' +
        '<button type="button" class="chipb mono" data-act="rp-start" data-v="start">START</button>' + (v.hasBlackBox ? '<button type="button" class="chipb mono" data-act="rp-start" data-v="black">BLACK BOX</button>' : '') + '</div>' +
        '<div class="scrub-track"><input type="range" class="scrub-in" data-act="rp-seek" aria-label="Replay position" step="1" min="' + (+v.first || 0) + '" max="' + (+v.last || 0) + '" value="' + (+v.first || 0) + '"><div class="scrub-marks" aria-hidden="true">' + mk + '</div></div>' +
        '<div class="scrub-lab mono"><span data-rp="at"></span><span data-rp="off"></span><span class="dim">LENGTH ' + esc(v.totalLabel) + '</span></div></div>';
    };
    w.replaycard = function () { return '<div class="rp-card" data-rp="card"></div>'; };
    w.spark = function (v) {
      return v.hasSpark ? '<svg class="spark" viewBox="0 0 100 24" preserveAspectRatio="none" role="img"' + at({ 'aria-label': v.sparkTip, 'data-tip': v.sparkTip }) + '><polyline points="' + esc(v.sparkPoints) + '" vector-effect="non-scaling-stroke"/></svg>' : '<span class="dim mono">--</span>';
    };
    w.bars = function (v) {
      return '<div class="pbars" role="img" aria-label="Daily cost">' + (v.bars || []).map(function (b) { return '<div class="pbar"' + at({ 'data-tip': b.tip }) + '><i style="height:' + (+b.pct || 0) + '%"></i><span class="mono">' + esc(b.day) + '</span></div>'; }).join('') + '</div>';
    };
    w.ring = function (v) {
      var C = 2 * Math.PI * 52, off = v.has ? C * (1 - Math.max(0, Math.min(100, +v.pct || 0)) / 100) : C;
      return '<div class="ring" data-state="' + esc(v.state) + '"><svg viewBox="0 0 120 120" role="img" aria-label="' + esc(v.title + ' ' + v.pctText + ' percent') + '"><circle class="ring-bg" cx="60" cy="60" r="52"/><circle class="ring-fg" cx="60" cy="60" r="52" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 60 60)"/></svg><div class="ring-c"><b>' + esc(v.pctText) + (v.has ? '<small>%</small>' : '') + '</b></div></div>';
    };
    return w;
  };
})(typeof self !== 'undefined' ? self : this);
