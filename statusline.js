'use strict';
// Claude Code status line command for Agent Ops.
// Claude Code pipes session data (including your 5-hour and weekly limit usage) to this script.
// It forwards a copy to the local dashboard and prints a short status line.
// If you already had a status line command, put it in config.json as "statuslineChain"
// and its output will be shown instead, exactly as before.
// Nothing here calls a model, so it costs no tokens.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch (e) { /* defaults */ }
const port = cfg.port || 4777;

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let j = null;
  try { j = JSON.parse(raw); } catch (e) { /* not JSON, still pass it on */ }

  let out = '';
  if (cfg.statuslineChain) {
    try {
      const r = spawnSync(cfg.statuslineChain, { input: raw, shell: true, encoding: 'utf8', timeout: 3000, windowsHide: true });
      out = String(r.stdout || '').replace(/\r?\n$/, '');
    } catch (e) { /* chained command failed, print nothing */ }
  } else if (j) {
    const rl = j.rate_limits || {};
    const pct = (x) => (x && typeof x.used_percentage === 'number' ? Math.round(x.used_percentage) + '%' : '--');
    const cw = j.context_window || {};
    out = '5h ' + pct(rl.five_hour) + '  7d ' + pct(rl.seven_day) + '  ctx ' + (typeof cw.used_percentage === 'number' ? Math.round(cw.used_percentage) + '%' : '--');
  }
  process.stdout.write(out + '\n');

  if (!j) return;
  const body = JSON.stringify(j);
  const req = http.request({ host: '127.0.0.1', port, path: '/statusline', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => { res.resume(); });
  req.setTimeout(400, () => req.destroy());
  req.on('error', () => { /* dashboard not running, ignore */ });
  req.end(body);
});
