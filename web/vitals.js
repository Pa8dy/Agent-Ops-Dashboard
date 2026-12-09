/* Agent Ops vitals: per-session heartbeat, pulse and context fields, plus the "heartbeat" widget.
   Added to every session view, so any theme can use them; the Vitals theme is built around them. */
(function (root) {
  'use strict';
  var VM = root.VM, esc = root.Tpl.esc;
  var RULE = { looping: 'Looping', repeating: 'Repeating', churn: 'Churning', quiet: 'Quiet', stuck: 'Possibly stuck', longwait: 'Long wait', unanswered: 'Needs you' };

  function sum(arr, from, to, k) { var t = 0; for (var i = Math.max(0, from); i < Math.min(arr.length, to); i++) t += (arr[i] && arr[i][k]) || 0; return t; }
  function sentence(label) {
    var s = String(label || ''), m = /^([A-Z0-9 ?']+)(:?)(.*)$/.exec(s);
    if (!m) return s;
    var head = m[1].trim().toLowerCase(); head = head.charAt(0).toUpperCase() + head.slice(1);
    return head + m[2] + m[3];
  }

  function vitals(c, s0) {
    var beat = s0.beat || [], n = beat.length, now = c.now;
    var pulse = sum(beat, n - 6, n, 0), fails2 = sum(beat, n - 12, n, 1), calls2 = sum(beat, n - 12, n, 0);
    var lastIdx = -1; for (var i = n - 1; i >= 0; i--) if (beat[i] && (beat[i][0] || beat[i][1])) { lastIdx = i; break; }
    var quietMs = lastIdx < 0 ? now - (s0.lastTs || now) : (n - 1 - lastIdx) * 10000;
    var al = (c.S.alerts || []).filter(function (x) { return x.sid === s0.id; });
    var looping = al.some(function (x) { return x.rule === 'looping' || x.rule === 'repeating'; });
    var state, label;
    if (s0.status === 'ask') { state = 'ask'; label = 'Waiting for you'; }
    else if (fails2 >= 2 || looping) { state = 'fail'; label = 'Irregular · ' + (fails2 || 'repeat') + (fails2 === 1 ? ' failure' : fails2 ? ' failures' : '') + ' in 2 min'; }
    else if (!calls2 && (s0.status === 'idle' || s0.status === 'ended' || quietMs > 120000)) { state = 'idle'; label = 'Resting · quiet ' + VM.fmt.dur(quietMs).replace(/ \d+s$/, ''); }
    else if (s0.status === 'wait') { state = 'wait'; label = 'Steady · waiting on ' + (s0.waitingOn || 0) + (s0.waitingOn === 1 ? ' agent' : ' agents'); }
    else { state = 'work'; label = 'Steady'; }
    var ctx = s0.ctx == null ? null : Math.max(0, Math.min(100, Math.round(s0.ctx)));
    var subs = (s0.subs || []).filter(function (a) { return a.turn === s0.turn || a.status === 'work'; });
    var done = subs.filter(function (a) { return a.status !== 'work'; }).length;
    var notes = al.map(function (x) { return { text: sentence(x.label), rule: x.rule, who: x.who === 'main' ? 'main agent' : x.who }; });
    return {
      pulse: String(pulse), pulseLabel: 'calls / min', beatState: state, beatLabel: label, hasBeat: n > 0,
      ctxPct: ctx == null ? '' : String(ctx), hasCtx: ctx != null, ctxDash: ((ctx || 0) / 100 * 163.4).toFixed(1) + ' 164', ctxState: ctx == null ? 'idle' : ctx >= 90 ? 'fail' : ctx >= 75 ? 'ask' : 'done',
      turnDone: String(done), turnTotal: String(subs.length), turnLabel: subs.length ? done + ' of ' + subs.length + ' done' : 'no subagents this turn',
      notes: notes, hasNotes: notes.length > 0
    };
  }

  var baseSession = VM.session;
  VM.session = function (c, s0) { var v = baseSession(c, s0); v.beat = s0.beat || []; return Object.assign(v, vitals(c, s0)); };

  // ECG-style trace: one beat per 10-second slot with calls, a deeper dip where calls failed.
  function trace(beat) {
    var W = 300, Y = 40, d = 'M0 ' + Y, marks = '';
    beat.forEach(function (b, i) {
      var x = i * 5, calls = b[0] || 0, fails = b[1] || 0;
      if (!calls && !fails) { d += ' L' + (x + 5) + ' ' + Y; return; }
      var h = 8 + Math.min(calls, 6) * 4.5, dip = fails ? 14 : 5;
      d += ' L' + (x + 1) + ' ' + Y + ' L' + (x + 1.6) + ' ' + (Y + 3) + ' L' + (x + 2.5) + ' ' + (Y - h) + ' L' + (x + 3.4) + ' ' + (Y + dip) + ' L' + (x + 4.2) + ' ' + Y + ' L' + (x + 5) + ' ' + Y;
      if (fails) marks += '<path class="hb-fail" d="M' + (x + 3.4) + ' ' + (Y + dip + 3) + ' v6"></path>';
    });
    return { d: d, marks: marks, W: W };
  }
  var baseWidgets = VM.widgets;
  VM.widgets = function (c) {
    var w = baseWidgets(c);
    w.heartbeat = function (v) {
      var beat = v.beat || [];
      if (!beat.length) return '<div class="hb-none">No heartbeat yet</div>';
      var t = trace(beat);
      return '<svg class="hb" data-state="' + esc(v.beatState || '') + '" viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-label="' + esc('Tool calls over the last ten minutes: ' + (v.beatLabel || '')) + '">' +
        '<path class="hb-grid" d="M0 20H300M0 40H300M60 0V60M120 0V60M180 0V60M240 0V60"></path>' +
        '<path class="hb-glow" d="' + t.d + '"></path><path class="hb-line" d="' + t.d + '"></path>' + t.marks + '<rect class="hb-sweep" x="0" y="0" width="24" height="60"></rect></svg>';
    };
    return w;
  };
})(typeof self !== 'undefined' ? self : this);
