/* Agent Ops "today" fields on the header: a greeting, a one-line summary, the busiest agent right now,
   the queue of permission prompts, the weekly limit and spend by model. Any theme can use them; the Today theme is built on them. */
(function (root) {
  'use strict';
  var VM = root.VM, F = VM.fmt;
  function fam(m) { m = String(m || '').toLowerCase(); return /opus/.test(m) ? 'opus' : /sonnet/.test(m) ? 'sonnet' : /haiku/.test(m) ? 'haiku' : 'other'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function recent(trail, now) { return (trail || []).filter(function (t) { return now - t.ts < 180000; }).length; }

  var baseHeader = VM.header;
  VM.header = function (c) {
    var v = baseHeader(c), S = c.S, now = c.now, h = new Date(now).getHours();
    var name = (c.cfg && c.cfg.userName) || '';
    var part = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    var live = (S.sessions || []).filter(function (s) { return s.status !== 'ended'; });
    var working = 0, cands = [];
    live.forEach(function (s) {
      if (s.status === 'work') { working++; cands.push({ s: s, a: null, score: recent(s.main && s.main.trail, now), since: s.turnTs || s.firstTs }); }
      (s.subs || []).forEach(function (a) { if (a.status === 'work') { working++; cands.push({ s: s, a: a, score: recent(a.trail, now) + 0.5, since: a.startTs }); } });
    });
    var queue = VM.pendingPerms ? VM.pendingPerms(c) : [];
    var asks = Math.max(queue.length, live.filter(function (s) { return s.status === 'ask'; }).length);
    var bits = [];
    if (working) bits.push(plural(working, 'agent working', 'agents working'));
    if (asks) bits.push(asks + ' ' + (asks === 1 ? 'needs' : 'need') + ' you');
    var summary = bits.length ? bits.join(', ') + '.' : live.length ? 'Nothing running right now.' : 'All quiet. Start Claude Code or Codex and it will show up here.';
    cands.sort(function (p, q) { return q.score - p.score || p.since - q.since; });
    var top = cands[0], nowCard = [];
    if (top) {
      var a = top.a, s = top.s;
      nowCard.push({ sid: s.id, agent: a ? a.id : 'main', name: a ? a.type : s.name, session: s.name, isSub: !!a,
        line: (a ? a.tool : s.tool) || 'Thinking', forLabel: F.dur(Math.max(0, now - (top.since || now))).replace(/ \d+s$/, function (x) { return x; }),
        model: String((a ? a.model : (s.main && s.main.model) || s.model) || '').split(' ')[0], calls: String(recent(a ? a.trail : s.main && s.main.trail, now)) });
    }
    var q = queue.slice(0, 6).map(function (p) {
      var s = (S.sessions || []).filter(function (x) { return x.id === p.sid; })[0];
      return { id: p.id, sid: p.sid, session: s ? s.name : '', who: p.who || 'main', tool: p.tool || '', target: String(p.target || '').slice(0, 140), ago: F.dur(Math.max(0, now - (p.since || p.ts || now))).split(' ')[0] + ' ago' };
    });
    var rows = (S.agentTypes && S.agentTypes.rows) || [], by = {}, total = 0;
    rows.forEach(function (r) { var f = fam(r.model); by[f] = (by[f] || 0) + (r.cost || 0); total += r.cost || 0; });
    var models = Object.keys(by).sort(function (x, y) { return by[y] - by[x]; }).map(function (f) {
      return { family: f, model: f === 'other' ? 'Other' : f.charAt(0).toUpperCase() + f.slice(1), cost: F.cost(by[f]), pct: total ? Math.max(2, Math.round(by[f] / total * 100)) + '%' : '0%' };
    });
    var wk = S.limits && S.limits.seven, fv = S.limits && S.limits.five;
    return Object.assign(v, {
      hello: part + (name ? ', ' + name : ''), userName: name, summary: summary,
      now: nowCard, hasNow: nowCard.length > 0, workingCount: String(working), askCount: String(asks),
      queue: q, hasQueue: q.length > 0, queueCount: String(queue.length),
      spendModels: models, hasSpend: models.length > 0, spendTotal: F.cost((S.totals && S.totals.cost) || total || 0),
      weekPct: wk ? String(Math.round(wk.pct)) : '0', weekText: wk ? Math.round(wk.pct) + '%' : '--', hasWeek: !!wk, weekState: !wk ? 'idle' : wk.pct >= 90 ? 'fail' : wk.pct >= 70 ? 'ask' : 'work',
      weekResets: wk && wk.resetsAt ? 'resets in ' + F.dur(wk.resetsAt - now).replace(/ \d+s$/, '') : 'no reading yet',
      fiveText: fv ? Math.round(fv.pct) + '%' : '--', hasFiveLimit: !!fv
    });
  };
})(typeof self !== 'undefined' ? self : this);
