/* Agent Ops motion layer. Hooks into ui.js patch(): keyed blocks fly in and out, slide to new positions when they
   reorder (FLIP), numbers count to their new value, inline-width bars glide, and a state change flashes once.
   Uses the Web Animations API only, so themes stay script-free. Off when the OS asks for reduced motion or the
   theme sets motion.level to "reduced". */
(function (root) {
  'use strict';
  var doc = root.document;
  if (!doc || !doc.documentElement || !Element.prototype.animate) { root.AoMotion = null; return; }
  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  var NUM = /^([^\d\-]*?)(-?\d[\d,]*(?:\.\d+)?)([kKMB%]?)$/;
  var mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function on() { return !(mq && mq.matches) && doc.documentElement.getAttribute('data-motion') !== 'reduced' && !doc.hidden; }
  function kids(d) { return Array.prototype.slice.call(d.children); }
  function first(d) { return d.firstElementChild; }

  // ---- positions before the patch, for FLIP ----
  function snap(map) {
    var out = {};
    Object.keys(map).forEach(function (k) { var e = first(map[k]); if (e && !map[k].__leaving) { var r = e.getBoundingClientRect(); if (r.width || r.height) out[k] = r; } });
    return out;
  }
  function flip(map, before, fresh) {
    Object.keys(before).forEach(function (k) {
      var d = map[k]; if (!d || fresh[k]) return;
      var e = first(d); if (!e) return;
      var a = before[k], b = e.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      if (Math.abs(dy) > root.innerHeight) return; // far jumps (screen changes) just cut
      kids(d).forEach(function (c) { c.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 420, easing: EASE }); });
    });
  }

  // ---- what a block shows before its markup is replaced ----
  function leaves(d) {
    return Array.prototype.filter.call(d.querySelectorAll('b,span,small,strong,em,td,div'), function (e) { return !e.firstElementChild && NUM.test(e.textContent.trim()); });
  }
  function capture(d) {
    return {
      nums: leaves(d).map(function (e) { return e.textContent.trim(); }),
      widths: Array.prototype.map.call(d.querySelectorAll('[style*="width"]'), function (e) { return e.style.width; }),
      states: Array.prototype.map.call(d.querySelectorAll('[data-state][data-sid],[data-state][data-who]'), function (e) { return idOf(e) + '=' + e.getAttribute('data-state'); })
    };
  }
  function idOf(e) { return (e.getAttribute('data-sid') || '') + '/' + (e.getAttribute('data-who') || e.getAttribute('data-kind') || String(e.getAttribute('class') || e.tagName).split(' ')[0]); }

  function parse(t) { var m = NUM.exec(t); return m ? { pre: m[1], n: parseFloat(m[2].replace(/,/g, '')), dec: (m[2].split('.')[1] || '').length, comma: m[2].indexOf(',') >= 0 || m[2].replace(/\..*/, '').replace('-', '').length > 3 && false, suf: m[3], raw: m[2] } : null; }
  function fmt(p, v) {
    var s = Math.abs(v).toFixed(p.dec);
    if (p.raw.indexOf(',') >= 0) { var parts = s.split('.'); parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); s = parts.join('.'); }
    return p.pre + (v < 0 ? '-' : '') + s + p.suf;
  }
  function count(e, from, to) {
    var a = parse(from), b = parse(to);
    if (!a || !b || a.pre !== b.pre || a.suf !== b.suf || a.n === b.n) return;
    var t0 = performance.now(), dur = 650, final = to;
    e.__tw = t0;
    e.classList.add('ao-bump');
    (function step(now) {
      if (e.__tw !== t0 || !e.isConnected) return;
      var k = Math.min(1, (now - t0) / dur), q = 1 - Math.pow(1 - k, 3);
      e.textContent = k < 1 ? fmt(b, a.n + (b.n - a.n) * q) : final;
      if (k < 1) root.requestAnimationFrame(step); else e.classList.remove('ao-bump');
    })(t0);
    e.textContent = from;
  }
  function morph(d, cap) {
    try { morphIn(d, cap); } catch (e) { /* motion is decoration: never let it stop a redraw */ }
  }
  function morphIn(d, cap) {
    if (!cap) return;
    var ns = leaves(d);
    if (ns.length === cap.nums.length) ns.forEach(function (e, i) { var to = e.textContent.trim(); if (cap.nums[i] !== to) count(e, cap.nums[i], to); });
    var ws = d.querySelectorAll('[style*="width"]');
    if (ws.length === cap.widths.length) Array.prototype.forEach.call(ws, function (e, i) {
      var from = cap.widths[i], to = e.style.width;
      if (from && to && from !== to) e.animate([{ width: from }, { width: to }], { duration: 600, easing: EASE });
    });
    var was = {}; cap.states.forEach(function (s) { var i = s.lastIndexOf('='); was[s.slice(0, i)] = s.slice(i + 1); });
    Array.prototype.forEach.call(d.querySelectorAll('[data-state][data-sid],[data-state][data-who]'), function (e) {
      var id = idOf(e), w = was[id], now = e.getAttribute('data-state');
      if (w && w !== now && !e.parentElement.closest('[data-state="' + now + '"].ao-shift')) {
        e.classList.remove('ao-shift'); void e.offsetWidth; e.classList.add('ao-shift');
        setTimeout(function () { e.classList.remove('ao-shift'); }, 1000);
      }
    });
  }

  // ---- arrivals and departures ----
  function enter(d, i) {
    kids(d).forEach(function (c) {
      c.animate([{ opacity: 0, transform: 'translateY(14px) scale(.985)' }, { opacity: 1, transform: 'none' }],
        { duration: 380, delay: Math.min(i, 10) * 45, easing: EASE, fill: 'backwards' });
    });
  }
  function leave(d) {
    var cs = kids(d).filter(function (c) { return c.getBoundingClientRect().height > 0; });
    if (!cs.length) { d.remove(); return; }
    d.__leaving = true; d.setAttribute('aria-hidden', 'true'); d.style.pointerEvents = 'none';
    var left = cs.length;
    cs.forEach(function (c) {
      var h = c.offsetHeight, st = getComputedStyle(c);
      c.style.overflow = 'hidden'; c.style.pointerEvents = 'none';
      var a = c.animate([
        { opacity: 1, transform: 'none', height: h + 'px', marginTop: st.marginTop, marginBottom: st.marginBottom },
        { opacity: 0, transform: 'translateX(-18px) scale(.98)', height: h + 'px', offset: .55 },
        { opacity: 0, transform: 'translateX(-18px) scale(.98)', height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px', borderWidth: '0px' }
      ], { duration: 460, easing: 'ease-in', fill: 'forwards' });
      a.onfinish = a.oncancel = function () { if (--left === 0) d.remove(); };
    });
  }

  // every entry point is guarded: a motion problem must never stop the page redrawing
  function safe(fn, fallback) { return function () { try { return fn.apply(null, arguments); } catch (e) { if (fallback) fallback.apply(null, arguments); return null; } }; }
  root.AoMotion = { on: on, snap: safe(snap), flip: safe(flip), capture: safe(capture), morph: morph, enter: safe(enter), leave: safe(leave, function (d) { d.remove(); }) };
})(typeof self !== 'undefined' ? self : this);
