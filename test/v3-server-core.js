'use strict';
// v3 server tests (SERVER builder): node test/v3-server-core.js
// Real servers on a spare port with temp log/themes/.claude/.codex folders. Never touches the real log or port 4777.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ops-v3-'));
const PORT = 4900 + Math.floor(Math.random() * 90);
const TOKEN = 'testtoken0123456789abcdef01234567';
const dirs = { log: path.join(TMP, 'log'), themes: path.join(TMP, 'themes'), claude: path.join(TMP, 'claude'), codex: path.join(TMP, 'codex') };
Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 8).join('\n       ')); } }

let child = null;
function startServer(cfgOverride) {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, {
      AGENT_OPS_PORT: String(PORT), AGENT_OPS_LOG_DIR: dirs.log, AGENT_OPS_THEMES_DIR: dirs.themes, AGENT_OPS_CLAUDE_DIR: dirs.claude, AGENT_OPS_CODEX_DIR: dirs.codex,
      AGENT_OPS_ALLOW_TS: '1', AGENT_OPS_SETTLE_MS: '1200', AGENT_OPS_NO_GIT: '1', AGENT_OPS_TOKEN: TOKEN, AGENT_OPS_THEME_CHECK: path.join(__dirname, 'stub-theme-check.js'),
      AGENT_OPS_CFG: JSON.stringify(Object.assign({ permissionHoldSeconds: 5 }, cfgOverride || {})) }) });
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (/running at/.test(out)) resolve(); });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (c) => { if (!/running at/.test(out)) reject(new Error('server exited ' + c + ': ' + out)); });
  });
}
const stopServer = () => new Promise((r) => { if (!child) return r(); child.once('exit', r); child.kill(); child = null; });
function req(method, p, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    const body = o.body == null ? null : Buffer.from(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: Object.assign(body ? { 'Content-Length': body.length } : {}, o.headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) }); });
    });
    r.on('error', reject);
    r.end(body);
  });
}
const AUTH = { Origin: 'http://127.0.0.1:' + PORT, 'X-AO-Token': TOKEN };
const get = async (p) => (await req('GET', p)).json();
const state = () => get('/api/state');
const hook = (ev) => req('POST', '/hook', { body: ev });
const decide = (id, body, headers) => req('POST', '/api/permission/' + id + '/decide', { body, headers: headers || AUTH });
// An SSE client so the server believes a dashboard is open.
function openSse() { return new Promise((resolve) => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => { res.on('data', () => {}); res.on('error', () => {}); resolve({ close: () => r.destroy() }); }); r.on('error', () => {}); }); }
const HOUR = 3600000, MIN = 60000;
const sid = (n) => 'v3-' + n;
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
const permBody = (s, extra) => Object.assign({ session_id: s, cwd: path.join(TMP, 'proj-p'), hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf build && ' + 'x'.repeat(300), description: 'SECRET_DESC' } }, extra);

(async () => {
  await startServer();

  await t('no dashboard connected: /permission answers {} at once', async () => {
    const t0 = Date.now();
    const r = await req('POST', '/permission', { body: permBody(sid('nodash')) });
    assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.json(), {}); assert(Date.now() - t0 < 1500);
  });

  const sse = await openSse();

  await t('/permission refuses any Origin header', async () => {
    const r = await req('POST', '/permission', { body: permBody(sid('o')), headers: { Origin: 'http://evil.example' } });
    assert.strictEqual(r.status, 403);
  });

  await t('allow: panel data has the full command and a diff; ALLOW answers the held hook', async () => {
    const s = sid('allow');
    const held = req('POST', '/permission', { body: permBody(s, { tool_name: 'Edit', tool_input: { file_path: path.join(TMP, 'a.js'), old_string: 'OLD', new_string: 'NEW' } }) });
    await wait(300);
    const st = await state();
    assert.strictEqual(st.permissions.length, 1);
    const p = st.permissions[0];
    assert.strictEqual(p.state, 'pending'); assert.strictEqual(p.tool, 'Edit'); assert.strictEqual(p.who, 'main');
    assert.deepStrictEqual(p.diff, { kind: 'edit', file: path.join(TMP, 'a.js'), old: 'OLD', new: 'NEW' });
    assert(p.expiresAt - p.ts === 5000);
    const d = await decide(p.id, { decision: 'allow' });
    assert.strictEqual(d.status, 200);
    const r = await held;
    assert.deepStrictEqual(r.json(), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    assert.strictEqual((await decide(p.id, { decision: 'deny' })).status, 409);
    assert.strictEqual((await decide('nope1234', { decision: 'deny' })).status, 404);
  });

  await t('deny with a note returns the note as the message; full command is in the snapshot', async () => {
    const held = req('POST', '/permission', { body: permBody(sid('deny')) });
    await wait(300);
    const p = (await state()).permissions.find((x) => x.state === 'pending');
    assert(p.target.length > 300);
    await decide(p.id, { decision: 'deny', note: 'use the test database SECRET_NOTE' });
    const r = (await held).json();
    assert.strictEqual(r.hookSpecificOutput.decision.behavior, 'deny');
    assert.strictEqual(r.hookSpecificOutput.decision.message, 'use the test database SECRET_NOTE');
  });

  await t('no answer: {} after the hold time, state terminal; never an allow', async () => {
    const t0 = Date.now();
    const r = await req('POST', '/permission', { body: permBody(sid('timeout')) });
    assert.deepStrictEqual(r.json(), {}); assert(Date.now() - t0 >= 4800);
    const p = (await state()).permissions.find((x) => x.sid === sid('timeout'));
    assert.strictEqual(p.state, 'terminal');
  });

  await t('terminal button hands the prompt back with {}', async () => {
    const held = req('POST', '/permission', { body: permBody(sid('term')) });
    await wait(300);
    const p = (await state()).permissions.find((x) => x.sid === sid('term') && x.state === 'pending');
    await decide(p.id, { decision: 'terminal' });
    assert.deepStrictEqual((await held).json(), {});
  });

  await t('decide without token, with a wrong token, or without Origin is refused (403)', async () => {
    const held = req('POST', '/permission', { body: permBody(sid('auth')) });
    await wait(300);
    const p = (await state()).permissions.find((x) => x.sid === sid('auth') && x.state === 'pending');
    assert.strictEqual((await decide(p.id, { decision: 'allow' }, { Origin: AUTH.Origin })).status, 403);
    assert.strictEqual((await decide(p.id, { decision: 'allow' }, { Origin: AUTH.Origin, 'X-AO-Token': 'wrong' })).status, 403);
    assert.strictEqual((await decide(p.id, { decision: 'allow' }, { 'X-AO-Token': TOKEN })).status, 403);
    assert.strictEqual((await decide(p.id, { decision: 'allow' }, { Origin: 'http://evil.example', 'X-AO-Token': TOKEN })).status, 403);
    assert.strictEqual((await state()).permissions.find((x) => x.id === p.id).state, 'pending');
    await decide(p.id, { decision: 'terminal' }); await held;
  });

  await t('answered in the terminal: the next tool event for that agent releases the hold with {}', async () => {
    const s = sid('answered');
    const held = req('POST', '/permission', { body: permBody(s) });
    await wait(300);
    await hook({ session_id: s, cwd: path.join(TMP, 'proj-p'), hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
    assert.deepStrictEqual((await held).json(), {});
    assert.strictEqual((await state()).permissions.find((x) => x.sid === s).state, 'answered');
  });

  await t('closing the hook connection marks the request answered', async () => {
    const s = sid('closed');
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/permission', method: 'POST' }, () => {});
    r.on('error', () => {}); r.end(JSON.stringify(permBody(s)));
    await wait(300); r.destroy(); await wait(300);
    assert.strictEqual((await state()).permissions.find((x) => x.sid === s).state, 'answered');
  });

  await t('last dashboard disconnects: pending requests go back to the terminal', async () => {
    const extra = await openSse();
    sse.close(); // keep `extra` as the only client, then drop it
    const held = req('POST', '/permission', { body: permBody(sid('lastclient')) });
    await wait(300); extra.close();
    assert.deepStrictEqual((await held).json(), {});
    globalThis.sse2 = await openSse();
  });

  await t('permission log lines hold only a short summary: no note, no description, no full command', async () => {
    await wait(100);
    const logs = files(dirs.log).filter((f) => /\.jsonl$/.test(f) && !/pinned/.test(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const lines = logs.split('\n').filter((l) => l.indexOf('"permission"') > 0).map((l) => JSON.parse(l));
    assert(lines.length >= 4);
    lines.forEach((l) => { assert(['dashboard', 'terminal', 'timeout'].includes(l.by)); assert(['allow', 'deny', 'none'].includes(l.decision)); assert(typeof l.ms === 'number'); assert(l.target.length <= 120); });
    assert(!/SECRET_NOTE|SECRET_DESC|xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/.test(logs));
  });

  // ---- sessions with timestamps, for history, replay, digest and projects ----
  const now = Date.now();
  const proj = (n) => path.join(TMP, 'proj-' + n);
  const ev = (s, cwd, ts, name, extra) => hook(Object.assign({ session_id: s, cwd, ts, hook_event_name: name }, extra));
  let T;
  await t('record a session in steps, then replay at a recorded time equals the live view then', async () => {
    const s = sid('rec'), c = proj('rec'), t0 = now - 3 * HOUR;
    await ev(s, c, t0, 'SessionStart');
    await ev(s, c, t0 + 1000, 'UserPromptSubmit', { prompt: 'SECRET_PROMPT_TEXT' });
    await ev(s, c, t0 + 2000, 'PreToolUse', { tool_name: 'Edit', tool_use_id: 'a', tool_input: { file_path: path.join(c, 'src', 'main.js'), old_string: 'q', new_string: 'r' } });
    await ev(s, c, t0 + 3000, 'PostToolUse', { tool_name: 'Edit', tool_use_id: 'a', tool_input: { file_path: path.join(c, 'src', 'main.js') }, tool_response: { output: 'SECRET_RESULT_TEXT' } });
    await ev(s, c, t0 + 4000, 'PreToolUse', { tool_name: 'Agent', tool_use_id: 'ag', tool_input: { subagent_type: 'tester', description: 'run tests' } });
    await ev(s, c, t0 + 5000, 'SubagentStart', { agent_id: 'sub1', agent_type: 'tester' });
    await ev(s, c, t0 + 6000, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'b', agent_id: 'sub1', agent_type: 'tester', tool_input: { command: 'npm test' } });
    const live = (await state()).sessions.find((x) => x.id === s);
    T = t0 + 6000;
    await ev(s, c, t0 + 7000, 'PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b', agent_id: 'sub1', agent_type: 'tester', tool_input: { command: 'npm test' } });
    await ev(s, c, t0 + 8000, 'SubagentStop', { agent_id: 'sub1', agent_type: 'tester' });
    await ev(s, c, t0 + 9000, 'PostToolUse', { tool_name: 'Agent', tool_use_id: 'ag', tool_input: { subagent_type: 'tester' } });
    await ev(s, c, t0 + 10000, 'Stop');
    await ev(s, c, t0 + 11000, 'SessionEnd');
    const before = await state();
    const r = await get('/api/replay/' + s + '?at=' + T);
    const rs = r.session;
    ['status', 'turn', 'tool', 'attention', 'src'].forEach((k) => assert.deepStrictEqual(rs[k], live[k], k));
    assert.deepStrictEqual(rs.main.trail.map((x) => [x.tool, x.state]), live.main.trail.map((x) => [x.tool, x.state]));
    assert.deepStrictEqual(rs.subs.map((x) => [x.id, x.status, x.tool]), live.subs.map((x) => [x.id, x.status, x.tool]));
    assert.deepStrictEqual(rs.project, live.project);
    assert.strictEqual(r.detail.id, s);
    // replay never touches live state, alerts or the feed
    const after = await state();
    assert.strictEqual(after.alerts.length, before.alerts.length);
    assert.deepStrictEqual(after.sessions.find((x) => x.id === s).status, before.sessions.find((x) => x.id === s).status);
    assert.deepStrictEqual(after.feed, before.feed);
    assert.strictEqual(after.sessions.length, before.sessions.length);
  });

  await t('replay of a session that is not live and not in the index is 404; meta has markers and a black box', async () => {
    assert.strictEqual((await req('GET', '/api/replay/nope/meta')).status, 404);
    const m = await get('/api/replay/' + sid('rec') + '/meta');
    assert(m.markers.some((x) => x.kind === 'turn')); assert(m.markers.some((x) => x.kind === 'fail'));
    assert.strictEqual(m.src, 'claude'); assert.strictEqual(m.pinned, false);
    assert.strictEqual(m.blackBox, m.first);
  });

  await t('history lists it and finds it by folder name and by a file path it touched', async () => {
    const h = await get('/api/history?q=proj-rec');
    assert(h.sessions.some((x) => x.id === sid('rec')));
    const h2 = await get('/api/history?q=' + encodeURIComponent('src/main.js'));
    assert(h2.sessions.some((x) => x.id === sid('rec')));
    assert(!h2.sessions[0].files);
    assert.strictEqual((await get('/api/history?q=zzznothing')).sessions.length, 0);
    assert((await get('/api/history?flag=failures')).sessions.some((x) => x.id === sid('rec')));
    assert(h.projects.length && h.days.length);
  });

  await t('replay scrubbing over a 2,000 event session stays under 200 ms', async () => {
    const s = sid('big'), c = proj('big'), t0 = now - 5 * HOUR;
    await ev(s, c, t0, 'UserPromptSubmit');
    for (let i = 0; i < 1000; i++) { await ev(s, c, t0 + i * 10 + 1, 'PreToolUse', { tool_name: 'Read', tool_use_id: 'r' + i, tool_input: { file_path: path.join(c, 'f' + (i % 50) + '.js') } }); await ev(s, c, t0 + i * 10 + 2, 'PostToolUse', { tool_name: 'Read', tool_use_id: 'r' + i, tool_input: { file_path: path.join(c, 'f' + (i % 50) + '.js') } }); }
    await get('/api/replay/' + s + '/meta');
    let worst = 0;
    for (const at of [t0 + 100, t0 + 5000, t0 + 9999, t0 + 12345, t0 + 3333]) { const a = Date.now(); const r = await get('/api/replay/' + s + '?at=' + at); worst = Math.max(worst, Date.now() - a); assert(r.session); }
    assert(worst < 200, 'worst ' + worst + ' ms');
  });

  await t('pin copies events; unpin removes; pin needs the token', async () => {
    const s = sid('rec');
    assert.strictEqual((await req('POST', '/api/session/' + s + '/pin', { headers: { Origin: AUTH.Origin } })).status, 403);
    assert.strictEqual((await req('POST', '/api/session/' + s + '/pin', { headers: AUTH })).status, 200);
    const f = path.join(dirs.log, 'pinned', s + '.jsonl');
    assert(fs.existsSync(f));
    assert((await get('/api/history')).sessions.find((x) => x.id === s).pinned);
    assert.strictEqual((await req('POST', '/api/session/' + s + '/unpin', { headers: AUTH })).status, 200);
    assert(!fs.existsSync(f));
    assert.strictEqual((await req('POST', '/api/session/nope/pin', { headers: AUTH })).status, 404);
  });

  // old sessions for pin-survives-pruning and projects
  const oldDay = new Date(now - 4 * 86400000); oldDay.setHours(10, 0, 0, 0);
  const o0 = oldDay.getTime();
  const tenDays = now - 10 * 86400000;
  await t('a pinned session stays in history after its day file is pruned; an unpinned one does not', async () => {
    for (const n of ['pinme', 'dropme']) {
      const s = sid(n), c = proj(n);
      await ev(s, c, tenDays, 'UserPromptSubmit'); await ev(s, c, tenDays + 1000, 'PreToolUse', { tool_name: 'Read', tool_use_id: 'x', tool_input: { file_path: path.join(c, 'z.js') } }); await ev(s, c, tenDays + 5000, 'Stop'); await ev(s, c, tenDays + 6000, 'SessionEnd');
    }
    assert.strictEqual((await req('POST', '/api/session/' + sid('pinme') + '/pin', { headers: AUTH })).status, 200);
  });

  // projects: two sessions work in parallel for 10 minutes on a past day
  await t('(setup) parallel sessions on a past day', async () => {
    for (const n of ['pa', 'pb']) {
      const s = sid(n), c = proj('par');
      await ev(s, c, o0, 'UserPromptSubmit'); await ev(s, c, o0 + 10 * MIN, 'Stop');
    }
    await ev(sid('pc'), proj('other'), o0 + 20 * MIN, 'UserPromptSubmit'); await ev(sid('pc'), proj('other'), o0 + 25 * MIN, 'Stop');
    // a main-agent turn summary so the day has cost to total
    fs.appendFileSync(path.join(dirs.log, require('./v3-day')(o0) + '.jsonl'), JSON.stringify({ internal: 'agentsummary', ts: o0 + 10 * MIN, day: require('./v3-day')(o0), sid: sid('pa'), agent: 'main', type: 'main', model: 'claude-opus-4-7', start: o0, end: o0 + 10 * MIN, in: 100, out: 50, cr: 0, cw: 0, cost: 0.5, tools: 3, fails: 1 }) + '\n');
  });

  const digestRange = '?since=' + (now - 4 * HOUR) + '&until=' + (now - 2 * HOUR);
  let digestBefore;
  await t('digest lists the finished session with turns, replayable, failures as problems-free', async () => {
    const d = await get('/api/digest' + digestRange);
    const f = d.finished.find((x) => x.sid === sid('rec'));
    assert(f); assert.strictEqual(f.turns, 1); assert.strictEqual(f.ended, true); assert.strictEqual(f.replayable, true); assert.strictEqual(f.src, 'claude'); assert(f.ms > 0);
    assert.strictEqual(d.quiet, false);
    assert((await get('/api/digest?since=' + (now + HOUR))).quiet !== undefined);
    digestBefore = d;
  });

  await t('digest needsYou shows a session waiting on a permission, with the permission id', async () => {
    const s = sid('needs'), c = proj('needs');
    await ev(s, c, Date.now(), 'UserPromptSubmit');
    const held = req('POST', '/permission', { body: permBody(s, { cwd: c }) });
    await ev(s, c, Date.now(), 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'make' } });
    await wait(300);
    const d = await get('/api/digest?since=' + (Date.now() - MIN));
    const n = d.needsYou.find((x) => x.sid === s);
    assert(n && n.permId && n.what);
    await decide(n.permId, { decision: 'terminal' }); await held;
  });

  await t('snapshot: 10 live sessions with 3 big pending permissions stay under 100 KB', async () => {
    const held = [];
    for (let i = 0; i < 10; i++) {
      const s = sid('sz' + i), c = proj('sz' + i);
      await ev(s, c, Date.now(), 'UserPromptSubmit');
      for (let k = 0; k < 8; k++) { await ev(s, c, Date.now(), 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't' + k, tool_input: { command: 'npm run something --flag ' + k } }); await ev(s, c, Date.now(), 'PostToolUse', { tool_name: 'Bash', tool_use_id: 't' + k, tool_input: { command: 'x' } }); }
      if (i < 3) held.push(req('POST', '/permission', { body: permBody(s, { cwd: c, tool_name: 'Write', tool_input: { file_path: path.join(c, 'big.txt'), content: 'y'.repeat(5000) } }) }));
    }
    await wait(400);
    const r = await req('GET', '/api/state');
    assert(r.text.length < 100 * 1024, r.text.length + ' bytes');
    const st = r.json();
    assert(st.permissions.filter((p) => p.state === 'pending' && /^v3-sz/.test(p.sid)).length === 3);
    assert(st.permissions.find((p) => p.state === 'pending' && p.tool === 'Write').diff.new.length === 2000);
    for (const p of st.permissions.filter((x) => x.state === 'pending')) await decide(p.id, { decision: 'terminal' });
    await Promise.all(held);
  });

  await t('Codex: events are mapped to Claude-shaped ones; a Codex and a Claude session editing one file raise a collision', async () => {
    const c = proj('shared'), f = path.join(c, 'shared.js'), cs = sid('cx1'), ccs = sid('cc1');
    await hook({ src: 'codex', session_id: cs, cwd: c, hook_event_name: 'UserPromptSubmit', model: 'gpt-5-codex' });
    await hook({ src: 'codex', session_id: cs, cwd: c, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_use_id: 'p1', tool_input: { command: '*** Begin Patch\n*** Update File: ' + f + '\n*** Add File: ' + path.join(c, 'new.js') + '\n*** End Patch' } });
    await hook({ src: 'codex', session_id: cs, cwd: c, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'p2', tool_input: { command: 'npm test' } });
    await hook({ src: 'codex', session_id: cs, cwd: c, hook_event_name: 'PreCompact' }); // dropped
    await ev(ccs, c, Date.now(), 'UserPromptSubmit');
    await ev(ccs, c, Date.now(), 'PreToolUse', { tool_name: 'Edit', tool_use_id: 'e1', tool_input: { file_path: f } });
    const st = await state();
    const x = st.sessions.find((q) => q.id === cs);
    assert.strictEqual(x.src, 'codex'); assert.strictEqual(x.main.model, 'Codex');
    assert(x.main.trail.some((q) => q.tool === 'Edit') && x.main.trail.some((q) => q.tool === 'Bash'));
    assert.strictEqual(st.sessions.find((q) => q.id === ccs).src, 'claude');
    assert(st.collisions.some((q) => q.sids.indexOf(cs) >= 0 && q.sids.indexOf(ccs) >= 0), JSON.stringify(st.collisions));
    const lines = fs.readFileSync(path.join(dirs.log, require('./v3-day')(Date.now()) + '.jsonl'), 'utf8');
    assert(!/apply_patch/.test(lines.split('\n').filter((l) => l.indexOf(cs) > 0).join('\n')), 'log stores Claude-shaped events');
    assert(!/PreCompact/.test(lines));
  });

  await t('Codex transcript: tokens, cost, model and rate limits come from the rollout; outside folders are refused', async () => {
    const s = sid('cx2'), c = proj('cx2'), tp = path.join(dirs.codex, 'sessions', 'rollout-test.jsonl');
    fs.mkdirSync(path.dirname(tp), { recursive: true });
    const l = (o) => JSON.stringify(Object.assign({ timestamp: new Date().toISOString() }, o));
    fs.writeFileSync(tp, [l({ type: 'turn_context', payload: { model: 'gpt-5-codex', cwd: c } }),
      l({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 2000000, cached_input_tokens: 1000000, cache_write_input_tokens: 0, output_tokens: 100000 } },
        rate_limits: { primary: { used_percent: 41, window_minutes: 300, resets_at: Math.floor(Date.now() / 1000) + 3600 }, secondary: { used_percent: 12, window_minutes: 10080, resets_at: Math.floor(Date.now() / 1000) + 86400 } } } })].join('\n') + '\n');
    await hook({ src: 'codex', session_id: s, cwd: c, hook_event_name: 'UserPromptSubmit', transcript_path: tp });
    await hook({ src: 'codex', session_id: s, cwd: c, hook_event_name: 'Stop', transcript_path: tp });
    const st = await state(), x = st.sessions.find((q) => q.id === s);
    assert(x.cost > 1 && x.cost < 3, 'cost ' + x.cost); assert.strictEqual(x.tokens, 2100000); assert.strictEqual(x.main.model, 'Codex');
    assert.strictEqual(Math.round(st.limits.codex.five.pct), 41); assert.strictEqual(Math.round(st.limits.codex.seven.pct), 12);
    const outside = path.join(TMP, 'elsewhere.jsonl'); fs.writeFileSync(outside, '{}\n');
    const s2 = sid('cx3');
    await hook({ src: 'codex', session_id: s2, cwd: c, hook_event_name: 'UserPromptSubmit', transcript_path: outside });
    const r = await req('GET', '/api/agent/' + s2 + '/main');
    assert.strictEqual(r.status, 403);
  });

  await t('privacy: planted prompt, result and deny note never appear in log, summaries or pinned files', async () => {
    const all = files(dirs.log).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    ['SECRET_PROMPT_TEXT', 'SECRET_RESULT_TEXT', 'SECRET_NOTE', 'SECRET_DESC'].forEach((w) => assert(all.indexOf(w) < 0, w + ' leaked'));
  });

  await t('limit readings are recorded for the digest (pct only)', async () => {
    const rs = Math.floor(Date.now() / 1000);
    await req('POST', '/statusline', { body: { rate_limits: { five_hour: { used_percentage: 55, resets_at: rs + 3600 }, seven_day: { used_percentage: 20, resets_at: rs + 86400 } } } });
    await wait(4600);
    const d = await get('/api/digest?since=' + (Date.now() - MIN));
    assert(d.spend.five && Math.round(d.spend.five.to) === 55 && Math.round(d.spend.seven.to) === 20, JSON.stringify(d.spend));
  });
  await t('/ serves the page and replaces __AO_TOKEN__ (when the page has the marker)', async () => {
    const r = await req('GET', '/');
    assert.strictEqual(r.status, 200); assert(r.text.indexOf('__AO_TOKEN__') < 0);
    if (/agent-ops-token/.test(r.text)) assert(r.text.indexOf(TOKEN) > 0);
  });

  // ---- restart checks ----
  sse.close(); if (globalThis.sse2) globalThis.sse2.close();
  await stopServer(); await wait(300);
  await startServer();

  await t('restart: digest for the same range is identical', async () => {
    const d = await get('/api/digest' + digestRange);
    assert.deepStrictEqual(d.finished, digestBefore.finished); assert.deepStrictEqual(d.problems, digestBefore.problems); assert.deepStrictEqual(d.spend, digestBefore.spend);
  });
  await t('restart: pinned session survives pruning, unpinned one is gone; replay works from the pinned copy', async () => {
    const h = await get('/api/history?limit=1000');
    const p = h.sessions.find((x) => x.id === sid('pinme'));
    assert(p && p.pinned); assert(!h.sessions.some((x) => x.id === sid('dropme')));
    const r = await get('/api/replay/' + sid('pinme') + '?at=' + (tenDays + 2000));
    assert.strictEqual(r.session.id, sid('pinme'));
    assert.strictEqual(fs.existsSync(path.join(dirs.log, 'index.json')), true);
  });
  await t('restart: a daily summary was written for the past day and project totals match the sessions', async () => {
    const d = require('./v3-day')(o0), f = path.join(dirs.log, 'summary', d + '.json');
    for (let i = 0; i < 40 && !fs.existsSync(f); i++) await wait(100);
    const sum = JSON.parse(fs.readFileSync(f, 'utf8'));
    const par = Object.values(sum.projects).find((p) => /proj-par$/.test(p.root.replace(/\\/g, '/')));
    assert.strictEqual(par.activeMs, 10 * MIN); assert.strictEqual(par.agentMs, 20 * MIN); assert.strictEqual(par.sessions, 2);
    Object.keys(sum.projects).forEach((id) => {
      const mine = Object.values(sum.sessions).filter((x) => x.project === id);
      assert(Math.abs(mine.reduce((n, x) => n + x.cost, 0) - sum.projects[id].cost) < 1e-9);
      assert.strictEqual(mine.reduce((n, x) => n + x.turns, 0), sum.projects[id].turns);
    });
  });
  await t('/api/projects: 7-day range shows the past day; rows, total, spark; project page; CSV', async () => {
    const p = await get('/api/projects?range=7');
    const row = p.rows.find((r) => r.name === 'proj-par');
    assert(row); assert.strictEqual(row.activeMs, 10 * MIN); assert.strictEqual(row.agentMs, 20 * MIN); assert.strictEqual(row.sessions, 2);
    assert.strictEqual(row.spark.length, 7);
    assert(Math.abs(p.total.cost - p.rows.reduce((n, r) => n + r.cost, 0)) < 1e-9);
    const pr = p.rows.find((r) => r.cost > 0), page = await get('/api/projects/' + pr.id + '?range=7');
    assert(page.byType.length && page.sessions.length && page.days.length === 7);
    assert.strictEqual((await req('GET', '/api/projects/ffffffffff?range=7')).status, 404);
    const csv = await req('GET', '/api/projects.csv?range=7');
    assert(/text\/csv/.test(csv.headers['content-type'])); assert(/^Project,Active min/.test(csv.text)); assert(/proj-par,10\.0,20\.0/.test(csv.text));
  });
  await t('restart: history for sessions in the log is unchanged and the index file is valid JSON', async () => {
    const ix = JSON.parse(fs.readFileSync(path.join(dirs.log, 'index.json'), 'utf8'));
    assert.strictEqual(ix.v, 1); assert(ix.sessions[sid('rec')]);
    assert.strictEqual(ix.sessions[sid('rec')].state, 'ended');
    fs.unlinkSync(path.join(dirs.log, 'index.json'));
  });
  await stopServer(); await wait(300);
  await startServer();
  await t('a missing index is rebuilt from the log', async () => {
    const h = await get('/api/history?limit=1000');
    assert(h.sessions.some((x) => x.id === sid('rec'))); assert(h.sessions.find((x) => x.id === sid('pinme')).pinned);
  });

  // ---- switches, and CSV injection ----
  await stopServer(); await wait(300);
  await startServer({ history: false, projects: false, awayCard: false, permissionApproval: false, codex: false });
  await t('every feature off: endpoints answer 404, fields are absent, /permission answers {}', async () => {
    for (const p of ['/api/history', '/api/replay/x', '/api/replay/x/meta', '/api/projects', '/api/projects.csv', '/api/projects/abc', '/api/digest']) assert.strictEqual((await req('GET', p)).status, 404, p);
    assert.strictEqual((await decide('abcdef', { decision: 'allow' })).status, 404);
    assert.strictEqual((await req('POST', '/api/session/x/pin', { headers: AUTH })).status, 404);
    const st = await state();
    assert(!('permissions' in st)); assert(!('away' in st)); assert(!('codex' in st.limits));
    assert.strictEqual(st.cfg.history, false); assert.strictEqual(st.cfg.permissionApproval, false);
    const sse3 = await openSse();
    const r = await req('POST', '/permission', { body: permBody(sid('off')) });
    assert.deepStrictEqual(r.json(), {}); sse3.close();
    await hook({ src: 'codex', session_id: sid('offcx'), cwd: proj('x'), hook_event_name: 'UserPromptSubmit' });
    assert(!(await state()).sessions.some((x) => x.id === sid('offcx')));
  });
  await stopServer(); await wait(300);
  await startServer({ projectNames: { [proj('par')]: '=HYPERLINK("x")', [proj('other')]: '=HYPERLINK("x")' } });
  await t('projects: two folders with the same name merge; CSV cells starting with = are prefixed', async () => {
    const p = await get('/api/projects?range=7'), rows = p.rows.filter((r) => r.name === '=HYPERLINK("x")');
    assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].sessions, 3);
    const csv = (await req('GET', '/api/projects.csv?range=7')).text;
    assert(csv.indexOf("\"'=HYPERLINK(\"\"x\"\")\"") >= 0, csv);
  });
  await stopServer();

  // ---- pure units (module load writes nothing into the real log: env points at the temp folder) ----
  process.env.AGENT_OPS_LOG_DIR = dirs.log; process.env.AGENT_OPS_NO_GIT = '1';
  const S = require('../server.js');
  await t('shortModel names OpenAI families; Claude names unchanged', () => {
    assert.strictEqual(S.shortModel('gpt-5-codex'), 'Codex'); assert.strictEqual(S.shortModel('gpt-5.1'), 'GPT-5.1'); assert.strictEqual(S.shortModel('o3-2025-04-16'), 'o3');
    assert.strictEqual(S.shortModel('o4-mini'), 'o4-mini'); assert.strictEqual(S.shortModel('claude-opus-4-7'), 'Opus'); assert.strictEqual(S.shortModel('claude-sonnet-4-5'), 'Sonnet');
    assert.strictEqual(S.price('gpt-5-codex').in, 1.25); assert.strictEqual(S.price('codex-mini').in, 1.5); assert.strictEqual(S.price('o4-mini-2025').in, 1.1);
  });
  await t('mapCodex: shell argv joins, patch splits per file, unknown tools keep their name, unknown events drop', () => {
    assert.deepStrictEqual(S.mapCodex({ hook_event_name: 'PreToolUse', tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'ls'] } })[0].tool_input, { command: 'bash -lc ls' });
    const p = S.mapCodex({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_use_id: 'u', tool_input: { command: '*** Update File: a.js\n*** Delete File: b.js' } });
    assert.deepStrictEqual(p.map((x) => [x.tool_name, x.tool_input.file_path, x.tool_use_id]), [['Edit', 'a.js', 'u'], ['Edit', 'b.js', 'u#1']]);
    assert.strictEqual(S.mapCodex({ hook_event_name: 'PermissionRequest', tool_name: 'apply_patch', tool_input: { command: '*** Update File: a\n*** Update File: b' } }).length, 1);
    assert.strictEqual(S.mapCodex({ hook_event_name: 'PreToolUse', tool_name: 'mcp__x__y', tool_input: {} })[0].tool_name, 'mcp__x__y');
    assert.strictEqual(S.mapCodex({ hook_event_name: 'PostModelRequest' }).length, 0);
    assert.strictEqual(S.mapCodex({ hook_event_name: 'Interrupt' })[0].hook_event_name, 'Stop');
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* leave it */ }
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); await stopServer(); process.exit(1); });
