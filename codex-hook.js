'use strict';
// Codex command hook: reads one event from stdin, tags it src:"codex" and forwards it to Agent Ops.
// Never blocks or fails Codex: server down, bad JSON or a timeout means exit 0 with no output.
const http = require('http');
const path = require('path');
const fs = require('fs');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch (e) { /* defaults */ }
const port = Number(process.env.AGENT_OPS_PORT) || cfg.port || 4777;
const hold = Math.min(50, Math.max(5, Number(cfg.permissionHoldSeconds) || 20));
const done = () => process.exit(0);
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('error', done);
process.stdin.on('end', () => {
  let ev;
  try { ev = JSON.parse(input); } catch (e) { return done(); }
  if (!ev || typeof ev !== 'object') return done();
  ev.src = 'codex';
  const perm = ev.hook_event_name === 'PermissionRequest' && cfg.permissionApproval !== false;
  const limit = perm ? Math.min(55, hold + 5) * 1000 : 2000;
  const body = JSON.stringify(ev);
  const timer = setTimeout(done, limit + 200);
  const req = http.request({ host: '127.0.0.1', port, path: perm ? '/permission' : '/hook', method: 'POST', timeout: limit,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
    let out = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { if (out.length < 1e6) out += d; });
    res.on('end', () => { clearTimeout(timer); if (perm && out.includes('hookSpecificOutput')) process.stdout.write(out, done); else done(); });
    res.on('error', done);
  });
  req.on('timeout', () => req.destroy());
  req.on('error', done);
  req.end(body);
});
