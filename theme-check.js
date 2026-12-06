'use strict';
// Checks a theme folder before it is used or shared. CLI: node theme-check.js <id|path>. Library: checkTheme(dir).
const fs = require('fs');
const path = require('path');
const Tpl = require('./web/template.js');
const C = require('./web/contract.json');

const ALLOWED_EXT = new Set(['.json', '.css', '.html', '.md', '.svg', '.png', '.jpg', '.webp', '.woff2', '.woff', '.wav', '.mp3', '.ogg']);
const CSS_OK = /^[\w\/.-]+$/;

function parseColor(s) {
  s = String(s || '').trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,\/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) { let a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]); return [+m[1], +m[2], +m[3], a]; }
  return null;
}
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat([1]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function walkFiles(dir, rel, out) {
  rel = rel || ''; out = out || [];
  for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) walkFiles(dir, r, out); else out.push({ rel: r, link: d.isSymbolicLink() });
  }
  return out;
}

// Walks a parsed template, checking every name against the contract schema in scope.
function checkAst(ast, schemaName, part, err, warn, used) {
  const schemas = C.schemas;
  const stack = [schemas[schemaName]];
  const known = (root) => root === 'this' || stack.some((s) => s && s.fields.indexOf(root) >= 0);
  function nested(root) { for (let i = stack.length - 1; i >= 0; i--) { const s = stack[i]; if (s && s.lists && s.lists[root]) return schemas[s.lists[root]]; } return null; }
  (function visit(nodes) {
    for (const n of nodes) {
      if (n.t === 'var' || n.t === 'each' || n.t === 'if' || n.t === 'with') {
        const p = n.p.replace(/^!/, ''), root = p.split('.')[0];
        if (!known(root)) err.push('templates/' + part + '.html uses {{' + p + '}} which is not a field of ' + part + ' in the contract');
        else if (C.internalFields.indexOf(root) >= 0) warn.push('templates/' + part + '.html uses internal field ' + root + '; use the matching widget instead');
        if (n.t === 'var' && p.indexOf('.') > 0) {
          const sub = nested(root), key = p.split('.')[1];
          if (sub && sub.fields.indexOf(key) < 0) err.push('templates/' + part + '.html uses {{' + p + '}} but ' + key + ' is not a field of ' + root);
        }
      }
      if (n.t === 'each' || n.t === 'with') {
        const root = n.p.split('.')[0];
        stack.push(nested(root) || { fields: [], lists: {} });
        visit(n.body); if (n.alt) { stack.pop(); visit(n.alt); stack.push(null); }
        stack.pop();
      } else if (n.t === 'if') { visit(n.body); visit(n.alt || []); }
      else if (n.t === 'part') { if (!C.parts[n.name]) err.push('templates/' + part + '.html includes {{> ' + n.name + '}} which is not a part in the contract'); else if (n.name === part) err.push('templates/' + part + '.html includes itself'); used.partials.add(n.name); }
      else if (n.t === 'widget') {
        if (!C.widgets[n.name]) err.push('templates/' + part + '.html uses unknown widget "' + n.name + '"');
        else if (C.widgets[n.name].indexOf(part) < 0) warn.push('widget "' + n.name + '" is meant for ' + C.widgets[n.name].join(', ') + ', not ' + part);
        used.widgets.add(n.name);
      }
    }
  })(ast.body);
}

function checkTheme(dir) {
  const r = { ok: true, errors: [], warnings: [], tags: [], info: [], meta: { name: '', author: '', version: 0, contract: 0, mode: 'dark', swatches: [], hasTemplates: false } };
  const err = r.errors, warn = r.warnings;
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8')); } catch (e) { err.push('theme.json is missing or not valid JSON'); r.ok = false; return r; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) { err.push('theme.json must be an object'); r.ok = false; return r; }

  // theme.json values
  Object.keys(j).forEach((k) => { if (C.themeJson.top.indexOf(k) < 0) warn.push('theme.json: unknown key "' + k + '"'); });
  if (typeof j.name !== 'string' || !j.name.trim()) err.push('theme.json needs a name');
  if (typeof j.version !== 'number' || !(j.version >= 1)) err.push('theme.json needs a numeric version, starting at 1');
  if (typeof j.contract !== 'number') err.push('theme.json needs "contract" (the THEME-CONTRACT.md version it was built for)');
  else if (j.contract !== C.version) { warn.push('built for contract ' + j.contract + ', this dashboard uses ' + C.version + '. Parts that no longer match fall back to Neon.'); r.tags.push('contract-mismatch'); }
  if (j.mode !== 'light' && j.mode !== 'dark') err.push('theme.json "mode" must be "light" or "dark"');
  if (j.extends != null && j.extends !== 'neon') err.push('theme.json "extends" must be "neon"');
  const colors = j.colors || {};
  Object.keys(colors).forEach((k) => {
    if (C.themeJson.colors.indexOf(k) < 0) warn.push('theme.json: unknown colour "' + k + '"');
    else if (!parseColor(colors[k])) err.push('theme.json: colour "' + k + '" is not a valid #hex or rgb() value');
  });
  const fx = j.effects || {};
  Object.keys(fx).forEach((k) => { if (C.themeJson.effects.indexOf(k) < 0) warn.push('theme.json: unknown effects key "' + k + '"'); });
  if (fx.corners != null && ['cut', 'rounded', 'square'].indexOf(fx.corners) < 0) err.push('effects.corners must be cut, rounded or square');
  if (fx.glow != null && !(typeof fx.glow === 'number' && fx.glow >= 0 && fx.glow <= 2)) err.push('effects.glow must be a number from 0 to 2');
  if (fx.radius != null && !(typeof fx.radius === 'number' && fx.radius >= 0 && fx.radius <= 60)) err.push('effects.radius must be a number from 0 to 60');
  const mo = j.motion || {};
  Object.keys(mo).forEach((k) => { if (C.themeJson.motion.indexOf(k) < 0) warn.push('theme.json: unknown motion key "' + k + '"'); });
  if (mo.level != null && ['full', 'reduced'].indexOf(mo.level) < 0) err.push('motion.level must be full or reduced');
  if (mo.speed != null && !(typeof mo.speed === 'number' && mo.speed >= 0.2 && mo.speed <= 3)) err.push('motion.speed must be a number from 0.2 to 3');
  const fileRef = (label, f) => {
    if (typeof f !== 'string' || !CSS_OK.test(f) || f.indexOf('..') >= 0 || f.charAt(0) === '/') return err.push(label + ' must be a relative path inside the theme folder');
    if (!fs.existsSync(path.join(dir, f))) err.push(label + ': file not found: ' + f);
    else if (!ALLOWED_EXT.has(path.extname(f).toLowerCase())) err.push(label + ': file type not allowed: ' + f);
  };
  Object.keys(j.fonts || {}).forEach((role) => {
    const f = j.fonts[role];
    if (C.themeJson.fontRoles.indexOf(role) < 0) warn.push('theme.json: unknown font role "' + role + '"');
    if (!f || typeof f.family !== 'string' || !/^[\w \-]+$/.test(f.family)) { err.push('fonts.' + role + '.family must be a plain font name'); return; }
    if (f.file) fileRef('fonts.' + role + '.file', f.file);
    Object.keys(f.files || {}).forEach((w) => fileRef('fonts.' + role + '.files.' + w, f.files[w]));
    if (!f.file && !f.files) err.push('fonts.' + role + ' needs "file" or "files"');
  });
  Object.keys(j.sounds || {}).forEach((k) => { if (C.themeJson.soundKeys.indexOf(k) < 0) warn.push('theme.json: unknown sound "' + k + '"'); else fileRef('sounds.' + k, j.sounds[k]); });
  Object.keys(j.glyphs || {}).forEach((k) => { if (typeof j.glyphs[k] !== 'string' || j.glyphs[k].length > 4) err.push('glyphs.' + k + ' must be a string of at most 4 characters'); });

  // files: type, links, contents
  let all = [];
  try { all = walkFiles(dir); } catch (e) { err.push('cannot read theme folder: ' + e.message); }
  all.forEach((f) => {
    const ext = path.extname(f.rel).toLowerCase();
    if (f.link) err.push(f.rel + ': links are not allowed');
    else if (!ALLOWED_EXT.has(ext)) err.push(f.rel + ': file type ' + (ext || '(none)') + ' is not allowed');
    else if (/\.(css|html|svg|json|md)$/i.test(f.rel) && f.rel !== 'theme.json') {
      const text = fs.readFileSync(path.join(dir, f.rel), 'utf8');
      Tpl.issues(text).forEach((m) => err.push(f.rel + ' ' + m));
    }
  });

  // templates
  const tdir = path.join(dir, 'templates');
  const tfiles = all.filter((f) => /^templates\/[^/]+\.html$/.test(f.rel)).map((f) => path.basename(f.rel, '.html'));
  r.meta.hasTemplates = tfiles.length > 0;
  tfiles.forEach((part) => {
    if (!C.parts[part]) { warn.push('templates/' + part + '.html is not a part in the contract and is ignored'); return; }
    const text = fs.readFileSync(path.join(tdir, part + '.html'), 'utf8'), used = { widgets: new Set(), partials: new Set() };
    let ast;
    try { ast = Tpl.parse(text); } catch (e) { err.push('templates/' + part + '.html does not parse: ' + e.message); return; }
    checkAst(ast, C.parts[part].schema, part, err, warn, used);
    (C.parts[part].keep || []).forEach((w) => { if (!used.widgets.has(w)) warn.push('templates/' + part + '.html does not use widget "' + w + '", so that live information is lost'); });
    (C.parts[part].hooks || []).forEach((h) => { if (text.indexOf(h) < 0) warn.push('templates/' + part + '.html is missing ' + h + ', so part of the page will not respond to clicks'); });
    if (C.parts[part].partials) used.partials.forEach((p) => { if (C.parts[part].partials.indexOf(p) < 0) warn.push('templates/' + part + '.html includes ' + p + ', which this part does not normally include'); });
    if (part === 'layout') {
      const slots = Array.from(text.matchAll(/data-slot="([\w-]+)"/g)).map((m) => m[1]);
      slots.forEach((s) => { if (C.slots.indexOf(s) < 0) err.push('layout.html uses unknown slot "' + s + '"'); });
      C.requiredSlots.forEach((s) => { if (slots.indexOf(s) < 0) err.push('layout.html must contain data-slot="' + s + '"'); });
      ['header', 'limits', 'kpis', 'alerts', 'sidebar'].forEach((s) => { if (slots.indexOf(s) < 0 && !(s === 'sidebar' && slots.indexOf('feed') >= 0)) warn.push('layout.html has no "' + s + '" slot, so that part of the page is left out'); });
    }
  });
  (j.templates || []).forEach((p) => { if (tfiles.indexOf(p) < 0 && p !== 'layout' || (p === 'layout' && tfiles.indexOf(p) < 0)) warn.push('theme.json lists template "' + p + '" but templates/' + p + '.html does not exist'); });
  tfiles.forEach((p) => { if ((j.templates || []).indexOf(p) < 0 && C.parts[p]) warn.push('templates/' + p + '.html exists but is not listed in theme.json "templates", so it is not loaded'); });

  // contrast and distinct states. Light and dark both need readable text.
  const neon = { bg: '#050B14', panel: 'rgba(8,22,38,.82)', text: '#D8F3FF', hi: '#E9FBFF', dim: '#8FB4C9', mid: '#C5E6F5', work: '#22E3FF', wait: '#B68CFF', ask: '#FFB547', done: '#3DF5A6', idle: '#8FB4C9', ended: '#5F7F92', fail: '#FF6B81' };
  const eff = Object.assign({}, neon, colors), P = {};
  Object.keys(eff).forEach((k) => { P[k] = parseColor(eff[k]); });
  if (P.bg && P.panel) {
    const bg = [P.bg[0], P.bg[1], P.bg[2], 1], panel = over(P.panel, bg);
    const low = [];
    ['text', 'hi', 'mid', 'dim'].forEach((k) => { if (P[k]) [['background', bg], ['panel', panel]].forEach((b) => { const x = ratio(over(P[k], b[1]), b[1]); if (x < 4.5) low.push('text colour "' + k + '" on ' + b[0] + ' is ' + x.toFixed(1) + ':1 (needs 4.5:1)'); }); });
    ['work', 'wait', 'ask', 'done', 'fail', 'idle', 'ended'].forEach((k) => { if (P[k]) [['background', bg], ['panel', panel]].forEach((b) => { const x = ratio(P[k], b[1]); if (x < 3) low.push('state colour "' + k + '" on ' + b[0] + ' is ' + x.toFixed(1) + ':1 (needs 3:1)'); }); });
    if (low.length) { r.tags.push('low-contrast'); low.forEach((m) => warn.push('contrast: ' + m)); } else r.info.push('Text contrast ' + Math.min.apply(null, ['text', 'hi', 'mid', 'dim'].map((k) => ratio(over(P[k], bg), bg))).toFixed(1) + ':1 minimum');
    const st = C.states.map((k) => (k === 'done' ? 'done' : k)), alike = [];
    for (let a = 0; a < st.length; a++) for (let b = a + 1; b < st.length; b++) { const x = P[st[a]], y = P[st[b]]; if (x && y && ratio(x, y) < 1.5 && dist(x, y) < 60) alike.push(st[a] + ' and ' + st[b] + ' look alike (' + ratio(x, y).toFixed(1) + ':1 apart)'); }
    alike.forEach((m) => warn.push('states: ' + m));
  }

  r.meta = { name: j.name || '', author: j.author || '', version: j.version || 0, contract: j.contract || 0, mode: j.mode === 'light' ? 'light' : 'dark', hasTemplates: r.meta.hasTemplates,
    swatches: ['bg', 'work', 'wait', 'done'].map((k) => eff[k]) };
  r.ok = err.length === 0;
  return r;
}

module.exports = { checkTheme, parseColor, ratio };

if (require.main === module) {
  const arg = process.argv[2];
  if (!arg) { console.error('Usage: node theme-check.js <theme id or folder>'); process.exit(2); }
  const dir = fs.existsSync(arg) && fs.statSync(arg).isDirectory() ? arg : path.join(__dirname, 'themes', arg);
  if (!fs.existsSync(path.join(dir, 'theme.json'))) { console.error('No theme.json in ' + dir); process.exit(2); }
  const r = checkTheme(dir);
  r.errors.forEach((m) => console.log('ERROR  ' + m));
  r.warnings.forEach((m) => console.log('WARN   ' + m));
  r.info.forEach((m) => console.log('PASS   ' + m));
  console.log(r.ok ? (r.warnings.length ? 'OK with ' + r.warnings.length + ' warning(s)' : 'OK') : 'FAILED with ' + r.errors.length + ' error(s)');
  process.exit(r.ok ? 0 : 1);
}
