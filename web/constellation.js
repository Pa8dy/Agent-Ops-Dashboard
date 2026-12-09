/* Agent Ops Constellation screen: view model. Lays out live sessions as clusters on a star map, with the
   subagents of the current turn orbiting the main agent that launched them, plus an inspector, an activity strip
   and a calls-in-flight table. Pure function of the snapshot: positions are seeded from ids so nothing jumps. */
(function (root) {
  'use strict';
  var VM = root.VM, F = VM.fmt;
  var W = 1000, H = 440; // the map's coordinate space (SVG viewBox); nodes are placed in % of it
  var SLOTS = [[300, 225], [630, 150], [600, 330], [140, 320], [840, 120], [870, 330], [430, 95], [400, 375], [130, 110], [740, 245], [250, 60], [520, 230]];
  var WORD = { work: 'Working', wait: 'Waiting on agents', ask: 'Needs you', done: 'Done', idle: 'Idle', ended: 'Ended', fail: 'Failed' };

  function hash(s) { var h = 2166136261; s = String(s); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var x = seed || 1; return function () { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
  function pct(v, of) { return (Math.round(v / of * 1000) / 10) + '%'; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function slot(i) {
    if (i < SLOTS.length) return SLOTS[i];
    var a = i * 2.39996, r = 0.18 + 0.03 * (i - SLOTS.length); // golden-angle spiral for crowds
    return [clamp(W / 2 + Math.cos(a) * r * W, 60, W - 60), clamp(H / 2 + Math.sin(a) * r * H * 1.6, 50, H - 50)];
  }
  function stateOfSub(a) { return a.failed ? 'fail' : a.status === 'work' ? 'work' : 'done'; }
  function lastFail(trail, now) { return (trail || []).some(function (t) { return t.state === 'failed' && now - t.ts < 180000; }); }
  function recent(trail, now) { return (trail || []).filter(function (t) { return now - t.ts < 180000; }).length; }
  function model(m) { return String(m || '').split(' ')[0]; }

  VM.constellation = function (c) {
    var S = c.S, now = c.now, st = (c.v3 && c.v3.cons) || {}, alertsBy = c.alertsBy || {};
    var live = S.sessions.filter(function (s) { return s.status !== 'ended'; }).sort(function (a, b) { return a.firstTs - b.firstTs || (a.id < b.id ? -1 : 1); });
    var clusters = [], nodes = [], lines = [], dots = [], agents = [];

    live.forEach(function (s, i) {
      var p = slot(i), cx = p[0], cy = p[1], r = rng(hash(s.id)), st0 = s.status;
      var subs = (s.subs || []).filter(function (a) { return a.turn === s.turn || a.status === 'work'; }).slice(-10);
      var mainAgent = { sid: s.id, agent: 'main', name: s.name, isMain: true, state: st0, s: s, a: null };
      agents.push(mainAgent);
      var codex = s.src === 'codex', ask = st0 === 'ask';
      clusters.push({ sid: s.id, name: s.name, state: st0, x: pct(cx, W), y: pct(cy, H), size: ask || st0 === 'wait' ? 'l' : 'm',
        glyph: ask ? '!' : codex ? 'CX' : '', hasGlyph: ask || codex, isAsk: ask, isWait: st0 === 'wait',
        meta: ask ? 'Needs you' + (s.tool ? ' · ' + String(s.tool).split(' ')[0] : '') : st0 === 'wait' ? 'waiting on ' + s.waitingOn + ' · ' + F.dur(now - s.waitSince).split(' ')[0] : 'main · ' + (model(s.main && s.main.model) || model(s.model) || (codex ? 'Codex' : '')) + ' · ' + F.dur(now - s.firstTs).split(' ')[0],
        aria: s.name + ' main agent, ' + (WORD[st0] || st0) + (subs.length ? ', ' + subs.length + ' subagents' : '') });
      var a0 = r() * Math.PI * 2, n = subs.length;
      subs.forEach(function (a, j) {
        var ang = a0 + j / Math.max(n, 1) * Math.PI * 2, ring = n > 5 && j % 2 ? 0.72 : 1;
        var x = clamp(cx + Math.cos(ang) * 120 * ring, 25, W - 25), y = clamp(cy + Math.sin(ang) * 92 * ring, 22, H - 22), sst = stateOfSub(a);
        var mx = (cx + x) / 2 - (y - cy) * 0.18, my = (cy + y) / 2 + (x - cx) * 0.18;
        lines.push({ d: 'M' + cx + ' ' + cy + ' Q' + Math.round(mx) + ' ' + Math.round(my) + ' ' + Math.round(x) + ' ' + Math.round(y), state: sst });
        var ag = { sid: s.id, agent: a.id, name: a.type, isMain: false, state: sst, s: s, a: a, x: x, y: y, cx: cx, cy: cy, index: j + 1, of: n };
        agents.push(ag);
        var size = a.tokens > 150000 ? 'l' : a.tokens > 40000 ? 'm' : 's';
        nodes.push({ sid: s.id, agent: a.id, x: pct(x, W), y: pct(y, H), state: sst, size: size, label: a.type + (a.model ? ' · ' + model(a.model) : ''), showLabel: n <= 4 && sst !== 'done' && y < cy - 30 && x > 70 && x < W - 70,
          alerting: !!(alertsBy[s.id + '|' + a.id] || []).length, bg: !!a.bg, fx: (r() * 6 - 3).toFixed(1) + 'px', fy: (r() * 6 - 3).toFixed(1) + 'px', fd: (4 + r() * 3).toFixed(1) + 's',
          aria: a.type + ' subagent of ' + s.name + ', ' + (WORD[sst] || sst), selected: false });
      });
      // particles: busier clusters glow brighter
      var calls = recent(s.main && s.main.trail, now) + subs.reduce(function (t, a) { return t + recent(a.trail, now); }, 0);
      var count = st0 === 'idle' ? 4 : Math.min(42, 8 + calls * 3), fails = subs.some(function (a) { return lastFail(a.trail, now); }) || lastFail(s.main && s.main.trail, now);
      for (var k = 0; k < count; k++) {
        var aa = r() * Math.PI * 2, rr = Math.pow(r(), 0.6) * 150;
        dots.push({ x: pct(clamp(cx + Math.cos(aa) * rr, 2, W - 2), W), y: pct(clamp(cy + Math.sin(aa) * rr * 0.75, 2, H - 2), H), size: (1 + r() * 2.6).toFixed(1) + 'px',
          state: fails && r() > 0.86 ? 'fail' : st0, o: (0.25 + r() * 0.65).toFixed(2), du: (2.5 + r() * 4).toFixed(1) + 's', dl: (-r() * 6).toFixed(1) + 's', dx: ((r() - 0.5) * 10).toFixed(1) + 'px', dy: ((r() - 0.5) * 10).toFixed(1) + 'px' });
      }
    });
    // background stars
    var bg = rng(7);
    for (var b = 0; b < 60; b++) dots.push({ x: (bg() * 100).toFixed(1) + '%', y: (bg() * 100).toFixed(1) + '%', size: (0.8 + bg() * 1.3).toFixed(1) + 'px', state: 'star', o: (0.12 + bg() * 0.3).toFixed(2), du: (3 + bg() * 5).toFixed(1) + 's', dl: (-bg() * 8).toFixed(1) + 's', dx: ((bg() - 0.5) * 14).toFixed(1) + 'px', dy: ((bg() - 0.5) * 14).toFixed(1) + 'px' });
    // links between sessions in the same project
    for (var i2 = 0; i2 < live.length; i2++) for (var j2 = i2 + 1; j2 < live.length; j2++) {
      var pa = live[i2].project, pb = live[j2].project;
      if (pa && pb && pa.id && pa.id === pb.id) { var A = slot(i2), B = slot(j2); lines.push({ d: 'M' + A[0] + ' ' + A[1] + ' L' + B[0] + ' ' + B[1], state: 'link' }); }
    }

    // ---------- selection ----------
    var key = st.sel || '', sel = agents.filter(function (x) { return x.sid + '|' + x.agent === key; })[0];
    if (!sel) sel = agents.filter(function (x) { return x.isMain && x.state === 'ask'; })[0] || agents.filter(function (x) { return !x.isMain && (alertsBy[x.sid + '|' + x.agent] || []).length; })[0] ||
      agents.filter(function (x) { return !x.isMain && x.state === 'work'; })[0] || agents[0];
    if (sel) {
      if (sel.isMain) clusters.forEach(function (cl) { cl.selected = cl.sid === sel.sid; });
      else nodes.forEach(function (n) { n.selected = n.sid === sel.sid && n.agent === sel.agent; if (n.selected) n.showLabel = false; });
    }
    clusters.forEach(function (cl) { cl.selected = !!cl.selected; });
    var callout = null;
    if (sel && !sel.isMain) {
      var tr = sel.a.trail || [], fl = tr.filter(function (t) { return t.state === 'failed'; }).length;
      callout = { x: pct(sel.x, W), y: pct(sel.y, H), name: sel.name, line: (sel.a.tool || (sel.a.status === 'work' ? 'Starting' : 'Finished')) + (fl ? ' · ' + fl + (fl === 1 ? ' fail' : ' fails') : ''), state: sel.state, up: sel.y < sel.cy - 20 && sel.y > 70, flip: sel.x > W * 0.72 || (sel.x < sel.cx && sel.x > W * 0.25) };
    }

    // ---------- inspector ----------
    var ins = null;
    if (sel) {
      var s = sel.s, a = sel.a, trail = (a ? a.trail : s.main && s.main.trail) || [], files = (a ? a.files : s.main && s.main.files) || {};
      var al = (alertsBy[sel.sid + '|' + sel.agent] || []).map(function (x) { return { text: String(x.label || x.rule || '').split(':')[0], kind: 'ask' }; });
      var tags = [];
      var m = a ? a.model : (s.main && s.main.model) || s.model; if (m) tags.push({ text: model(m), kind: '' });
      if (s.git && s.git.branch) tags.push({ text: s.git.branch, kind: '' });
      if (a && a.bg) tags.push({ text: 'Background', kind: '' });
      tags = tags.concat(al);
      var ringPct = a ? Math.round((a.tokens || 0) / Math.max(1, s.tokens || 1) * 100) : (s.ctx || 0);
      var fails = trail.filter(function (t) { return t.state === 'failed'; }).length, startTs = a ? a.startTs : s.turnTs || s.firstTs;
      var running = a ? (a.status === 'work' ? now - a.startTs : (a.endTs || now) - a.startTs) : now - (s.turnTs || s.firstTs);
      ins = { sid: sel.sid, agent: sel.agent, isMain: sel.isMain, title: sel.isMain ? s.name : sel.name,
        sub: sel.isMain ? 'main agent · turn ' + (s.turn || 1) + (s.src === 'codex' ? ' · Codex' : '') : s.name + ' · turn ' + (a.turn || s.turn) + ' · subagent ' + sel.index + ' of ' + sel.of,
        state: sel.state, stateLabel: WORD[sel.state] || sel.state, tags: tags, hasTags: tags.length > 0,
        ringPct: ringPct + '%', ringLabel: a ? 'of session tokens' : 'context', ringDash: (Math.min(100, ringPct) / 100 * 219.9).toFixed(1) + ' 220',
        stats: [{ k: 'Recent calls', v: String(trail.length), kind: '' }, { k: 'Failed', v: String(fails), kind: fails ? 'fail' : '' }, { k: 'Files edited', v: String(files.edited || 0), kind: '' },
          { k: a ? 'Running for' : 'This turn', v: F.dur(Math.max(0, running)), kind: '' }, { k: 'Tokens', v: F.tok(a ? a.tokens : s.mainTokens || s.tokens), kind: '' }, { k: 'Est. cost', v: F.cost(a ? a.cost : s.mainCost || s.cost), kind: '' }],
        brief: a ? a.desc || '' : s.attention || s.tool || '', hasBrief: !!(a ? a.desc : s.attention || s.tool), briefTitle: a ? 'BRIEF' : s.status === 'ask' ? 'WAITING FOR YOU' : 'NOW',
        trail: trail.slice(-5).reverse().map(function (t) { return { clock: F.clock(t.ts).slice(0, 5), tool: t.tool, text: String(t.text || '').replace(/^[^·]*·\s*/, ''), state: t.state === 'failed' ? 'fail' : t.state === 'running' ? 'work' : 'done' }; }),
        canDrawer: !sel.isMain, replayHref: s.replayable === false ? '' : '#history/' + encodeURIComponent(s.id), canReplay: s.replayable !== false };
      ins.hasTrail = ins.trail.length > 0;
    }

    // ---------- headline numbers ----------
    var hour = S.activityHour || [], calls = hour.map(function (x) { return x[0] || 0; }), lastMin = calls.length ? calls[calls.length - 1] : 0;
    var working = 0; live.forEach(function (s) { if (s.status === 'work') working++; (s.subs || []).forEach(function (a) { if (a.status === 'work') working++; }); });
    var prev5 = calls.slice(-10, -5).reduce(function (t, v) { return t + v; }, 0), last5 = calls.slice(-5).reduce(function (t, v) { return t + v; }, 0);
    function spark(arr) { var mx = Math.max.apply(null, arr.concat([1])); return arr.map(function (v) { return { h: Math.max(2, Math.round(v / mx * 26)) + 'px' }; }); }
    function sum(arr, n) { var out = []; for (var q = 0; q + n <= arr.length; q += n) out.push(arr.slice(q, q + n).reduce(function (t, v) { return t + v; }, 0)); return out; }
    var lim = S.limits && S.limits.five, today = S.today || {};
    var kpis = [
      { label: 'AGENTS WORKING', value: String(working), sub: live.length + (live.length === 1 ? ' session' : ' sessions'), state: 'work', spark: [], hasSpark: false },
      { label: 'TOOL CALLS / 5 MIN', value: String(last5), sub: prev5 || last5 ? (last5 >= prev5 ? '↑ ' : '↓ ') + Math.abs(last5 - prev5) : 'quiet', state: 'work', spark: spark(sum(calls, 6)), hasSpark: calls.length > 0 },
      { label: 'FAILED CALLS TODAY', value: String(today.fails || 0), sub: (today.tools || 0) + ' calls today', state: today.fails ? 'fail' : 'idle', spark: spark(sum(hour.map(function (x) { return x[1] || 0; }), 6)), hasSpark: hour.length > 0 },
      { label: 'SPEND TODAY', value: F.cost((S.totals && S.totals.cost) || 0), sub: F.tok(((S.totals && (S.totals.in + S.totals.out)) || 0)) + ' tok', state: 'wait', spark: [], hasSpark: false },
      { label: '5-HOUR LIMIT', value: lim ? Math.round(lim.pct) + '%' : '–', sub: lim && lim.resetsAt ? 'resets ' + F.dur(lim.resetsAt - now).replace(/ \d+s$/, '') : 'no reading yet', state: lim && lim.pct >= 80 ? 'fail' : 'ask', spark: [], hasSpark: false }
    ];

    // ---------- activity strip: tool calls per minute, last hour ----------
    var mx = Math.max.apply(null, calls.concat([1]));
    var strip = hour.map(function (x, q) { return { h: Math.max(4, Math.round((x[0] + x[1]) / Math.max(mx, 1) * 100)) + '%', state: x[1] && x[1] * 4 >= x[0] ? 'fail' : q >= hour.length - 5 ? 'work' : 'idle', tip: F.hm(now - (59 - q) * 60000) + ' · ' + x[0] + ' calls' + (x[1] ? ', ' + x[1] + ' failed' : ''), d: (q * 0.012).toFixed(3) + 's' }; });
    var ticks = [60, 45, 30, 15].map(function (m) { return { text: F.hm(now - m * 60000) }; }).concat([{ text: 'now' }]);

    // ---------- calls in flight ----------
    var rows = [];
    VM.pendingPerms(c).forEach(function (p) {
      var s = S.sessions.filter(function (x) { return x.id === p.sid; })[0];
      rows.push({ ts: p.ts, clock: F.clock(p.ts), session: s ? s.name : '', agent: p.who || 'main', tool: p.tool, target: p.target, state: 'ask', stateLabel: 'Needs you', sid: p.sid, agentId: p.agent || 'main' });
    });
    live.forEach(function (s) {
      var add = function (who, id, trail) {
        (trail || []).forEach(function (t) {
          if (t.state === 'running' || (t.state === 'failed' && now - t.ts < 300000)) {
            var n = t.state === 'failed' ? trail.filter(function (u) { return u.state === 'failed' && u.text === t.text; }).length : 0;
            rows.push({ ts: t.ts, clock: F.clock(t.ts), session: s.name, agent: who, tool: t.tool, target: String(t.text || '').replace(/^[^·]*·\s*/, ''), state: t.state === 'running' ? 'work' : 'fail',
              stateLabel: t.state === 'running' ? 'Running' : n > 1 ? 'Failed · ' + n + ' times' : 'Failed', sid: s.id, agentId: id });
          }
        });
      };
      add('main', 'main', s.main && s.main.trail);
      (s.subs || []).forEach(function (a) { if (a.status === 'work' || a.turn === s.turn) add(a.type, a.id, a.trail); });
    });
    var seen = {};
    rows = rows.filter(function (x) { var k = x.sid + x.agentId + x.target + x.state; if (seen[k]) return false; seen[k] = 1; return true; })
      .sort(function (p, q) { return (p.state === 'ask' ? 0 : 1) - (q.state === 'ask' ? 0 : 1) || q.ts - p.ts; }).slice(0, 8);
    rows.forEach(function (x) { delete x.ts; });

    return { kpis: kpis, clusters: clusters, nodes: nodes, lines: lines, dots: dots, hasSessions: live.length > 0, callout: callout ? [callout] : [], hasCallout: !!callout,
      summary: live.length + (live.length === 1 ? ' session · ' : ' sessions · ') + agents.length + (agents.length === 1 ? ' agent' : ' agents'),
      sel: ins ? [ins] : [], hasSel: !!ins, strip: strip, hasStrip: strip.length > 0, ticks: ticks, rows: rows, hasRows: rows.length > 0, rowCount: String(rows.length) };
  };
})(typeof self !== 'undefined' ? self : this);
