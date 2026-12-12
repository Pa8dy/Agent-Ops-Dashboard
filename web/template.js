/* Agent Ops template engine. Runs in the page and in Node (theme-check). No dependencies.
   Syntax: {{name}} (escaped), {{a.b}}, {{this}}, {{#each list}}..{{/each}}, {{#if x}}..{{else}}..{{/if}} (x may start with !),
   {{#with obj}}..{{/with}}, {{> part}}, {{widget "name"}}. Data is never inserted as raw HTML. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Tpl = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }

  // ---------- theme safety: one tag scanner shared by sanitize() and issues() ----------
  // Regexes over raw HTML missed real browser parsing (an on... attribute after a quoted ">", entity-encoded javascript:, IP-address
  // and backslash URLs, <meta http-equiv="refresh"> which navigates even when inserted with innerHTML). This scanner reads tags the way
  // the browser does, and checks decoded attribute values. {{...}} inside a tag is kept whole.
  var NAMED = { colon: ':', tab: '\t', newline: '\n', sol: '/', bsol: '\\', lpar: '(', rpar: ')', period: '.', excl: '!', num: '#', amp: '&',
    quot: '"', apos: "'", lt: '<', gt: '>', equals: '=', comma: ',', semi: ';', percnt: '%', commat: '@', lowbar: '_', hyphen: '-', dash: '-' };
  function cp(n) { return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
  function decode(v) { // HTML character references, so encoded schemes and hosts are seen (decodeCss does the same for CSS escapes)
    return String(v).replace(/&#x([0-9a-f]{1,8});?/gi, function (m, h) { return cp(parseInt(h, 16)); })
      .replace(/&#(\d{1,9});?/g, function (m, d) { return cp(parseInt(d, 10)); })
      .replace(/&([a-z]+);?/gi, function (m, n) { var x = NAMED[n.toLowerCase()]; return x == null ? m : x; });
  }
  function decodeCss(v) { return String(v).replace(/\\([0-9a-f]{1,6})\s?/gi, function (m, h) { return cp(parseInt(h, 16)); }).replace(/\\([^\n0-9a-f])/gi, '$1'); }
  var W3 = /https?:\/\/www\.w3\.org\/[A-Za-z0-9\/._#-]*/gi; // SVG and XML namespaces, never fetched
  var REMOTE = /\b(?:https?|ftps?|wss?):[\\\/\s]*[\w\[]|[\\\/][\\\/]+[\w\[]/i;
  var RUNNABLE = /(?:javascript|vbscript)\s*:/i;
  var ZAP = /^(?:script|iframe|frame|frameset|object|embed|applet|base|meta|link|portal|form|noscript)$/i;
  var squash = function (v) { return decode(v).replace(W3, '').replace(/[\u0000- \u007f-\u009f]+/g, ''); }; // URL parsers drop tabs and newlines

  function mustache(s, i) { var e = s.indexOf('}}', i + 2); return e < 0 ? s.length : e + 2; }
  // Every start or end tag: { start, end, name, close, attrs: [{ start, end, name, vs, ve, quoted }] }.
  function scanTags(src) {
    var s = String(src), out = [], i = 0, n = s.length;
    var ws = function (c) { return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'; };
    while (i < n) {
      var lt = s.indexOf('<', i);
      if (lt < 0) break;
      var j = lt + 1, close = s.charAt(j) === '/';
      if (close) j++;
      if (!/[a-zA-Z]/.test(s.charAt(j))) { i = lt + 1; continue; }
      if (s.substr(lt, 4) === '<!--') { var ce = s.indexOf('-->', lt + 4); i = ce < 0 ? n : ce + 3; continue; }
      var ns = j;
      while (j < n && !ws(s.charAt(j)) && s.charAt(j) !== '/' && s.charAt(j) !== '>' && s.substr(j, 2) !== '{{') j++;
      var tag = { start: lt, end: n, name: s.slice(ns, j).toLowerCase(), close: close, attrs: [] };
      while (j < n) {
        var c = s.charAt(j);
        if (ws(c) || c === '/') { j++; continue; }
        if (c === '>') { tag.end = j + 1; break; }
        var a = { start: j, end: j, name: '', vs: -1, ve: -1, quoted: false };
        if (s.substr(j, 2) === '{{') { j = mustache(s, j); a.name = s.slice(a.start, j); a.end = j; tag.attrs.push(a); continue; }
        j++; // the first character belongs to the name even when it is "="
        while (j < n && !ws(s.charAt(j)) && '/>='.indexOf(s.charAt(j)) < 0) { if (s.substr(j, 2) === '{{') j = mustache(s, j); else j++; }
        a.name = s.slice(a.start, j).toLowerCase();
        var k = j;
        while (k < n && ws(s.charAt(k))) k++;
        if (s.charAt(k) === '=') {
          k++;
          while (k < n && ws(s.charAt(k))) k++;
          var q = s.charAt(k);
          if (q === '"' || q === "'") { var qe = s.indexOf(q, k + 1); if (qe < 0) qe = n; a.vs = k + 1; a.ve = qe; a.quoted = true; j = Math.min(n, qe + 1); }
          else { a.vs = k; while (k < n && !ws(s.charAt(k)) && s.charAt(k) !== '>') { if (s.substr(k, 2) === '{{') k = mustache(s, k); else k++; } a.ve = k; j = k; }
        }
        a.end = j;
        tag.attrs.push(a);
      }
      out.push(tag);
      i = tag.end;
    }
    return out;
  }
  // What is wrong with one attribute, or ''. src is the text the attribute came from.
  function attrProblem(src, a) {
    if (/^on/.test(a.name)) return 'event';
    if (a.vs < 0) return '';
    var v = src.slice(a.vs, a.ve);
    if (!a.quoted && v.indexOf('{{') >= 0) return 'unquoted';
    var sq = squash(v);
    if (RUNNABLE.test(sq)) return 'script';
    if (REMOTE.test(sq) || (a.name === 'http-equiv' && /refresh/i.test(sq))) return 'remote';
    return '';
  }

  // Strip anything that could run code or reach the network. Applied to every theme template before it is parsed.
  function sanitize(src) {
    var s = String(src);
    s = s.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<(iframe|object|embed|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
    var edits = [];
    scanTags(s).forEach(function (t) {
      if (ZAP.test(t.name)) { edits.push([t.start, t.end, '']); return; }
      t.attrs.forEach(function (a) {
        var p = attrProblem(s, a);
        if (p === 'event') edits.push([a.start, a.end, '']);
        else if (p === 'unquoted') edits.push([a.vs, a.ve, '"' + s.slice(a.vs, a.ve).replace(/"/g, '&quot;') + '"']);
        else if (p) edits.push([a.vs, a.ve, '#']);
      });
    });
    for (var i = edits.length - 1; i >= 0; i--) s = s.slice(0, edits[i][0]) + edits[i][2] + s.slice(edits[i][1]);
    return s;
  }

  // Problems theme-check reports. text = html, svg, css or md.
  function issues(text) {
    var out = [], s = String(text), seen = {};
    var add = function (m) { if (!seen[m]) { seen[m] = 1; out.push(m); } };
    scanTags(s).forEach(function (t) {
      if (t.name === 'script') add('contains a <script> tag');
      else if (/^(iframe|object|embed|base)$/.test(t.name)) add('contains an iframe, object, embed or base tag');
      else if (ZAP.test(t.name)) add('contains a <' + t.name + '> tag, which themes may not use');
      t.attrs.forEach(function (a) {
        var p = attrProblem(s, a);
        if (p === 'event') add('contains an on... event attribute');
        else if (p === 'unquoted') add('puts {{...}} in an unquoted attribute value; wrap the value in quotes');
        else if (p === 'script') add('contains a javascript: link');
        else if (p === 'remote') add('refers to a remote URL');
      });
    });
    [s, decode(s), decodeCss(s)].forEach(function (x) {
      if (RUNNABLE.test(x)) add('contains a javascript: link');
      if (REMOTE.test(x.replace(W3, ''))) add('refers to a remote URL');
    });
    return out;
  }

  var TAG = /\{\{\s*([\s\S]*?)\s*\}\}/g;
  function parse(src) {
    var root = { t: 'root', body: [] }, stack = [root], last = 0, m;
    function cur() { return stack[stack.length - 1]; }
    function line(i) { return String(src).slice(0, i).split('\n').length; }
    function body() { var n = cur(); return n.inElse ? n.alt : n.body; }
    TAG.lastIndex = 0;
    var s = String(src);
    while ((m = TAG.exec(s))) {
      if (m.index > last) body().push({ t: 'text', v: s.slice(last, m.index) });
      last = TAG.lastIndex;
      var tag = m[1], mm;
      if ((mm = /^#(each|if|with)\s+(!?[\w.@$-]+)$/.exec(tag))) {
        var n = { t: mm[1], p: mm[2], body: [], alt: [], inElse: false };
        body().push(n); stack.push(n);
      } else if (tag === 'else') {
        if ((cur().t !== 'if' && cur().t !== 'each') || cur().inElse) throw new Error('Template line ' + line(m.index) + ': unexpected {{else}}');
        cur().inElse = true;
      } else if ((mm = /^\/(each|if|with)$/.exec(tag))) {
        if (cur().t !== mm[1]) throw new Error('Template line ' + line(m.index) + ': {{/' + mm[1] + '}} does not match {{#' + cur().t + '}}');
        stack.pop();
      } else if ((mm = /^>\s*([A-Za-z][\w-]*)$/.exec(tag))) body().push({ t: 'part', name: mm[1] });
      else if ((mm = /^widget\s+"([A-Za-z][\w-]*)"$/.exec(tag))) body().push({ t: 'widget', name: mm[1] });
      else if ((mm = /^(this|[A-Za-z_$][\w.$-]*)$/.exec(tag))) body().push({ t: 'var', p: mm[1] });
      else throw new Error('Template line ' + line(m.index) + ': cannot read {{' + tag + '}}');
    }
    if (last < s.length) body().push({ t: 'text', v: s.slice(last) });
    if (stack.length > 1) throw new Error('Template: {{#' + cur().t + ' ' + cur().p + '}} is never closed');
    return root;
  }

  function lookup(stack, path) {
    if (path === 'this') return stack[stack.length - 1].v;
    var keys = path.split('.');
    for (var i = stack.length - 1; i >= 0; i--) {
      var v = stack[i].v;
      if (v != null && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, keys[0])) {
        for (var k = 0; k < keys.length && v != null; k++) v = v[keys[k]];
        return v;
      }
    }
    return undefined;
  }
  function truthy(v) { return Array.isArray(v) ? v.length > 0 : !!v; }

  // env = { parts: {name: ast}, widgets: {name: fn(scopeValue, stackValues)} }
  function render(ast, data, env, stack, depth) {
    stack = stack || [{ v: data }]; depth = depth || 0;
    var out = '', nodes = ast.body;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      switch (n.t) {
        case 'text': out += n.v; break;
        case 'var': { var v = lookup(stack, n.p); out += esc(typeof v === 'object' && v !== null || v === false ? '' : v); break; }
        case 'each': {
          var list = lookup(stack, n.p);
          if (Array.isArray(list)) list.forEach(function (it) { out += render({ body: n.body }, null, env, stack.concat([{ v: it }]), depth); });
          else if (n.alt.length) out += render({ body: n.alt }, null, env, stack, depth);
          if (Array.isArray(list) && !list.length && n.alt.length) out += render({ body: n.alt }, null, env, stack, depth);
          break;
        }
        case 'if': {
          var neg = n.p.charAt(0) === '!', c = truthy(lookup(stack, neg ? n.p.slice(1) : n.p));
          out += render({ body: (neg ? !c : c) ? n.body : n.alt }, null, env, stack, depth);
          break;
        }
        case 'with': {
          var o = lookup(stack, n.p);
          if (o != null && typeof o === 'object') out += render({ body: n.body }, null, env, stack.concat([{ v: o }]), depth);
          break;
        }
        case 'part':
          if (depth < 12 && env.parts && env.parts[n.name]) out += render(env.parts[n.name], null, env, stack, depth + 1);
          break;
        case 'widget':
          if (env.widgets && env.widgets[n.name]) out += env.widgets[n.name](stack[stack.length - 1].v, stack.map(function (x) { return x.v; })) || '';
          break;
      }
    }
    return out;
  }

  return { esc: esc, sanitize: sanitize, issues: issues, scanTags: scanTags, parse: parse, render: render, lookup: lookup };
});
