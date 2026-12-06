'use strict';
// Minimal stand-in for theme-check.js so server tests do not depend on the page agent's checker.
// Selected with AGENT_OPS_THEME_CHECK. It rejects scripts, event attributes and remote URLs, like the real one must.
const fs = require('fs');
const path = require('path');
function files(dir, rel, out) {
  rel = rel || ''; out = out || [];
  fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).forEach((d) => {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) files(dir, r, out); else out.push(r);
  });
  return out;
}
exports.checkTheme = function (dir) {
  const r = { ok: true, errors: [], warnings: [], tags: [], meta: {} };
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8')); } catch (e) { r.ok = false; r.errors.push('theme.json is missing or not valid JSON'); return r; }
  if (typeof j.version !== 'number') r.errors.push('theme.json needs a numeric version');
  files(dir).filter((f) => /\.(html|css|svg)$/.test(f)).forEach((f) => {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    if (/<script/i.test(t)) r.errors.push(f + ' contains a <script> tag');
    if (/\son\w+\s*=/i.test(t)) r.errors.push(f + ' contains an event attribute');
    if (/https?:\/\//i.test(t)) r.errors.push(f + ' refers to a remote URL');
  });
  const c = j.colors || {};
  r.meta = { name: j.name, author: j.author, version: j.version, contract: j.contract, mode: j.mode, swatches: [c.bg, c.work, c.wait, c.done].filter(Boolean), hasTemplates: files(dir).some((f) => /^templates\/.*\.html$/.test(f)) };
  r.ok = r.errors.length === 0;
  return r;
};
