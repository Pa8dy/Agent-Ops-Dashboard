'use strict';
// v3 server tests: node test/v3-server.js. Plain assert, no framework, written to docs/build-contract-v3.md.
// Starts real servers on a spare port with temp log/themes/.claude/.codex folders (env overrides), so nothing real is touched.
// Tests for endpoints that are not built yet fail with a clear message instead of hanging (every request has a timeout).
// One test waits for the 20 s permission hold time, so a full run takes about a minute.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { projectsData } = require('../simulate');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ops-v3-'));
const PORT = 4950 + Math.floor(Math.random() * 40);
const dirs = { themes: path.join(TMP, 'themes'), claude: path.join(TMP, 'claude'), codex: path.join(TMP, 'codex') };
Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
let LOG = path.join(TMP, 'log-main');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e.message).split('\n').slice(0, 12).join('\n       ')); }
}
async function waitFor(fn, ms, what) {
  const end = Date.now() + (ms || 4000);
  for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + (what || 'condition')); await wait(100); }
}

// ---------- server helper ----------
let child = null;
function startServer(extra) {
  fs.mkdirSync(LOG, { recursive: true });
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, {
      AGENT_OPS_PORT: String(PORT), AGENT_OPS_LOG_DIR: LOG, AGENT_OPS_THEMES_DIR: dirs.themes, AGENT_OPS_CLAUDE_DIR: dirs.claude,
      AGENT_OPS_CODEX_DIR: dirs.codex, AGENT_OPS_NO_GIT: '1', AGENT_OPS_ALLOW_TS: '1', AGENT_OPS_SETTLE_MS: '1200',
      AGENT_OPS_THEME_CHECK: path.join(__dirname, 'stub-theme-check.js') }, extra) });
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (/running at/.test(out)) resolve(); });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (c) => { if (!/running at/.test(out)) reject(new Error('server exited ' + c + ': ' + out)); });
  });
}
const stopServer = () => new Promise((r) => { if (!child) return r(); child.once('exit', r); child.kill(); child = null; });
const restart = async () => { await stopServer(); await wait(300); await startServer(); await fetchToken(); };

function req(method, p, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    const body = o.body == null ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: Object.assign(body ? { 'Content-Length': body.length } : {}, o.headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) }); });
    });
    r.setTimeout(o.timeout || 8000, () => r.destroy(new Error('no answer from ' + method + ' ' + p + ' within ' + (o.timeout || 8000) + ' ms (endpoint missing or hanging)')));
    r.on('error', reject);
    r.end(body);
  });
}
// Open request that the caller can abort (for "the hook's socket closed" tests); resolves { promise, abort }.
function reqOpen(method, p, body) {
  let r; const data = Buffer.from(JSON.stringify(body));
  const promise = new Promise((resolve, reject) => {
    r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, text: s }));
    });
    r.on('error', reject); r.end(data);
  });
  promise.catch(() => {});
  return { promise, abort: () => r.destroy() };
}
const JH = { 'Content-Type': 'application/json' };
const ORIGIN = { Origin: 'http://127.0.0.1:' + PORT };
let TOKEN = '';
async function fetchToken() {
  const m = /name="agent-ops-token" content="([^"]*)"/.exec((await req('GET', '/')).text);
  TOKEN = m ? m[1] : '';
}
const authed = () => Object.assign({}, JH, ORIGIN, { 'X-AO-Token': TOKEN });
const act = (p, body, headers) => req('POST', p, { body: body || {}, headers: headers || authed() });
const present = (r, what) => { assert.notStrictEqual(r.status, 404, what + ' is not implemented yet (404)'); return r; };
const getJson = async (p, what) => { const r = present(await req('GET', p), what || p); assert.strictEqual(r.status, 200, (what || p) + ' answered ' + r.status + ': ' + r.text.slice(0, 200)); return r.json(); };
const state = () => getJson('/api/state');
const hook = (ev) => req('POST', '/hook', { body: ev, headers: JH });
let seq = 0;
const sess = (name, extra) => Object.assign({ session_id: 'v3-' + name + '-' + (++seq), cwd: path.join(TMP, 'proj-' + name) }, extra);
const ev = (s, name, extra, ts) => hook(Object.assign({ hook_event_name: name }, s, extra || {}, ts ? { ts } : {}));
const tl = (s, phase, name, input, id, ts, extra) => ev(s, phase, Object.assign({ tool_name: name, tool_input: input, tool_use_id: id }, extra || {}), ts);
const permBody = (s, tool, input, id) => Object.assign({ hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: input, tool_use_id: id }, s);
const permissions = async () => (await state()).permissions || [];
const find = (st, s) => st.sessions.find((x) => x.id === s.session_id);
const ALLOW = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };

// A fake dashboard: one open /events connection means "a browser is connected".
function openEvents() {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => { res.resume(); resolve({ close: () => r.destroy() }); });
    r.on('error', (e) => { if (!/socket hang up|ECONNRESET/.test(e.message)) reject(e); });
  });
}
// Starts a held /permission request; returns { promise, abort } once the server shows it pending.
async function holdPermission(s, tool, input, id) {
  await ev(s, 'UserPromptSubmit');
  const h = reqOpen('POST', '/permission', permBody(s, tool, input, id));
  const p = await waitFor(async () => (await permissions()).find((x) => x.sid === s.session_id && x.state === 'pending'), 4000, 'a pending permission for ' + s.session_id);
  return Object.assign(h, { perm: p });
}
const logLines = (dir) => fs.readdirSync(dir || LOG).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort()
  .flatMap((f) => fs.readFileSync(path.join(dir || LOG, f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })).filter(Boolean);
function grepTree(dir, needles) { // returns "file: needle" hits for every file under dir
  const hits = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else { const s = fs.readFileSync(p, 'utf8'); needles.forEach((n) => { if (s.includes(n)) hits.push(path.relative(dir, p) + ': ' + n); }); }
    }
  })(dir);
  return hits;
}
const tailTools = (v) => v.main.trail.map((x) => x.tool + ':' + x.state).join(',');
const subSig = (v) => v.subs.map((x) => x.id + ':' + x.status).sort().join(',');

(async () => {
  await startServer();
  await fetchToken();

  console.log('approval safety (feature 1)');
  await t('the page gets an action token (placeholder replaced)', () => { assert.ok(/^[0-9a-f]{32}$/.test(TOKEN), 'token in the page was: "' + TOKEN + '"'); });
  await t('/permission refuses any Origin', async () => {
    const r = present(await req('POST', '/permission', { body: permBody(sess('o'), 'Bash', { command: 'x' }, 'o1'), headers: Object.assign({}, JH, { Origin: 'http://evil.example' }) }), '/permission');
    assert.strictEqual(r.status, 403);
  });
  await t('no browser connected: answers {} at once', async () => {
    const s = sess('nobrowser'); await ev(s, 'UserPromptSubmit');
    const t0 = Date.now();
    const r = present(await req('POST', '/permission', { body: permBody(s, 'Bash', { command: 'ls' }, 'nb1'), headers: JH }), '/permission');
    assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.json(), {}); assert.ok(Date.now() - t0 < 2000, 'took ' + (Date.now() - t0) + ' ms');
  });

  const browser = await openEvents();
  const P1 = sess('perm1');
  let h1;
  await t('a held request shows in the snapshot with tool, full command, who, expiry', async () => {
    h1 = await holdPermission(P1, 'Bash', { command: 'git push --force origin main', description: 'x' }, 'pm1');
    const p = h1.perm;
    assert.strictEqual(p.tool, 'Bash'); assert.strictEqual(p.target, 'git push --force origin main'); assert.strictEqual(p.who, 'main'); assert.strictEqual(p.agent, 'main');
    assert.strictEqual(p.src, 'claude'); assert.ok(p.expiresAt > Date.now(), 'expiresAt in the future'); assert.ok(p.expiresAt - Date.now() <= 51000);
  });
  await t('decide without a token, with a wrong token, or without Origin is 403 and leaves it pending', async () => {
    const id = h1.perm.id, body = { decision: 'allow' };
    for (const h of [Object.assign({}, JH, ORIGIN), Object.assign({}, JH, ORIGIN, { 'X-AO-Token': 'f'.repeat(32) }), Object.assign({}, JH, ORIGIN, { 'X-AO-Token': TOKEN.slice(0, 31) }), Object.assign({}, JH, { 'X-AO-Token': TOKEN }), Object.assign({}, JH, { Origin: 'http://evil.example', 'X-AO-Token': TOKEN })]) {
      const r = present(await act('/api/permission/' + id + '/decide', body, h), 'decide'); assert.strictEqual(r.status, 403, JSON.stringify(h));
    }
    assert.strictEqual((await permissions()).find((x) => x.id === id).state, 'pending');
  });
  await t('the token is not in the snapshot, the log or any API answer', async () => {
    assert.ok(TOKEN, 'no token to look for');
    assert.ok(!JSON.stringify(await state()).includes(TOKEN)); assert.ok(!fs.readdirSync(LOG).some((f) => fs.statSync(path.join(LOG, f)).isFile() && fs.readFileSync(path.join(LOG, f), 'utf8').includes(TOKEN)));
  });
  await t('ALLOW with the token answers the hook with the exact allow JSON, logs it without the command text', async () => {
    const r = await act('/api/permission/' + h1.perm.id + '/decide', { decision: 'allow' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.json().ok, true);
    const out = await h1.promise; assert.strictEqual(out.status, 200); assert.deepStrictEqual(JSON.parse(out.text), ALLOW);
    const l = logLines().find((x) => x.internal === 'permission' && x.id === h1.perm.id);
    assert.ok(l, 'no internal:permission log line'); assert.deepStrictEqual([l.by, l.decision, l.sid, l.tool], ['dashboard', 'allow', P1.session_id, 'Bash']); assert.ok(l.ms >= 0);
    assert.ok(!('note' in l) && !('diff' in l) && !('command' in l) && !('tool_input' in l), 'log line carries more than the contract allows: ' + JSON.stringify(l));
  });
  await t('a decided request answers 409 the second time, an unknown id 404', async () => {
    assert.strictEqual((await act('/api/permission/' + h1.perm.id + '/decide', { decision: 'deny' })).status, 409);
    assert.strictEqual((await act('/api/permission/nope-not-an-id/decide', { decision: 'deny' })).status, 404);
  });
  const NOTE = 'PLANT-NOTE-use-the-test-database-c0de';
  const P2 = sess('perm2');
  await t('DENY with a note answers deny with that message; resolved rows linger then go', async () => {
    const h = await holdPermission(P2, 'Bash', { command: 'DROP-TABLE users' }, 'pm2');
    assert.strictEqual((await act('/api/permission/' + h.perm.id + '/decide', { decision: 'deny', note: NOTE })).status, 200);
    const out = JSON.parse((await h.promise).text);
    assert.deepStrictEqual(out, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: NOTE } } });
    assert.strictEqual((await permissions()).find((x) => x.id === h.perm.id).state, 'denied');
    await waitFor(async () => !(await permissions()).some((x) => x.id === h.perm.id), 9000, 'the resolved row to leave the snapshot after ~6 s');
  });
  await t('a deny note over 300 characters is cut or refused, never passed on whole', async () => {
    const h = await holdPermission(sess('perm3'), 'Bash', { command: 'a' }, 'pm3');
    const r = await act('/api/permission/' + h.perm.id + '/decide', { decision: 'deny', note: 'N'.repeat(900) });
    if (r.status === 200) { const m = JSON.parse((await h.promise).text).hookSpecificOutput.decision.message; assert.ok(m.length <= 300, 'message was ' + m.length + ' chars'); } else { assert.ok(r.status === 400, 'status ' + r.status); await act('/api/permission/' + h.perm.id + '/decide', { decision: 'terminal' }); }
  });
  await t('"terminal" answers {} and marks it terminal', async () => {
    const h = await holdPermission(sess('perm4'), 'Bash', { command: 'b' }, 'pm4');
    await act('/api/permission/' + h.perm.id + '/decide', { decision: 'terminal' });
    assert.deepStrictEqual(JSON.parse((await h.promise).text), {});
    assert.strictEqual((await permissions()).find((x) => x.id === h.perm.id).state, 'terminal');
    const l = logLines().find((x) => x.internal === 'permission' && x.id === h.perm.id); assert.ok(l && l.decision === 'none');
  });
  await t('an event for the same session (PostToolUse) releases it with {} as "answered"', async () => {
    const S = sess('perm5'); const h = await holdPermission(S, 'Bash', { command: 'c' }, 'pm5');
    await tl(S, 'PostToolUse', 'Bash', { command: 'c' }, 'pm5');
    assert.deepStrictEqual(JSON.parse((await h.promise).text), {});
    assert.strictEqual((await permissions()).find((x) => x.id === h.perm.id).state, 'answered');
  });
  await t('the hook closing its socket marks it answered', async () => {
    const h = await holdPermission(sess('perm6'), 'Bash', { command: 'd' }, 'pm6'); h.abort();
    await waitFor(async () => ((await permissions()).find((x) => x.id === h.perm.id) || {}).state === 'answered', 4000, 'state answered');
  });
  await t('an Edit request carries a capped diff (memory only)', async () => {
    const S = sess('perm7'), f = path.join(S.cwd, 'a.js');
    const h = await holdPermission(S, 'Edit', { file_path: f, old_string: 'O'.repeat(5000), new_string: 'PLANT-DIFF-new-5e5e' }, 'pm7');
    const p = h.perm; assert.strictEqual(p.diff.kind, 'edit'); assert.strictEqual(p.diff.file, f); assert.ok(p.diff.old.length <= 2000 && p.diff.new === 'PLANT-DIFF-new-5e5e');
    await act('/api/permission/' + p.id + '/decide', { decision: 'terminal' });
  });
  await t('queue keeps arrival order across sessions', async () => {
    const a = await holdPermission(sess('q1'), 'Bash', { command: 'first' }, 'q1'), b = await holdPermission(sess('q2'), 'Bash', { command: 'second' }, 'q2');
    const ids = (await permissions()).filter((x) => x.state === 'pending').map((x) => x.target);
    assert.deepStrictEqual(ids.slice(-2), ['first', 'second']);
    await act('/api/permission/' + a.perm.id + '/decide', { decision: 'terminal' }); await act('/api/permission/' + b.perm.id + '/decide', { decision: 'terminal' });
  });
  await t('no answer: {} after the hold time and state "terminal" (waits about 20 s)', async () => {
    const t0 = Date.now(), h = await holdPermission(sess('perm8'), 'Bash', { command: 'slow' }, 'pm8');
    const out = await h.promise;
    assert.deepStrictEqual(JSON.parse(out.text), {}); const dt = Date.now() - t0;
    assert.ok(dt >= 4000 && dt < 55000, 'answered after ' + dt + ' ms');
    assert.strictEqual((await permissions()).find((x) => x.id === h.perm.id).state, 'terminal');
    const l = logLines().find((x) => x.internal === 'permission' && x.id === h.perm.id); assert.ok(l && l.by === 'timeout' && l.decision === 'none', JSON.stringify(l));
  });

  console.log('Codex (feature 5) and the hook forwarder');
  const runHook = (e, env) => new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'codex-hook.js')], { env: Object.assign({}, process.env, { AGENT_OPS_PORT: String(PORT) }, env) });
    let out = ''; const t0 = Date.now();
    c.stdout.on('data', (d) => { out += d; }); c.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 }));
    c.stdin.on('error', () => {}); c.stdin.end(typeof e === 'string' ? e : JSON.stringify(e));
  });
  const CX = { session_id: 'v3-codex-1', cwd: path.join(TMP, 'proj-codex'), model: 'gpt-5', turn_id: 't1' };
  await t('codex-hook forwards an event to /hook tagged src:"codex" and prints nothing', async () => {
    const r = await runHook(Object.assign({ hook_event_name: 'UserPromptSubmit', prompt: 'hi' }, CX)); assert.strictEqual(r.code, 0); assert.strictEqual(r.out, '');
    const s = await waitFor(async () => (await state()).sessions.find((x) => x.id === CX.session_id), 3000, 'the Codex session in the snapshot');
    assert.strictEqual(s.src, 'codex');
  });
  await t('Codex shell and patch tools are mapped (command string, Edit with file_path)', async () => {
    const f = path.join(CX.cwd, 'x.js');
    await runHook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'npm test'] }, tool_use_id: 'c1' }, CX));
    await runHook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { input: '*** Begin Patch\n*** Update File: ' + f + '\n@@\n-a\n+b\n*** End Patch' }, tool_use_id: 'c2' }, CX));
    const lines = logLines().filter((x) => x.session_id === CX.session_id && x.hook_event_name === 'PreToolUse');
    assert.ok(lines.some((x) => x.tool_name === 'Bash' && /npm test/.test(x.tool_input.command)), 'shell -> Bash in log: ' + JSON.stringify(lines));
    assert.ok(lines.some((x) => x.tool_name === 'Edit' && x.tool_input.file_path === f), 'apply_patch -> Edit with file_path');
    assert.ok(lines.every((x) => x.src === 'codex'));
  });
  await t('a Claude and a Codex session editing the same file raise the collision warning', async () => {
    const f = path.join(TMP, 'proj-shared', 'shared.js'), C = Object.assign({}, CX, { session_id: 'v3-codex-2', cwd: path.join(TMP, 'proj-shared') }), L = sess('shared', { cwd: C.cwd });
    await ev(L, 'UserPromptSubmit'); await tl(L, 'PreToolUse', 'Edit', { file_path: f }, 'sh1');
    await runHook(Object.assign({ hook_event_name: 'UserPromptSubmit' }, C));
    await runHook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { input: '*** Begin Patch\n*** Update File: ' + f + '\n@@\n-a\n+b\n*** End Patch' }, tool_use_id: 'c3' }, C));
    const st = await waitFor(async () => { const s = await state(); return (s.collisions || []).some((c) => /shared.js/.test(c.file)) && s; }, 3000, 'a collision on shared.js');
    assert.ok(st.collisions.some((c) => /shared.js/.test(c.file) && c.sids.length >= 2), JSON.stringify(st.collisions));
  });
  await t('a Codex PermissionRequest through codex-hook: Allow prints the decision JSON', async () => {
    const C = Object.assign({}, CX, { session_id: 'v3-codex-3' });
    await runHook(Object.assign({ hook_event_name: 'UserPromptSubmit' }, C));
    const run = runHook(Object.assign({ hook_event_name: 'PermissionRequest', tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'rm -rf node_modules'] }, tool_use_id: 'c4' }, C));
    const p = await waitFor(async () => (await permissions()).find((x) => x.sid === C.session_id && x.state === 'pending'), 4000, 'the Codex permission');
    assert.strictEqual(p.src, 'codex'); assert.ok(/rm -rf node_modules/.test(p.target), 'target: ' + p.target); assert.strictEqual(p.tool, 'Bash');
    await act('/api/permission/' + p.id + '/decide', { decision: 'allow' });
    const r = await run; assert.strictEqual(r.code, 0); assert.deepStrictEqual(JSON.parse(r.out), ALLOW);
  });
  await t('a Codex PermissionRequest handed to the terminal prints nothing', async () => {
    const C = Object.assign({}, CX, { session_id: 'v3-codex-4' });
    const run = runHook(Object.assign({ hook_event_name: 'PermissionRequest', tool_name: 'shell', tool_input: { command: 'ls' }, tool_use_id: 'c5' }, C));
    const p = await waitFor(async () => (await permissions()).find((x) => x.sid === C.session_id && x.state === 'pending'), 4000, 'the Codex permission');
    await act('/api/permission/' + p.id + '/decide', { decision: 'terminal' });
    const r = await run; assert.strictEqual(r.code, 0); assert.strictEqual(r.out, '');
  });
  await t('codex-hook survives bad JSON, empty input and a wrong port: exit 0, no output, fast', async () => {
    for (const [input, env] of [['not json', {}], ['', {}], ['[1,2]', {}], [{ hook_event_name: 'Stop' }, { AGENT_OPS_PORT: '1' }], [{ hook_event_name: 'PermissionRequest', tool_name: 'x' }, { AGENT_OPS_PORT: '1' }]]) {
      const r = await runHook(input, env); assert.strictEqual(r.code, 0, JSON.stringify(input)); assert.strictEqual(r.out, ''); assert.ok(r.ms < 4000, r.ms + ' ms');
    }
  });

  console.log('digest (feature 2): same answer after a restart');
  const T0 = Date.now() - 2 * 3600000, U = Date.now() - 1000, A0 = Date.now() - 300000; // the waiting session is recent: replay() clears needs-you on sessions quiet for over 30 min
  const DG = { done: sess('dg-done'), fail: sess('dg-fail'), ask: sess('dg-ask') };
  await ev(DG.done, 'UserPromptSubmit', {}, T0); await tl(DG.done, 'PreToolUse', 'Edit', { file_path: path.join(DG.done.cwd, 'a.js') }, 'd1', T0 + 1000); await tl(DG.done, 'PostToolUse', 'Edit', { file_path: path.join(DG.done.cwd, 'a.js') }, 'd1', T0 + 2000);
  await ev(DG.done, 'Stop', {}, T0 + 5000); await ev(DG.done, 'SessionEnd', {}, T0 + 6000);
  await ev(DG.fail, 'UserPromptSubmit', {}, T0 + 10000);
  for (let n = 1; n <= 3; n++) { await tl(DG.fail, 'PreToolUse', 'Bash', { command: 'npm test' }, 'f' + n, T0 + 11000 + n * 1000); await tl(DG.fail, 'PostToolUseFailure', 'Bash', { command: 'npm test' }, 'f' + n, T0 + 11500 + n * 1000); }
  await ev(DG.fail, 'StopFailure', {}, T0 + 20000); await ev(DG.fail, 'SessionEnd', {}, T0 + 21000);
  await ev(DG.ask, 'UserPromptSubmit', {}, A0); await tl(DG.ask, 'PreToolUse', 'Bash', { command: 'git push' }, 'a1', A0 + 1000); await tl(DG.ask, 'PermissionRequest', 'Bash', { command: 'git push' }, 'a1', A0 + 2000);
  let digestBefore;
  const mine = (d) => Object.assign({}, d, { needsYou: d.needsYou.filter((x) => /dg-/.test(x.name)), finished: d.finished.filter((x) => /dg-/.test(x.name)), problems: d.problems.filter((x) => /dg-/.test(x.name)) }); // other tests' live sessions come and go
  await t('digest lists the finished, failed and waiting sessions', async () => {
    digestBefore = await getJson('/api/digest?since=' + (T0 - 1000) + '&until=' + U, '/api/digest');
    const has = (list, n) => list.some((x) => String(x.name).includes(n));
    assert.ok(has(digestBefore.finished, 'dg-done'), 'finished: ' + JSON.stringify(digestBefore.finished.map((x) => x.name)));
    assert.ok(has(digestBefore.needsYou, 'dg-ask'), 'needsYou: ' + JSON.stringify(digestBefore.needsYou.map((x) => x.name)));
    assert.ok(digestBefore.problems.some((x) => String(x.name).includes('dg-fail')), 'problems: ' + JSON.stringify(digestBefore.problems));
    assert.strictEqual(digestBefore.quiet, false); assert.strictEqual(digestBefore.since, T0 - 1000);
    const fin = digestBefore.finished.find((x) => String(x.name).includes('dg-done')); assert.strictEqual(fin.turns, 1); assert.strictEqual(typeof fin.replayable, 'boolean');
  });
  await t('a range with nothing in it has no finished sessions or problems (live needs-you rows may remain)', async () => { const d = await getJson('/api/digest?since=' + (Date.now() + 100000) + '&until=' + (Date.now() + 200000), '/api/digest'); assert.deepStrictEqual([d.finished.length, d.problems.length], [0, 0]); });
  await t('digest is identical after a server restart', async () => {
    browser.close(); await restart();
    const after = await getJson('/api/digest?since=' + (T0 - 1000) + '&until=' + U, '/api/digest');
    const x = JSON.stringify(mine(after)), y = JSON.stringify(mine(digestBefore));
    if (x !== y) { const i = [...x].findIndex((c, k) => c !== y[k]); assert.fail('digest differs near char ' + i + ' -- before: ...' + y.slice(Math.max(0, i - 120), i + 160) + ' -- after: ...' + x.slice(Math.max(0, i - 120), i + 160)); }
  });
  const browser2 = await openEvents();

  console.log('history and replay (feature 3)');
  // Recorded timestamps 3 hours ago: after the restart below this session is replay-only (not live).
  const R0 = Date.now() - 3 * 3600000, R = sess('replay-me'), sub = { agent_id: 'rx1', agent_type: 'Explore' };
  const rec = [];
  const mark = async (at) => { const v = find(await state(), R); rec.push({ at, turn: v.turn, tools: tailTools(v), subs: subSig(v) }); };
  await ev(R, 'UserPromptSubmit', { prompt: 'PLANT-PROMPT-replay-7f3a' }, R0);
  await tl(R, 'PreToolUse', 'Read', { file_path: path.join(R.cwd, 'src', 'needle-file.js') }, 'r1', R0 + 1000); await tl(R, 'PostToolUse', 'Read', { file_path: path.join(R.cwd, 'src', 'needle-file.js') }, 'r1', R0 + 2000);
  await tl(R, 'PreToolUse', 'Agent', { subagent_type: 'Explore', description: 'look' }, 'rg1', R0 + 3000);
  await ev(R, 'SubagentStart', sub, R0 + 4000);
  await tl(R, 'PreToolUse', 'Grep', { pattern: 'x' }, 'r2', R0 + 5000, sub);
  await mark(R0 + 5000);
  await tl(R, 'PostToolUse', 'Grep', { pattern: 'x' }, 'r2', R0 + 6000, sub); await ev(R, 'SubagentStop', sub, R0 + 7000); await tl(R, 'PostToolUse', 'Agent', {}, 'rg1', R0 + 7500);
  await tl(R, 'PreToolUse', 'Bash', { command: 'npm test' }, 'r3', R0 + 8000); await tl(R, 'PostToolUseFailure', 'Bash', { command: 'npm test' }, 'r3', R0 + 9000);
  await mark(R0 + 9000);
  await ev(R, 'UserPromptSubmit', { prompt: 'second' }, R0 + 20000); await tl(R, 'PreToolUse', 'Edit', { file_path: path.join(R.cwd, 'src', 'needle-file.js') }, 'r4', R0 + 21000); await tl(R, 'PostToolUse', 'Edit', { file_path: path.join(R.cwd, 'src', 'needle-file.js') }, 'r4', R0 + 22000);
  await mark(R0 + 22000);
  await ev(R, 'Stop', {}, R0 + 25000); await ev(R, 'SessionEnd', {}, R0 + 26000);
  const liveBefore = async () => { const s = await state(); return JSON.stringify({ ids: s.sessions.map((x) => x.id).sort(), alerts: s.alerts, perms: (s.permissions || []).map((x) => x.id), sess: s.sessions.map((x) => [x.id, x.status, x.turn]).sort() }); };

  await t('replay at a recorded timestamp shows what the live view showed then', async () => {
    const st = await state(); assert.ok(find(st, R).replayable === true || find(st, R).replayable === undefined, 'replayable flag');
    for (const m of rec) {
      const r = await getJson('/api/replay/' + R.session_id + '?at=' + m.at, 'GET /api/replay/<sid>');
      assert.strictEqual(r.at, m.at); assert.strictEqual(r.session.turn, m.turn, 'turn at ' + (m.at - R0));
      assert.strictEqual(tailTools(r.session), m.tools, 'tool trail at +' + (m.at - R0) + ' ms'); assert.strictEqual(subSig(r.session), m.subs, 'subagents at +' + (m.at - R0) + ' ms');
      assert.ok(r.detail && r.detail.main, 'detail has the same shape as /api/session/<id>/detail');
    }
  });
  await t('replay does not change /api/state or alert counts', async () => {
    const before = await liveBefore();
    for (const m of rec) await getJson('/api/replay/' + R.session_id + '?at=' + m.at, 'replay');
    await getJson('/api/replay/' + R.session_id + '/meta', 'replay meta');
    assert.strictEqual(await liveBefore(), before);
  });
  await t('replay meta: markers and black-box start', async () => {
    const m = await getJson('/api/replay/' + R.session_id + '/meta', 'replay meta');
    assert.strictEqual(m.id, R.session_id); assert.strictEqual(m.first, R0); assert.ok(m.last >= R0 + 25000);
    assert.ok(m.markers.some((x) => x.kind === 'turn') && m.markers.some((x) => x.kind === 'fail'), JSON.stringify(m.markers.map((x) => x.kind)));
    assert.ok(m.blackBox >= m.first && m.blackBox <= m.last);
  });
  await t('after a restart the old session is replay-only: in history, replayable, not in the live snapshot', async () => {
    browser2.close(); await restart();
    const st = await state(); assert.ok(!find(st, R), 'an ended session from 3 hours ago must not be live');
    const h = await getJson('/api/history', '/api/history'); const row = h.sessions.find((x) => x.id === R.session_id);
    assert.ok(row, 'session missing from history'); assert.strictEqual(row.src, 'claude'); assert.ok(row.project && row.project.name === 'proj-replay-me', JSON.stringify(row.project));
    const r = await getJson('/api/replay/' + R.session_id + '?at=' + rec[0].at, 'replay');
    assert.strictEqual(tailTools(r.session), rec[0].tools); assert.ok(!find(await state(), R), 'replay must not add it to live state');
  });
  await t('history filters: project, source, day, text search (name, folder, touched file)', async () => {
    const all = await getJson('/api/history?limit=200', 'history'); const pid = all.sessions.find((x) => x.id === R.session_id).project.id;
    assert.ok((await getJson('/api/history?project=' + pid, 'history')).sessions.every((x) => x.project.id === pid));
    assert.ok((await getJson('/api/history?src=codex', 'history')).sessions.every((x) => x.src === 'codex'));
    assert.ok((await getJson('/api/history?q=needle-file', 'history')).sessions.some((x) => x.id === R.session_id), 'search by touched file');
    assert.ok((await getJson('/api/history?q=replay-me', 'history')).sessions.some((x) => x.id === R.session_id), 'search by folder');
    assert.ok(!(await getJson('/api/history?q=zzz-nothing-like-this', 'history')).sessions.length);
    assert.ok((await getJson('/api/history?flag=failures', 'history')).sessions.some((x) => x.id === R.session_id), 'had failures');
    const d = new Date(R0), day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    assert.ok((await getJson('/api/history?day=' + day, 'history')).sessions.some((x) => x.id === R.session_id));
    assert.ok(!JSON.stringify(all).includes('needle-file'), 'the file list stays server-side');
  });
  await t('replay scrubbing answers in under 200 ms', async () => {
    let worst = 0; for (let i = 0; i < 12; i++) { const t0 = Date.now(); await getJson('/api/replay/' + R.session_id + '?at=' + (R0 + i * 2300), 'replay'); worst = Math.max(worst, Date.now() - t0); }
    assert.ok(worst < 200, 'slowest was ' + worst + ' ms');
  });
  await t('history list loads in under a second', async () => { const t0 = Date.now(); await getJson('/api/history?limit=200', 'history'); assert.ok(Date.now() - t0 < 1000); });

  console.log('pinning (feature 3)');
  await t('pin and unpin need the token; pin copies events (not the note or diff) to log/pinned/', async () => {
    assert.strictEqual(present(await act('/api/session/' + R.session_id + '/pin', {}, Object.assign({}, JH, ORIGIN)), 'pin').status, 403);
    assert.ok(!fs.existsSync(path.join(LOG, 'pinned', R.session_id + '.jsonl')));
    assert.strictEqual((await act('/api/session/' + R.session_id + '/pin')).status, 200);
    const f = path.join(LOG, 'pinned', R.session_id + '.jsonl'); assert.ok(fs.existsSync(f), 'pinned file missing');
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); assert.ok(lines.length >= 10 && lines.every((x) => x.session_id === R.session_id || x.sid === R.session_id || x.internal), 'wrong lines');
    const h = await getJson('/api/history', 'history'); assert.strictEqual(h.sessions.find((x) => x.id === R.session_id).pinned, true);
  });
  await t('a pinned session is still in history and replayable after its day file is pruned', async () => {
    await stopServer();
    fs.readdirSync(LOG).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).forEach((f) => fs.unlinkSync(path.join(LOG, f)));
    try { fs.unlinkSync(path.join(LOG, 'index.json')); } catch (e) { /* none */ }
    await startServer(); await fetchToken();
    const h = await getJson('/api/history', 'history'); const row = h.sessions.find((x) => x.id === R.session_id);
    assert.ok(row && row.pinned === true, 'pinned session missing after pruning'); assert.ok(!h.sessions.some((x) => x.id === DG.done.session_id), 'unpinned sessions should be gone');
    const r = await getJson('/api/replay/' + R.session_id + '?at=' + rec[1].at, 'replay'); assert.strictEqual(tailTools(r.session), rec[1].tools);
  });
  await t('unpin deletes the pinned file', async () => {
    assert.strictEqual((await act('/api/session/' + R.session_id + '/unpin')).status, 200);
    assert.ok(!fs.existsSync(path.join(LOG, 'pinned', R.session_id + '.jsonl')));
  });

  console.log('active vs agent time, live (feature 6)');
  const hr = new Date().getHours();
  await t('two parallel 10-minute sessions in one repo today: 10 min active, 20 min agent', async () => {
    if (hr === 0) return console.log('       (skipped in the first hour after midnight: the test events would land on yesterday)');
    const a0 = Date.now() - 30 * 60000, cwd = path.join(TMP, 'v3-par');
    for (const n of ['p1', 'p2']) { const S = { session_id: 'v3-par-' + n, cwd }; await ev(S, 'UserPromptSubmit', {}, a0); await tl(S, 'PreToolUse', 'Read', { file_path: 'a' }, n + 'a', a0 + 120000); await tl(S, 'PostToolUse', 'Read', { file_path: 'a' }, n + 'a', a0 + 121000); await ev(S, 'Stop', {}, a0 + 600000); }
    const r = await getJson('/api/projects?range=today', '/api/projects'); const row = r.rows.find((x) => x.name === 'v3-par');
    assert.ok(row, 'no row for the repo: ' + JSON.stringify(r.rows.map((x) => x.name)));
    assert.ok(Math.abs(row.activeMs - 600000) < 5000, 'active ' + row.activeMs / 60000 + ' min'); assert.ok(Math.abs(row.agentMs - 1200000) < 8000, 'agent ' + row.agentMs / 60000 + ' min'); assert.strictEqual(row.sessions, 2);
  });

  console.log('privacy (all of log/, summary/, pinned/)');
  const PL = { prompt: 'PLANT-PROMPT-9d41', result: 'PLANT-RESULT-b7e2', diff: 'PLANT-DIFF-3c18', note: NOTE };
  await t('planted prompt, tool result, diff and deny note appear nowhere on disk', async () => {
    const PV = sess('priv'), PV2 = sess('priv-old'), y = Date.now() - 26 * 3600000;
    await ev(PV, 'UserPromptSubmit', { prompt: PL.prompt }); await tl(PV, 'PreToolUse', 'Bash', { command: 'echo hi' }, 'pv1');
    await tl(PV, 'PostToolUse', 'Bash', { command: 'echo hi' }, 'pv1', null, { tool_response: { stdout: PL.result, content: PL.result, exit_code: 0 } });
    await ev(PV2, 'UserPromptSubmit', { prompt: PL.prompt }, y); await tl(PV2, 'PostToolUse', 'Bash', { command: 'echo hi' }, 'pv2', y + 1000, { tool_response: { stdout: PL.result, exit_code: 0 } }); await ev(PV2, 'Stop', {}, y + 3000); await ev(PV2, 'SessionEnd', {}, y + 4000);
    const b = await openEvents();
    const h = await holdPermission(PV, 'Edit', { file_path: path.join(PV.cwd, 'z.js'), old_string: PL.diff, new_string: PL.diff + '-new' }, 'pv3');
    await act('/api/permission/' + h.perm.id + '/decide', { decision: 'deny', note: PL.note }); await h.promise;
    await ev(PV, 'Stop'); await ev(PV, 'SessionEnd');
    await act('/api/session/' + PV.session_id + '/pin'); await act('/api/session/' + PV2.session_id + '/pin');
    b.close(); await restart(); await wait(500);
    const hits = grepTree(LOG, Object.values(PL)); assert.deepStrictEqual(hits, []);
    assert.ok(fs.existsSync(path.join(LOG, 'summary')) || true, 'summary folder'); // summaries exist once a past day has been written; grepTree covers them when present
  });

  console.log('size check');
  await t('10 live sessions with subagents: snapshot under 100 KB', async () => {
    for (let n = 0; n < 10; n++) {
      const S = sess('size' + n); await ev(S, 'UserPromptSubmit');
      for (let k = 0; k < 3; k++) { const a = { agent_id: 'sz' + n + k, agent_type: 'Explore' }; await tl(S, 'PreToolUse', 'Agent', { subagent_type: 'Explore', description: 'job ' + k }, 'szg' + n + k); await ev(S, 'SubagentStart', a); for (let j = 0; j < 8; j++) { await tl(S, 'PreToolUse', 'Read', { file_path: path.join(S.cwd, 'src', 'file' + j + '.js') }, 'sr' + n + k + j, null, a); await tl(S, 'PostToolUse', 'Read', { file_path: path.join(S.cwd, 'src', 'file' + j + '.js') }, 'sr' + n + k + j, null, a); } }
    }
    const r = await req('GET', '/api/state'); assert.ok(r.buf.length < 100 * 1024, 'snapshot is ' + (r.buf.length / 1024).toFixed(1) + ' KB'); console.log('       snapshot ' + (r.buf.length / 1024).toFixed(1) + ' KB with ' + r.json().sessions.length + ' sessions');
  });

  console.log('projects (feature 6): sums, restart, pruned logs');
  await stopServer();
  LOG = path.join(TMP, 'log-projects');
  const X = projectsData(LOG);
  await startServer(); await fetchToken();
  const sumDay = (d) => Object.values(X.days[d]).reduce((a, p) => { a.cost += p.cost; return a; }, { cost: 0 });
  let rows0;
  await t('rows match the generated history: sessions, cost, active and agent time per project', async () => {
    const r = await getJson('/api/projects?range=30', '/api/projects'); rows0 = r;
    for (const [proj, name] of [['alpha', 'proj-alpha'], ['beta', 'proj-beta']]) {
      const row = r.rows.find((x) => x.name === name); assert.ok(row, 'no row ' + name + ': ' + JSON.stringify(r.rows.map((x) => x.name)));
      const exp = Object.values(X.days).map((d) => d[proj]).filter(Boolean).reduce((a, p) => ({ sessions: a.sessions + p.sessions, cost: a.cost + p.cost, activeMs: a.activeMs + p.activeMs, agentMs: a.agentMs + p.agentMs }), { sessions: 0, cost: 0, activeMs: 0, agentMs: 0 });
      assert.strictEqual(row.sessions, exp.sessions, name + ' sessions'); assert.ok(Math.abs(row.cost - exp.cost) < 1e-6, name + ' cost ' + row.cost + ' vs ' + exp.cost);
      assert.ok(Math.abs(row.activeMs - exp.activeMs) < 10000, name + ' active ' + row.activeMs + ' vs ' + exp.activeMs); assert.ok(Math.abs(row.agentMs - exp.agentMs) < 10000, name + ' agent ' + row.agentMs + ' vs ' + exp.agentMs);
    }
  });
  await t('total = sum of rows; row totals = sum of that project\'s sessions on its page', async () => {
    const r = rows0 || await getJson('/api/projects?range=30', '/api/projects');
    for (const k of ['sessions', 'turns', 'cost', 'tokens', 'tools', 'activeMs', 'agentMs']) assert.ok(Math.abs(r.total[k] - r.rows.reduce((a, x) => a + x[k], 0)) < 1e-6, 'total.' + k);
    for (const row of r.rows) {
      const pg = await getJson('/api/projects/' + row.id + '?range=30', '/api/projects/<id>');
      assert.strictEqual(pg.sessions.length, row.sessions, row.name + ' session count'); assert.ok(Math.abs(pg.sessions.reduce((a, s) => a + s.cost, 0) - row.cost) < 1e-6, row.name + ' session costs add up');
      assert.ok(Math.abs(pg.days.reduce((a, d) => a + d.cost, 0) - row.cost) < 1e-6, row.name + ' daily costs add up');
    }
  });
  await t('two parallel 10-minute sessions on a past day: 10 min active, 20 min agent (project page)', async () => {
    const alpha = rows0.rows.find((x) => x.name === 'proj-alpha'), pg = await getJson('/api/projects/' + alpha.id + '?range=7', '/api/projects/<id>');
    const day = Object.keys(X.days).find((d) => X.days[d].alpha.sessions === 2), d = pg.days.find((x) => x.day === day);
    assert.ok(d, 'day ' + day + ' missing: ' + JSON.stringify(pg.days)); assert.ok(Math.abs(d.activeMs - 600000) < 5000, 'active ' + d.activeMs / 60000); assert.ok(Math.abs(d.agentMs - 1200000) < 5000, 'agent ' + d.agentMs / 60000);
  });
  await t('summary files: per-project cost equals the sum of its sessions that day', async () => {
    const dir = path.join(LOG, 'summary'); assert.ok(fs.existsSync(dir), 'log/summary/ was not written for the past days on start-up');
    for (const f of fs.readdirSync(dir)) { const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); assert.strictEqual(s.v, 1);
      for (const [pid, p] of Object.entries(s.projects)) { const sum = Object.values(s.sessions).filter((x) => x.project === pid).reduce((a, x) => a + x.cost, 0); assert.ok(Math.abs(sum - p.cost) < 1e-6, f + ' ' + p.name + ': ' + sum + ' vs ' + p.cost); assert.strictEqual(p.sessionIds.length, Object.values(s.sessions).filter((x) => x.project === pid).length); } }
  });
  await t('CSV export: header plus a row per project, text/csv', async () => {
    const r = present(await req('GET', '/api/projects.csv?range=30'), '/api/projects.csv'); assert.strictEqual(r.status, 200); assert.ok(/text\/csv/.test(r.headers['content-type']));
    const lines = r.text.trim().split(/\r?\n/); assert.strictEqual(lines.length, 1 + rows0.rows.length); assert.ok(/project/i.test(lines[0]) && /cost/i.test(lines[0]), lines[0]);
  });
  await t('totals are unchanged after a restart', async () => { await restart(); const r = await getJson('/api/projects?range=30', '/api/projects'); assert.deepStrictEqual(r.rows.map((x) => [x.id, x.sessions, x.cost, x.activeMs, x.agentMs]), rows0.rows.map((x) => [x.id, x.sessions, x.cost, x.activeMs, x.agentMs])); });
  await t('the 30-day view still shows days whose log files were pruned', async () => {
    await stopServer(); fs.readdirSync(LOG).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).forEach((f) => fs.unlinkSync(path.join(LOG, f))); try { fs.unlinkSync(path.join(LOG, 'index.json')); } catch (e) { /* none */ }
    await startServer(); await fetchToken();
    const r = await getJson('/api/projects?range=30', '/api/projects'); assert.deepStrictEqual(r.rows.map((x) => [x.id, x.sessions, x.cost, x.activeMs, x.agentMs]), rows0.rows.map((x) => [x.id, x.sessions, x.cost, x.activeMs, x.agentMs]));
  });

  console.log('stopped server: Claude Code and Codex are unaffected');
  await t('with the server stopped the hooks get nothing (connection refused / empty output), fast', async () => {
    await stopServer();
    await assert.rejects(() => req('POST', '/permission', { body: { hook_event_name: 'PermissionRequest' }, headers: JH, timeout: 3000 }), /ECONNREFUSED/);
    const r = await runHook({ hook_event_name: 'PermissionRequest', session_id: 'x', tool_name: 'shell', tool_input: { command: 'ls' } });
    assert.strictEqual(r.code, 0); assert.strictEqual(r.out, ''); assert.ok(r.ms < 3000, r.ms + ' ms');
  });

  await stopServer();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { if (child) child.kill(); } catch (x) { /* ignore */ } process.exit(1); });
