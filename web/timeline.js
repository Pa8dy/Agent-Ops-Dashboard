/* Agent Ops timeline: inline SVG swimlanes, drawn from timestamps (never from the previous draw). */
(function (root) {
  'use strict';
  var esc = root.Tpl.esc, F = root.VM.fmt;
  var W = 1000, RH = 44, HEAD = 34, BAR = 16, GAP_MS = 10 * 60000, LONG_MS = 6 * 3600000;
  var RANGES = [['turn', 'THIS TURN'], ['15m', '15 MIN'], ['1h', '1 HOUR'], ['session', 'SESSION']];
  function fam(m) { var x = /opus|sonnet|haiku/.exec(String(m || '').toLowerCase()); return x ? x[0] : m ? 'other' : ''; }

  // Maps a time to 0..W. Idle gaps over 10 minutes in sessions longer than 6 hours collapse to a fixed width.
  function makeScale(t0, t1, segs, sessionStart) {
    var gaps = [];
    if (t1 - sessionStart > LONG_MS) {
      segs.forEach(function (g) {
        var a = Math.max(g.start, t0), b = Math.min(g.end || t1, t1);
        if ((g.state === 'idle' || g.state === 'ended') && b - a > GAP_MS) gaps.push([a, b]);
      });
    }
    var kept = (t1 - t0) - gaps.reduce(function (n, g) { return n + g[1] - g[0]; }, 0);
    var gw = gaps.length ? Math.max(30000, kept * 0.03) : 0, total = kept + gw * gaps.length, pieces = [], cur = t0;
    gaps.forEach(function (g) { if (g[0] > cur) pieces.push([cur, g[0], false]); pieces.push([g[0], g[1], true]); cur = g[1]; });
    if (cur < t1) pieces.push([cur, t1, false]);
    function len(p) { return p[2] ? gw : p[1] - p[0]; }
    function x(t) {
      t = Math.max(t0, Math.min(t1, t));
      var acc = 0;
      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        if (t <= p[1]) return (acc + (p[2] ? gw * ((t - p[0]) / (p[1] - p[0])) : t - p[0])) / total * W;
        acc += len(p);
      }
      return W;
    }
    function inv(px) {
      var want = px / W * total, acc = 0;
      for (var i = 0; i < pieces.length; i++) { var p = pieces[i], l = len(p); if (want <= acc + l) return p[0] + (p[2] ? 0 : want - acc); acc += l; }
      return t1;
    }
    return { x: x, inv: inv, gaps: gaps };
  }

  function rangeOf(c, s, d, range, now) {
    var t1 = s.status === 'ended' ? s.lastTs : now, first = d.segments.length ? d.segments[0].start : s.firstTs, t0 = first;
    var ts = d.turnStarts || [];
    if (range === 'turn') t0 = ts.length ? ts[ts.length - 1].ts : first;
    else if (range === '15m') t0 = t1 - 15 * 60000;
    else if (range === '1h') t0 = t1 - 3600000;
    if (t0 > t1 - 10000) t0 = t1 - 10000;
    return [Math.max(t0, range === 'session' ? t0 : first - 1), t1];
  }
  function tick(x, y, t, cls, tip) { return '<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + y + '" width="3" height="' + BAR + '" data-tip="' + esc(tip) + '"/>'; }

  function render(c, v) {
    var S = c.S, s = S.sessions.filter(function (x) { return x.id === v.id; })[0], dd = c.details[v.id], now = c.now;
    if (!s) return '';
    if (!dd || !dd.data) return '<div class="tl" data-sid="' + esc(v.id) + '"><p class="dim tl-empty">Loading timeline...</p></div>';
    var d = dd.data, range = c.view.range[v.id] || 'session', r = rangeOf(c, s, d, range, now), t0 = r[0], t1 = r[1];
    var sc = makeScale(t0, t1, d.segments, d.segments.length ? d.segments[0].start : s.firstTs), X = sc.x;

    // lanes: subagents overlapping the range; finished lanes from earlier turns fold when there are more than 12
    var subs = Object.keys(d.subs).map(function (k) { return d.subs[k]; }).filter(function (a) { return (a.endTs || t1) >= t0 && a.startTs <= t1; }).sort(function (a, b) { return a.startTs - b.startTs; });
    var lanes = [], fold = subs.length > 12;
    var groups = {};
    subs.forEach(function (a) {
      var old = fold && a.status === 'done' && a.turn < s.turn, k = v.id + '|' + a.turn;
      if (old && !c.view.expanded[k]) { (groups[a.turn] = groups[a.turn] || { fold: true, turn: a.turn, list: [], startTs: a.startTs }).list.push(a); if (groups[a.turn].list.length === 1) lanes.push(groups[a.turn]); }
      else lanes.push({ a: a, startTs: a.startTs });
    });
    var n = 1 + lanes.length, H = HEAD + n * RH, svg = '', lab = '', over = '';
    function laneY(i) { return HEAD + i * RH + (RH - BAR) / 2; }
    var mainY = laneY(0);

    // grid
    for (var i = 0; i <= n; i++) svg += '<line class="tl-grid" x1="0" x2="' + W + '" y1="' + (HEAD + i * RH) + '" y2="' + (HEAD + i * RH) + '" vector-effect="non-scaling-stroke"/>';
    // turn boundaries
    (d.turnStarts || []).forEach(function (t) {
      if (t.ts < t0 || t.ts > t1) return;
      var x = X(t.ts); svg += '<line class="tl-turn" x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="4" y2="' + H + '" vector-effect="non-scaling-stroke"/>';
      over += '<span class="tl-tl mono" style="left:' + (x / 10).toFixed(2) + '%">T' + t.turn + '</span>';
    });
    // model change markers
    (d.modelChanges || []).forEach(function (m) {
      if (m.ts < t0 || m.ts > t1) return;
      var x = X(m.ts); over += '<span class="tl-mc mono" style="left:' + (x / 10).toFixed(2) + '%" data-tip="Model changed at ' + F.clock(m.ts) + '">&#9650; ' + esc(String(m.from).toUpperCase() + ' → ' + String(m.to).toUpperCase()) + '</span>';
    });
    // main lane
    d.segments.forEach(function (g) {
      var a = Math.max(g.start, t0), b = Math.min(g.end || t1, t1);
      if (b <= a) return;
      var x0 = X(a), x1 = X(b);
      if (g.state === 'idle' || g.state === 'ended') svg += '<rect class="tl-idle" x="' + x0.toFixed(1) + '" y="' + (mainY + BAR / 2 - 1) + '" width="' + Math.max(1, x1 - x0).toFixed(1) + '" height="2"/>';
      else svg += '<rect class="tl-seg" data-state="' + esc(g.state) + '" x="' + x0.toFixed(1) + '" y="' + mainY + '" width="' + Math.max(1, x1 - x0).toFixed(1) + '" height="' + BAR + '" data-tip="' + esc(({ work: 'WORKING', wait: 'WAITING ON AGENTS', ask: 'NEEDS YOU' }[g.state] || g.state) + '\n' + F.clock(g.start) + ' · ' + F.dur((g.end || now) - g.start)) + '"/>';
    });
    sc.gaps.forEach(function (g) { over += '<span class="tl-brk mono" style="left:' + (X(g[0]) / 10).toFixed(2) + '%" data-tip="Idle gap of ' + F.dur(g[1] - g[0]) + ' compressed">&#8776;</span>'; });
    (d.main.trail || []).forEach(function (t) { if (t.ts >= t0 && t.ts <= t1) svg += tick(X(t.ts) - 1, mainY, t.ts, 'tl-tick main', t.text + (t.state === 'failed' ? ' · FAILED' : '') + '\n' + F.clock(t.ts) + (t.dur != null ? ' · ran ' + F.secs(t.dur) : '')).replace('class="tl-tick main"', 'class="tl-tick main" data-state="' + esc(t.state) + '"'); });

    var mainA = v.main;
    lab += '<div class="tl-lab main" style="height:' + RH + 'px"><span class="tl-ln"><b>MAIN</b>' + (mainA.hasModel ? ' <span class="mbadge mono" data-model="' + esc(mainA.modelFamily) + '" data-source="' + esc(mainA.modelSource) + '">' + esc(mainA.model.toUpperCase()) + '</span>' : '') +
      ' <span class="tl-st" data-state="' + esc(v.state) + '">' + esc(v.state === 'wait' ? 'WAITING' : mainA.label) + '</span></span><span class="tl-ds mono">Turn ' + s.turn + (v.state === 'wait' ? ' · waiting on ' + s.waitingOn + (s.waitingOn === 1 ? ' agent' : ' agents') : '') + '</span></div>';

    lanes.forEach(function (ln, idx) {
      var y = laneY(idx + 1);
      if (ln.fold) {
        lab += '<div class="tl-lab fold" style="height:' + RH + 'px"><button type="button" class="tl-fold mono" data-act="fold" data-sid="' + esc(v.id) + '" data-turn="' + ln.turn + '">TURN ' + ln.turn + ' · ' + ln.list.length + ' FINISHED &#9656;</button></div>';
        ln.list.forEach(function (a) { var x0 = X(Math.max(a.startTs, t0)), x1 = X(Math.min(a.endTs || t1, t1)); svg += '<rect class="tl-bar fold" x="' + x0.toFixed(1) + '" y="' + (y + 4) + '" width="' + Math.max(3, x1 - x0).toFixed(1) + '" height="' + (BAR - 8) + '"/>'; });
        return;
      }
      var a = ln.a, running = a.status === 'work', x0 = X(Math.max(a.startTs, t0)), x1 = X(Math.min(a.endTs || t1, t1)), w = Math.max(4, x1 - x0);
      var alert = (S.alerts || []).filter(function (x) { return x.sid === v.id && x.agent === a.id; })[0];
      var m = a.model || '';
      lab += '<div class="tl-lab" style="height:' + RH + 'px"><span class="tl-ln"><b data-act="drawer" data-sid="' + esc(v.id) + '" data-agent="' + esc(a.id) + '" role="button" tabindex="0">' + esc(a.type) + '</b>' +
        (m ? ' <span class="mbadge mono" data-model="' + esc(fam(m)) + '" data-source="' + esc(a.modelSource || '') + '" data-tip="' + esc(a.modelFull || '') + '">' + esc(m.toUpperCase()) + '</span>' : '') +
        (running ? ' <span class="tl-st" data-state="work">WORKING</span>' : '') + (a.bg ? ' <span class="mbadge mono" data-source="bg">BG</span>' : '') + (alert ? ' <span class="abadge mono">' + esc(alert.rule === 'looping' ? 'LOOPING' : alert.rule.toUpperCase()) + '</span>' : '') +
        '</span><span class="tl-ds mono">' + esc((a.desc || '') + (running ? '' : ' · took ' + F.dur(a.endTs - a.startTs)) + (a.bg ? ' · background' : '')) + '</span></div>';
      svg += '<rect class="tl-bar' + (a.bg ? ' bg' : '') + '" data-state="' + (running ? 'work' : 'done') + '" x="' + x0.toFixed(1) + '" y="' + y + '" width="' + w.toFixed(1) + '" height="' + BAR + '" data-tip="' + esc(a.type + '\n' + F.clock(a.startTs) + ' · ' + (running ? 'running ' + F.dur(now - a.startTs) : 'took ' + F.dur(a.endTs - a.startTs))) + '"/>';
      (a.trail || []).forEach(function (t) {
        if (t.ts < t0 || t.ts > t1) return;
        svg += tick(X(t.ts) - 1, y, t.ts, 'tl-tick', t.text + (t.state === 'failed' ? ' · FAILED' : '') + '\n' + F.clock(t.ts) + (t.dur != null ? ' · ran ' + F.secs(t.dur) : '')).replace('class="tl-tick"', 'class="tl-tick" data-state="' + esc(t.state) + '" data-st="' + (running ? 'work' : 'done') + '"');
      });
      // connector from the main lane to the bar, and the return marker where the result came back
      var cx = X(Math.max(a.callTs || a.startTs, t0));
      if ((a.callTs || a.startTs) >= t0) svg += '<line class="tl-conn" x1="' + cx.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y1="' + (mainY + BAR) + '" y2="' + y + '" vector-effect="non-scaling-stroke"/>';
      if (a.returnTs && a.returnTs >= t0 && a.returnTs <= t1 && !a.bg) { var rx = X(a.returnTs); svg += '<polygon class="tl-ret" points="' + (rx - 4).toFixed(1) + ',' + (mainY + BAR + 7) + ' ' + (rx + 4).toFixed(1) + ',' + (mainY + BAR + 7) + ' ' + rx.toFixed(1) + ',' + (mainY + BAR + 1) + '"/>'; }
      if (running) svg += '<rect class="tl-pk" x="' + (x1 - 3).toFixed(1) + '" y="' + (y - 2) + '" width="5" height="' + (BAR + 4) + '"/>';
    });

    // axis labels
    var axis = '';
    for (var k = 0; k <= 4; k++) { var px = k * W / 4, t = sc.inv(px); axis += '<span class="tl-ax mono" style="left:' + (px / 10) + '%;' + (k === 0 ? '' : k === 4 ? 'transform:translateX(-100%)' : 'transform:translateX(-50%)') + '">' + F.hm(t) + (t1 - t0 < 600000 ? F.clock(t).slice(5) : '') + '</span>'; }

    var rb = RANGES.map(function (x) { return '<button type="button" class="segb" aria-pressed="' + (range === x[0]) + '" data-act="range" data-sid="' + esc(v.id) + '" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('');
    var legend = '<span class="tl-lg mono"><i data-state="work"></i>WORKING <i data-state="wait"></i>WAITING ON AGENTS <i data-state="ask"></i>NEEDS YOU <i data-state="done"></i>DONE <i data-state="idle"></i>IDLE <i data-state="fail"></i>FAILED CALL</span>';
    return '<div class="tl" data-sid="' + esc(v.id) + '"><div class="tl-top"><span class="seg" role="group" aria-label="Time range">' + rb + '</span>' + legend + '</div>' +
      '<div class="tl-grid2"><div class="tl-labels" style="padding-top:' + HEAD + 'px">' + lab + '</div>' +
      '<div class="tl-chart" style="height:' + (H + 22) + 'px"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="height:' + H + 'px" role="img" aria-label="Agent timeline">' + svg + '</svg>' + over +
      '<div class="tl-axis" style="top:' + (H + 4) + 'px">' + axis + '</div></div></div>' +
      '<p class="tl-note mono">Connectors show where each Agent call left the main lane. Finished lanes from older turns fold into one row; click to expand. Hover any tick for the tool, target and result.</p></div>';
  }
  root.TL = { render: render, makeScale: makeScale };
})(typeof self !== 'undefined' ? self : this);
