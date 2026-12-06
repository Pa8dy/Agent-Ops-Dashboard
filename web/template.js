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

  // Strip anything that could run code. Applied to every theme template before it is parsed.
  function sanitize(src) {
    var s = String(src), prev;
    s = s.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<\/?script\b[^>]*>/gi, '');
    s = s.replace(/<(iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<\/?(iframe|object|embed|base)\b[^>]*>/gi, '');
    do { // one pass removes one attribute per tag, so repeat until stable
      prev = s;
      s = s.replace(/(<[a-zA-Z][^<>]*?)[\s\/]+on[a-z0-9_-]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, '$1');
    } while (s !== prev);
    s = s.replace(/((?:href|src|xlink:href|action|formaction|data)\s*=\s*["']?)\s*(?:javascript|vbscript)\s*:[^"'>\s]*/gi, '$1#');
    return s;
  }

  // Problems theme-check reports. text = html or css.
  function issues(text) {
    var out = [], s = String(text);
    if (/<script\b/i.test(s)) out.push('contains a <script> tag');
    if (/<(iframe|object|embed|base)\b/i.test(s)) out.push('contains an iframe, object, embed or base tag');
    if (/<[a-zA-Z][^<>]*[\s\/]on[a-z0-9_-]+\s*=/i.test(s)) out.push('contains an on... event attribute');
    if (/(?:javascript|vbscript)\s*:/i.test(s)) out.push('contains a javascript: link');
    var rem = s.replace(/https?:\/\/www\.w3\.org\/[A-Za-z0-9\/._-]*/g, '');
    if (/(?:https?:)?\/\/[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(rem) || /@import\s+(?:url\()?["']?(?:https?:)?\/\//i.test(rem)) out.push('refers to a remote URL');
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

  return { esc: esc, sanitize: sanitize, issues: issues, parse: parse, render: render, lookup: lookup };
});
