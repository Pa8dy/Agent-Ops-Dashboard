/* Sample snapshot and detail data in the shape server.js sends (see docs/build-contract.md). Used by the Theme Lab and the page tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Sample = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var M = 60000;
  function build(now) {
    var seq = 0;
    function tr(t0, list) { return list.map(function (x, i) { return { id: 'tu' + (seq++), ts: t0 + i * 7000, tool: x[0], text: x[1], state: x[2] || 'ok', dur: x[2] === 'running' ? null : x[3] || 900 }; }); }
    function files(list) { return list.map(function (f) { return { path: 'D:/Code/' + f[0], rel: f[0], read: f[1], edit: f[2], search: 0, last: now - f[3] * 1000 }; }); }
    function cnt(fs) { return { read: fs.filter(function (f) { return f.read; }).length, edited: fs.filter(function (f) { return f.edit; }).length, searched: 0 }; }
    var detail = {};
    function sub(sid, id, o) {
      var s = Object.assign({ id: id, type: 'Explore', desc: 'Map risk scoring code paths', bg: false, status: 'work', turn: 4, tool: 'Grep · "likelihood"', startTs: now - 100000, endTs: 0, lastTs: now - 2000, tokens: 94200, cost: 0.21,
        model: 'Haiku', modelFull: 'claude-haiku-4-5', modelSource: 'confirmed', callTs: now - 101000, returnTs: 0, trail: [], files: [] }, o);
      return s;
    }
    var sessions = [];
    // 1. waiting on two agents, with a looping alert, a done agent and a background agent
    var fRisk = [['src/heatmap.js', 3, 7, 40], ['tests/heatmap.test.js', 1, 4, 70], ['docs/legend.md', 0, 1, 95]];
    var s1 = { id: 'risk-1111', name: 'Stock Tracker', cwd: 'D:\\Code\\Stock Control', turn: 4, turnTs: now - 14 * M, status: 'wait', attention: null, tool: 'Agent', waitingOn: 2, waitSince: now - 192000, firstTs: now - 38 * M, lastTs: now - 2000,
      tokens: 812000, cost: 6.12, mainTokens: 421000, mainCost: 3.4, ctx: 58, model: 'Opus 4.7', effort: 'high', added: 220, removed: 41, rev: 12,
      git: { repo: 'risk', branch: 'feature/heatmap', detached: false, upstream: 'origin/feature/heatmap', ahead: 2, behind: 0, hasAb: true, staged: 1, modified: 2, untracked: 0, conflicted: 0, dirty: true, dirtySince: now - 25 * M, stash: 0, lastCommitTs: now - 50 * M, subject: 'Add heatmap', pr: { number: 41, title: 'Heatmap', state: 'OPEN', draft: false, review: 'REVIEW_REQUIRED', checks: { pass: 3, fail: 0, pending: 1 }, url: 'https://example.invalid/pr/41' } },
      checks: { test: { ok: false, ts: now - M, who: 'test-runner' }, build: { ok: true, ts: now - 12 * M, who: 'main' } },
      main: { trail: tr(now - 60000, [['Read', 'Read · scoring.md'], ['Grep', 'Grep · "band"'], ['Edit', 'Edit · heatmap.js'], ['Bash', 'Bash · npm run build'], ['Agent', 'Agent · Explore: Map risk', 'ok', 300], ['Agent', 'Agent · test-runner', 'running'], ['TodoWrite', 'TodoWrite'], ['mcp__x__y', 'mcp__x__y']]), files: { read: 5, edited: 3, searched: 1 },
        model: 'Opus', modelFull: 'claude-opus-4-7', modelSource: 'confirmed', effort: 'high' },
      modelChanges: [{ ts: now - 25 * M, from: 'Sonnet', to: 'Opus' }], subs: [] };
    var a1 = sub(s1.id, 'a1', { trail: tr(now - 50000, [['Read', 'Read · schema.ts'], ['Grep', 'Grep · "likelihood"'], ['Glob', 'Glob · **/*.ts'], ['Read', 'Read · heatmap.js'], ['Grep', 'Grep · "impact"'], ['Grep', 'Grep · "likelihood"', 'running']]), files: files([['src/schema.ts', 2, 0, 30], ['src/heatmap.js', 1, 0, 20]]) });
    var a2 = sub(s1.id, 'a2', { type: 'test-runner', desc: 'Run and fix unit tests', tool: 'Bash · npm test', startTs: now - 250000, callTs: now - 251000, tokens: 188000, cost: 1.04, model: 'Sonnet', modelFull: 'claude-sonnet-4-5',
      trail: tr(now - 200000, [['Bash', 'Bash · npm test', 'failed', 38000], ['Edit', 'Edit · heatmap.js'], ['Bash', 'Bash · npm test', 'failed', 41000], ['Edit', 'Edit · heatmap.js'], ['Bash', 'Bash · npm test', 'failed', 36000], ['Bash', 'Bash · npm test', 'running']]), files: files(fRisk) });
    var a3 = sub(s1.id, 'a3', { type: 'general-purpose', desc: 'Draft heatmap legend copy', status: 'done', tool: '', startTs: now - 200000, endTs: now - 2500, lastTs: now - 2500, returnTs: now - 2500, tokens: 61000, cost: 0.33, model: 'Sonnet', modelFull: 'claude-sonnet-4-5',
      trail: tr(now - 190000, [['Read', 'Read · heatmap.js'], ['Read', 'Read · scoring.md'], ['Write', 'Write · legend.md']]), files: files([['docs/legend.md', 0, 1, 30], ['src/heatmap.js', 1, 0, 150], ['docs/scoring.md', 1, 0, 140]]) });
    var a4 = sub(s1.id, 'a4', { type: 'code-reviewer', desc: 'Review heatmap component before commit', bg: true, tool: 'Starting', startTs: now - 20000, callTs: now - 21000, tokens: 0, cost: 0, model: 'Opus', modelFull: '', modelSource: 'expected', trail: [], files: [] });
    var old = [['Explore', 'Find risk table schema', 3, 'Haiku', 72], ['Explore', 'Locate chart helpers', 3, 'Haiku', 48], ['Plan', 'Heatmap approach', 3, 'Opus', 200], ['Explore', 'Survey repo layout', 1, 'Haiku', 63], ['general-purpose', 'Summarise open issues', 1, 'Sonnet', 161]]
      .map(function (o, i) { return sub(s1.id, 'o' + i, { type: o[0], desc: o[1], turn: o[2], status: 'done', tool: '', startTs: now - (30 - i * 2) * M, endTs: now - (30 - i * 2) * M + o[4] * 1000, lastTs: now - 20 * M, tokens: 50000 + i * 9000, cost: 0.2 + i * 0.1, model: o[3], modelFull: 'claude-' + o[3].toLowerCase(), callTs: now - (30 - i * 2) * M - 1000, returnTs: now - (30 - i * 2) * M + o[4] * 1000,
        trail: tr(now - 40 * M, [['Read', 'Read · a'], ['Grep', 'Grep · b'], ['Read', 'Read · c']]), files: files([['src/a.js', 1, 0, 4000]]) }); });
    s1.subs = [].concat(old, [a1, a2, a3, a4]);
    s1.subs.forEach(function (a) { a.files = cnt(a.files); });
    sessions.push(s1);
    detail[s1.id] = { id: s1.id, rev: s1.rev, now: now, turnStarts: [{ turn: 1, ts: now - 38 * M }, { turn: 2, ts: now - 31 * M }, { turn: 3, ts: now - 29 * M }, { turn: 4, ts: now - 14 * M }],
      segments: [{ state: 'work', start: now - 38 * M, end: now - 34 * M }, { state: 'wait', start: now - 34 * M, end: now - 30 * M }, { state: 'work', start: now - 30 * M, end: now - 31 * M + 60000 }, { state: 'idle', start: now - 29 * M - 60000, end: now - 29 * M },
        { state: 'work', start: now - 29 * M, end: now - 22 * M }, { state: 'wait', start: now - 22 * M, end: now - 17 * M }, { state: 'work', start: now - 17 * M, end: now - 8 * M }, { state: 'ask', start: now - 8 * M, end: now - 7 * M }, { state: 'work', start: now - 7 * M, end: now - 192000 }, { state: 'wait', start: now - 192000, end: 0 }],
      modelChanges: s1.modelChanges, main: { trail: s1.main.trail, files: files(fRisk), model: 'Opus' }, subs: {} };
    detail[s1.id].segments[2].end = now - 29 * M - 60000;
    s1.subs.forEach(function (a) { var full = JSON.parse(JSON.stringify(a)); full.files = a.id === 'a2' ? files(fRisk) : a.id === 'a1' ? a1.files : a.id === 'a3' ? a3.files : files([['src/a.js', 1, 0, 4000]]); detail[s1.id].subs[a.id] = full; });
    detail[s1.id].subs.a1.files = files([['src/schema.ts', 2, 0, 30], ['src/heatmap.js', 1, 0, 20]]);
    detail[s1.id].subs.a3.files = files([['docs/legend.md', 0, 1, 30], ['src/heatmap.js', 1, 0, 150], ['docs/scoring.md', 1, 0, 140]]);

    function simple(id, name, status, extra) {
      var s = Object.assign({ id: id, name: name, cwd: 'D:\\Code\\' + name, turn: 2, turnTs: now - 5 * M, status: status, attention: null, tool: 'Edit · orders.ts', waitingOn: 0, waitSince: 0, firstTs: now - 20 * M, lastTs: now - 3000, tokens: 120000, cost: 0.84, mainTokens: 120000, mainCost: 0.84,
        ctx: 31, model: 'Sonnet 4.5', effort: '', added: 12, removed: 3, git: null, checks: {}, subs: [], rev: 3, modelChanges: [],
        main: { trail: tr(now - 40000, [['Read', 'Read · orders.ts'], ['Edit', 'Edit · orders.ts', 'running']]), files: { read: 1, edited: 1, searched: 0 }, model: 'Sonnet', modelFull: 'claude-sonnet-4-5', modelSource: 'confirmed', effort: '' } }, extra || {});
      detail[id] = { id: id, rev: s.rev, now: now, turnStarts: [{ turn: 1, ts: s.firstTs }, { turn: 2, ts: s.turnTs }], segments: [{ state: 'work', start: s.firstTs, end: now - 8 * M }, { state: 'idle', start: now - 8 * M, end: now - 5 * M }, { state: status === 'ended' ? 'ended' : status === 'idle' ? 'idle' : 'work', start: now - 5 * M, end: 0 }],
        modelChanges: [], main: { trail: s.main.trail, files: files([['src/orders.ts', 1, 1, 20]]), model: 'Sonnet' }, subs: {} };
      return s;
    }
    sessions.push(simple('gov-2222', 'Billing Portal', 'ask', { attention: 'Approve Bash · rm -rf ./dist', tool: 'Bash · rm -rf ./dist' }));
    sessions.push(simple('orders-3333', 'Orders API', 'work'));
    sessions.push(simple('idle-4444', 'Docs', 'idle', { tool: '' }));
    sessions.push(simple('ended-5555', 'Scratch', 'ended', { tool: '' }));
    sessions.push(simple('long-6666', 'A very long project name that keeps going and going to test wrapping behaviour in cards', 'work', { cwd: 'D:\\Code\\clients\\some-extremely-long-folder-name\\with\\nested\\parts\\that\\should\\wrap\\nicely' }));
    // 12+ lanes
    var many = simple('lanes-7777', 'Twelve Lanes', 'wait', { waitingOn: 3, waitSince: now - 4 * M, turn: 3, subs: [] });
    var ms = [];
    for (var i = 0; i < 14; i++) {
      var done = i < 11, t = i < 8 ? 1 : i < 11 ? 2 : 3;
      ms.push(sub(many.id, 'm' + i, { type: ['Explore', 'general-purpose', 'test-runner', 'Plan'][i % 4], desc: 'Lane task number ' + i, turn: t, status: done ? 'done' : 'work', tool: done ? '' : 'Read · x', startTs: now - (19 - i) * M, endTs: done ? now - (19 - i) * M + 150000 : 0, lastTs: now - 5000,
        callTs: now - (19 - i) * M - 1000, returnTs: done ? now - (19 - i) * M + 150000 : 0, model: i % 3 ? 'Haiku' : 'Sonnet', trail: tr(now - (19 - i) * M, [['Read', 'Read · a'], ['Bash', 'Bash · npm test', i === 5 ? 'failed' : 'ok'], ['Edit', 'Edit · b']]), files: { read: 1, edited: 1, searched: 0 } }));
    }
    many.subs = ms; many.turn = 3; many.main.files = { read: 2, edited: 1, searched: 0 };
    detail[many.id].turnStarts = [{ turn: 1, ts: now - 20 * M }, { turn: 2, ts: now - 11 * M }, { turn: 3, ts: now - 8 * M }];
    ms.forEach(function (a) { detail[many.id].subs[a.id] = Object.assign({}, a, { files: files([['src/b.js', 1, 1, 100]]) }); });
    sessions.push(many);
    var snap = { now: now, quietSeconds: 45, sessions: sessions, feed: [
      { ts: now - 1000, sess: 'Stock Tracker', agent: 'test-runner', kind: 'ask', text: 'Loop alert: npm test failed 3 times' }, { ts: now - 4000, sess: 'Stock Tracker', agent: 'test-runner', kind: 'fail', text: 'Failed: Bash · npm test' },
      { ts: now - 9000, sess: 'Stock Tracker', agent: 'Explore', kind: 'work', text: 'Grep · "likelihood"' }, { ts: now - 31000, sess: 'Stock Tracker', agent: 'general-purpose', kind: 'done', text: 'Subagent finished, result returned' }],
      totals: { in: 400000, out: 210000, cr: 1800000, cw: 52000, cost: 18.4 }, activity: Array.apply(null, Array(60)).map(function (_, i) { return (i * 7) % 5; }), activityHour: Array.apply(null, Array(60)).map(function (_, i) { return [Math.round(6 + 5 * Math.abs(Math.sin(i / 7)) + (i * 13) % 5), i % 11 === 3 ? 1 : 0]; }),
      history: [{ day: '2026-12-05', sessions: 6, tools: 412, agents: 21, waitMs: 1500000 }, { day: '2026-12-04', sessions: 3, tools: 190, agents: 9, waitMs: 620000 }],
      limits: { five: { pct: 42, resetsAt: now + 2.5 * 3600000, windowMs: 18000000, elapsedFrac: 0.5, ratePerHour: 9, hitInMs: null, projectedAtReset: 62, expired: false }, seven: { pct: 18, resetsAt: now + 3 * 86400000, windowMs: 604800000, elapsedFrac: 0.57, ratePerHour: 1, hitInMs: null, projectedAtReset: 40, expired: false }, asOf: now - 20000 },
      repos: [{ name: 'risk', trees: [{ root: 'x', who: [{ name: 'Stock Tracker', status: 'wait' }, { name: 'Stock Tracker/test-runner', status: 'work' }], repo: 'risk', branch: 'feature/heatmap', detached: false, upstream: 'o', ahead: 2, behind: 0, hasAb: true, staged: 1, modified: 2, untracked: 0, conflicted: 0, dirty: true, dirtySince: now - 25 * M, stash: 0, lastCommitTs: now - 50 * M, subject: '', pr: null }], idle: [{ branch: 'hotfix/login', folder: 'risk-hotfix' }] }],
      collisions: [{ file: 'src/heatmap.js', sids: ['risk-1111'], actors: ['Stock Tracker/main', 'Stock Tracker/test-runner'], ts: now }], gitMissing: false, gh: 'ok',
      today: { tools: 412, fails: 37, asks: 4, askMs: 180000, waitMs: 1500000, workMs: 5400000, longestWaitMs: 720000, topFiles: [{ name: 'src/heatmap.js', count: 7 }, { name: 'tests/heatmap.test.js', count: 4 }, { name: 'docs/legend.md', count: 1 }] },
      cfg: { timeline: true, timelineDefault: 'tree', toolTrail: true, toolTrailLength: 8, alerts: true, filesPerAgent: true, notifications: true, notifyTurnSeconds: 60, agentTypes: true, resultPanel: true, themes: true, defaultTheme: 'neon', modelBadges: true, quietSeconds: 45 },
      alerts: [{ key: 'risk-1111|a2|looping|npm test', sid: 'risk-1111', agent: 'a2', who: 'test-runner', rule: 'looping', label: 'LOOPING: npm test failed 3 times', ts: now - 120000, since: now - 120000 },
        { key: 'lanes-7777|main|longwait|', sid: 'lanes-7777', agent: 'main', who: 'main', rule: 'longwait', label: 'WAITING 12m on 3 agents', ts: now - 10000, since: now - 10000 }],
      agentTypes: { rows: [{ type: 'main', model: 'Opus', runs: 6, avgMs: 0, totalMs: 2400000, tokens: 1200000, cost: 9.8, failRate: 0.04, share: 0.53 }, { type: 'test-runner', model: 'Sonnet', runs: 5, avgMs: 250000, totalMs: 1250000, tokens: 700000, cost: 3.9, failRate: 0.18, share: 0.21 },
        { type: 'general-purpose', model: 'Sonnet', runs: 7, avgMs: 160000, totalMs: 1120000, tokens: 400000, cost: 2.75, failRate: 0.02, share: 0.15 }, { type: 'Explore', model: 'Haiku', runs: 14, avgMs: 112000, totalMs: 1570000, tokens: 300000, cost: 1.2, failRate: 0.01, share: 0.07 }, { type: 'code-reviewer', model: 'Opus', runs: 2, avgMs: 185000, totalMs: 370000, tokens: 150000, cost: 0.75, failRate: 0, share: 0.04 }], total: { cost: 18.4, tokens: 2750000 } } };
    // v3: source, project, replayable, permission requests, a Codex limit pair
    var PN = ['Stock Control', 'Billing Portal', 'Orders API'];
    sessions.forEach(function (s, i) { s.beat = Array.apply(null, Array(60)).map(function (_, k) { var on = s.status === 'work' || s.status === 'wait' ? (k * (i + 3)) % 4 !== 0 : s.status === 'ask' ? k < 50 && k % 3 === 0 : k < 20 && k % 5 === 0; return [on ? 1 + ((k * 7 + i) % 4) : 0, s.id === 'risk-1111' && k > 44 && k % 5 === 0 ? 1 : 0]; }); });
    sessions.forEach(function (s, i) { s.src = s.id === 'ended-5555' || s.id === 'orders-3333' ? 'codex' : 'claude'; s.project = { id: 'p' + (i % 3), name: PN[i % 3] }; s.replayable = true; });
    snap.permissions = [
      { id: 'perm-1', sid: 'gov-2222', agent: 'main', who: 'main', src: 'claude', tool: 'Bash', target: 'rm -rf ./dist && npm run build -- --production', cwd: 'D:\\Code\\Billing Portal', diff: null, ts: now - 8000, expiresAt: now + 300000, state: 'pending', since: now - 8000 },
      { id: 'perm-2', sid: 'risk-1111', agent: 'a2', who: 'test-runner', src: 'claude', tool: 'Edit', target: 'D:/Code/Stock Control/src/heatmap.js', cwd: 'D:\\Code\\Stock Control',
        diff: { kind: 'edit', file: 'src/heatmap.js', old: 'const band = score > 15 ? "Critical" : "High";\nreturn band;', new: 'const band = score >= 16 ? "Critical" : score >= 10 ? "High" : "Medium";\nreturn band;' }, ts: now - 3000, expiresAt: now + 300000, state: 'pending', since: now - 3000 },
      { id: 'perm-3', sid: 'orders-3333', agent: 'main', who: 'main', src: 'codex', tool: 'Bash', target: 'npm test', cwd: 'D:\\Code\\Orders API', diff: null, ts: now - 20000, expiresAt: now - 5000, state: 'answered', since: now - 20000 }];
    snap.away = { lastDismissed: 0 };
    snap.limits.codex = { five: { pct: 31, resetsAt: now + 1.5 * 3600000, windowMs: 18000000, elapsedFrac: 0.7, ratePerHour: 6, hitInMs: null, projectedAtReset: 44, expired: false }, seven: { pct: 9, resetsAt: now + 5 * 86400000, windowMs: 604800000, elapsedFrac: 0.28, ratePerHour: 1, hitInMs: null, projectedAtReset: 30, expired: false } };
    Object.assign(snap.cfg, { permissionApproval: true, permissionHoldSeconds: 20, awayCard: true, awayMinutes: 10, history: true, pinnedSessions: true, ambient: true, ambientDimMinutes: 15, ambientNight: ['22:00', '07:00'], codex: true, projects: true });
    return { snapshot: snap, details: Object.keys(detail).reduce(function (o, k) { o[k] = { rev: detail[k].rev, data: detail[k], ts: now }; return o; }, {}), detailRaw: detail };
  }
  var AGENT = { state: 'done', type: 'general-purpose', desc: 'Draft heatmap legend copy', turn: 4, startTs: 0, endTs: 0, tokens: 61000, cost: 0.33, notes: [], truncated: false,
    brief: 'Read src/heatmap.js and the risk scoring rules in docs/scoring.md.\nWrite short legend copy for the 5x5 heatmap: one line per band (Low, Medium, High, Critical) explaining what the score range means and what action it triggers. Save it to docs/legend.md and return the text.',
    result: 'Saved docs/legend.md. Legend copy:\n- Low (1 to 4): accept and review annually.\n- Medium (5 to 9): owner monitors; review each quarter.\n- High (10 to 15): treatment plan within 30 days.\n- Critical (16 to 25): escalate to the risk committee now.\n\nBands match the thresholds in docs/scoring.md.' };
  // Answers for the v3 endpoints, in the shapes of docs/build-contract-v3.md. Used by the Theme Lab (no server needed).
  function v3Mock(url, snap) {
    var now = snap.now, M = 60000, u = String(url), q = {};
    (u.split('?')[1] || '').split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) q[p[0]] = decodeURIComponent(p[1] || ''); });
    var path = u.split('?')[0], m;
    function rows() {
      return [{ id: 'risk-1111', src: 'claude', name: 'Stock Tracker', cwd: 'D:\\Code\\Stock Control', project: { id: 'p0', name: 'Stock Control', key: 'd:/code/risk' }, first: now - 38 * M, last: now - 2000, turns: 4, agents: 9, state: 'active', failed: false, alerts: 2, cost: 6.12, tokens: 812000, tools: 140, fails: 12, days: [], pinned: false },
        { id: 'ended-5555', src: 'codex', name: 'Scratch', cwd: 'D:\\Code\\Scratch', project: { id: 'p2', name: 'Orders API' }, first: now - 26 * 3600000, last: now - 25 * 3600000, turns: 6, agents: 0, state: 'finished', failed: false, alerts: 0, cost: 1.4, tokens: 210000, tools: 51, fails: 0, days: [], pinned: true },
        { id: 'old-1', src: 'claude', name: 'Billing Portal', cwd: 'D:\\Code\\Billing Portal', project: { id: 'p1', name: 'Billing Portal' }, first: now - 50 * 3600000, last: now - 49 * 3600000, turns: 3, agents: 2, state: 'failed', failed: true, alerts: 1, cost: 0.9, tokens: 90000, tools: 30, fails: 5, days: [], pinned: false }];
    }
    if (path === '/api/digest') return { since: +q.since || now - 6000000, until: now, quiet: false,
      needsYou: [{ sid: 'gov-2222', name: 'Billing Portal', project: { id: 'p1', name: 'Billing Portal' }, src: 'claude', since: now - 8000, what: 'Bash: rm -rf ./dist && npm run build', permId: 'perm-1' }],
      finished: [{ sid: 'orders-3333', name: 'Orders API', project: { id: 'p2', name: 'Orders API' }, src: 'codex', turns: 3, ms: 1260000, cost: 0.84, tokens: 120000, ended: false, replayable: true, checks: { test: 'pass', build: 'pass', lint: 'fail' } },
        { sid: 'ended-5555', name: 'Scratch', project: { id: 'p2', name: 'Orders API' }, src: 'claude', turns: 2, ms: 300000, cost: 0.2, tokens: 30000, ended: true, replayable: true, checks: { test: null, build: null, lint: null } }],
      problems: [{ kind: 'looping', sid: 'risk-1111', name: 'Stock Tracker', text: 'LOOPING: npm test failed 3 times', ts: now - 120000 }, { kind: 'limit', sid: '', name: '', text: '5-hour limit passed 80%', ts: now - 600000 }],
      git: { commits: [{ project: 'Stock Control', count: 3, subjects: ['Add heatmap', 'Fix legend', 'Tidy tests'] }], prs: [{ project: 'Stock Control', number: 41, title: 'Heatmap', state: 'OPEN' }] },
      spend: { cost: 3.42, tokens: 1200000, five: { from: 12, to: 42 }, seven: { from: 14, to: 18 } } };
    if (path === '/api/history') return { sessions: rows(), projects: [{ id: 'p0', name: 'Stock Control' }, { id: 'p1', name: 'Billing Portal' }, { id: 'p2', name: 'Orders API' }], days: ['2026-12-05', '2026-12-04', '2026-12-03'] };
    if ((m = /^\/api\/replay\/([^/]+)\/meta$/.exec(path))) return { id: decodeURIComponent(m[1]), name: 'Stock Tracker', src: 'claude', cwd: 'D:\\Code\\Stock Control', project: { id: 'p0', name: 'Stock Control' }, first: now - 38 * M, last: now - 2000, blackBox: now - 38 * M + 60000, pinned: false,
      markers: [{ ts: now - 38 * M, kind: 'turn', label: 'Turn 1' }, { ts: now - 31 * M, kind: 'turn', label: 'Turn 2' }, { ts: now - 29 * M, kind: 'turn', label: 'Turn 3' }, { ts: now - 14 * M, kind: 'turn', label: 'Turn 4' }, { ts: now - 20 * M, kind: 'fail', label: 'Bash failed' }, { ts: now - 8 * M, kind: 'prompt', label: 'Permission: Bash' }, { ts: now - 120000, kind: 'alert', label: 'Looping' }] };
    if ((m = /^\/api\/replay\/([^/]+)$/.exec(path))) {
      var at = +q.at || now - 10 * M, full = build(now), s = JSON.parse(JSON.stringify(full.snapshot.sessions[0])); s.lastTs = at; s.id = decodeURIComponent(m[1]); s.status = at > now - 10 * M ? 'wait' : 'work';
      var d = JSON.parse(JSON.stringify(full.detailRaw['risk-1111'])); d.id = s.id; d.now = at;
      return { at: at, session: s, detail: d, perms: [{ id: 'perm-9', sid: s.id, agent: 'main', who: 'main', src: 'claude', tool: 'Bash', target: 'npm run build', ts: now - 8 * M, state: 'allowed' }] };
    }
    if (path === '/api/projects') {
      var sp = function (a) { return a.map(function (v, i) { return { day: '2026-11-' + (10 + i), cost: v, activeMs: v * 600000 }; }); };
      var r = [{ id: 'p0', name: 'Stock Control', key: 'd:/code/risk', activeMs: 9000000, agentMs: 14400000, yourMs: 600000, sessions: 7, turns: 31, cost: 12.4, tokens: 5100000, tools: 842, failRate: 0.07, subShare: 0.46, commits: 14, spark: sp([1, 3, 2, 4, 6, 3, 5]), bySrc: { claude: { cost: 12.4, tokens: 5100000, sessions: 7 } } },
        { id: 'p1', name: 'Billing Portal', key: 'd:/code/gov', activeMs: 3600000, agentMs: 3600000, yourMs: 240000, sessions: 3, turns: 9, cost: 2.1, tokens: 900000, tools: 120, failRate: 0.02, subShare: 0.1, commits: 3, spark: sp([0, 1, 0, 2, 1, 0, 3]), bySrc: { claude: { cost: 2.1, tokens: 900000, sessions: 3 } } },
        { id: 'p2', name: 'Orders API', key: 'd:/code/orders', activeMs: 5400000, agentMs: 6000000, yourMs: 120000, sessions: 5, turns: 18, cost: 4.7, tokens: 2000000, tools: 300, failRate: 0.11, subShare: 0.2, commits: 6, spark: sp([2, 1, 2, 0, 1, 4, 2]), bySrc: { claude: { cost: 2.7, tokens: 1100000, sessions: 3 }, codex: { cost: 2, tokens: 900000, sessions: 2 } } }];
      return { range: q.range || '7', from: now - 7 * 86400000, to: now, rows: r, total: { activeMs: 18000000, agentMs: 24000000, yourMs: 960000, sessions: 15, turns: 58, cost: 19.2, tokens: 8000000, tools: 1262, failRate: 0.07, subShare: 0.3, commits: 23, spark: [], bySrc: {} } };
    }
    if ((m = /^\/api\/projects\/([^/]+)$/.exec(path))) return { id: decodeURIComponent(m[1]), name: 'Stock Control', key: 'd:/code/risk', range: q.range || '7', days: [1, 3, 2, 4, 6, 3, 5].map(function (v, i) { return { day: '2026-11-' + (10 + i), cost: v, activeMs: v * 600000, agentMs: v * 900000 }; }),
      byType: [{ type: 'main', runs: 20, cost: 6, tokens: 2000000, ms: 4000000 }, { type: 'test-runner', runs: 9, cost: 3.5, tokens: 1200000, ms: 1500000 }, { type: 'Explore', runs: 22, cost: 1.2, tokens: 600000, ms: 1800000 }], bySrc: { claude: { cost: 12.4, tokens: 5100000, sessions: 7 } },
      files: [{ name: 'src/heatmap.js', count: 31 }, { name: 'tests/heatmap.test.js', count: 18 }], sessions: rows().map(function (x) { return { id: x.id, name: x.name, src: x.src, first: x.first, last: x.last, cost: x.cost, turns: x.turns, state: x.state, replayable: true }; }) };
    if (/^\/api\/(permission|session)\//.test(path)) return { ok: true };
    return null;
  }
  return { build: build, AGENT: AGENT, v3Mock: v3Mock };
});
