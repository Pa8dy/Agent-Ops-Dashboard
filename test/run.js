'use strict';
// Server tests: node test/run.js. Plain assert, no framework. Starts real servers on a spare port
// with temp log, themes and .claude folders (env overrides), so nothing real is touched.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { readZip, writeZip } = require('../zip');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ops-test-'));
const PORT = 4800 + Math.floor(Math.random() * 150);
const dirs = { log: path.join(TMP, 'log'), themes: path.join(TMP, 'themes'), claude: path.join(TMP, 'claude') };
Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e.message).split('\n').slice(0, 12).join('\n       ')); }
}

// ---------- server helper ----------
let child = null;
function startServer(extra) {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, {
      AGENT_OPS_PORT: String(PORT), AGENT_OPS_LOG_DIR: dirs.log, AGENT_OPS_THEMES_DIR: dirs.themes, AGENT_OPS_CLAUDE_DIR: dirs.claude,
      AGENT_OPS_ALLOW_TS: '1', AGENT_OPS_TOKEN: 'test-token-' + PORT, AGENT_OPS_SETTLE_MS: '1200', AGENT_OPS_THEME_CHECK: path.join(__dirname, 'stub-theme-check.js') }, extra) });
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
    const body = o.body == null ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: Object.assign(body ? { 'Content-Length': body.length } : {}, o.headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) }); });
    });
    r.on('error', reject);
    r.end(body);
  });
}
const ORIGIN = { Origin: 'http://127.0.0.1:' + PORT, 'X-AO-Token': 'test-token-' + PORT };
const state = async () => (await req('GET', '/api/state')).json();
const detail = async (sid) => (await req('GET', '/api/session/' + sid + '/detail')).json();
let seq = 0;
const hook = (ev) => req('POST', '/hook', { body: ev, headers: { 'Content-Type': 'application/json' } });
const sess = (name) => ({ session_id: 'test-' + name + '-' + (++seq), cwd: path.join(TMP, 'proj-' + name) });
const pre = (s, name, input, id, agent) => hook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: input, tool_use_id: id }, s, agent || {}));
const post = (s, name, input, id, agent, fail) => hook(Object.assign({ hook_event_name: fail ? 'PostToolUseFailure' : 'PostToolUse', tool_name: name, tool_input: input, tool_use_id: id }, s, agent || {}));
const ev = (s, name, extra) => hook(Object.assign({ hook_event_name: name }, s, extra || {}));
const find = (st, s) => st.sessions.find((x) => x.id === s.session_id);

// ---------- zip crafting ----------
const cdOf = (b) => b.readUInt32LE(b.length - 22 + 16);
const one = (name, data) => writeZip([{ name, data: Buffer.from(data || 'x') }]);
const themeFiles = (name, version, extra) => [{ name: 'theme.json', data: Buffer.from(JSON.stringify({ name, author: 'T', version, contract: 1, mode: 'dark', colors: { bg: '#000', work: '#0ff', wait: '#a0f', done: '#0f0' } })) }].concat(extra || []);
const themeZip = (id, version, extra) => writeZip(themeFiles(id, version, extra).map((f) => ({ name: id + '/' + f.name, data: f.data })));

(async () => {
  console.log('zip.js');
  await t('round trip is lossless and deterministic', () => {
    const files = [{ name: 'a/theme.json', data: Buffer.from('{"v":1}') }, { name: 'a/x.css', data: Buffer.from('b{color:red}'.repeat(500)) }];
    const z = writeZip(files);
    assert.deepStrictEqual(readZip(z).map((e) => [e.name, e.data.toString()]), files.map((f) => [f.name, f.data.toString()]));
    assert.ok(writeZip(files).equals(z));
  });
  const bad = (label, buf, re, limits) => t('rejects ' + label, () => assert.throws(() => readZip(buf, limits), re));
  bad('../evil.css', one('../evil.css'), /traversal/);
  bad('nested ../', one('a/../../evil.css'), /traversal/);
  bad('a .js file', one('a/evil.js'), /file type/);
  bad('a file with no extension', one('a/Makefile'), /file type/);
  bad('an absolute path', one('/etc/x.css'), /absolute/);
  bad('a drive path', one('C:/x.css'), /absolute/);
  bad('a backslash path', one('a\\..\\x.css'), /backslash/);
  bad('a duplicate name', writeZip([{ name: 'a.css', data: Buffer.from('1') }, { name: 'a.css', data: Buffer.from('2') }]), /Duplicate/);
  bad('a case collision', writeZip([{ name: 'a.css', data: Buffer.from('1') }, { name: 'A.CSS', data: Buffer.from('2') }]), /case-colliding/);
  bad('a file that is also a folder', writeZip([{ name: 'a.css', data: Buffer.from('1') }, { name: 'a.css/b.css', data: Buffer.from('2') }]), /collides/);
  bad('a Windows-reserved character', one('a/b:c.css'), /portable/);
  bad('too many files', writeZip([1, 2, 3].map((n) => ({ name: n + '.css', data: Buffer.from('x') }))), /Too many/, { maxFiles: 2 });
  bad('an oversized file', one('big.css', Buffer.alloc(300000, 'a')), /larger than/, { maxFile: 100000 });
  bad('an oversized total', writeZip([1, 2].map((n) => ({ name: n + '.css', data: Buffer.alloc(80000, 'a') }))), /Unpacked size/, { maxTotal: 100000, maxFile: 100000 });
  const sym = one('link.css'); sym.writeUInt16LE((3 << 8) | 20, cdOf(sym) + 4); sym.writeUInt32LE(((0xA1FF << 16) >>> 0), cdOf(sym) + 38);
  bad('a symlink entry', sym, /links/);
  const crc = one('c.css', 'hello'); crc.writeUInt32LE(0x12345678, cdOf(crc) + 16);
  bad('a bad CRC', crc, /checksum/);
  const bomb = one('b.css', 'a'.repeat(200000)); bomb.writeUInt32LE(10, cdOf(bomb) + 24);
  bad('a zip bomb (declared size smaller than real)', bomb, /declared size|size does not match/);
  const lie = one('b.css', 'a'.repeat(200000)); lie.writeUInt32LE(5, cdOf(lie) + 24); lie.writeUInt32LE(5, 22);
  bad('a lying header', lie, /declared size|size does not match/);
  const enc = one('e.css'); enc.writeUInt16LE(1, cdOf(enc) + 8);
  bad('an encrypted entry', enc, /Encrypted/);
  const nm = one('abc.css'); nm[30] = 'x'.charCodeAt(0);
  bad('mismatched local and central names', nm, /differ/);
  bad('garbage', Buffer.from('not a zip at all, not even close'), /Not a zip/);
  bad('a truncated zip', one('a.css').subarray(0, 40), /Not a zip/);

  await startServer();

  console.log('security headers and static serving');
  await t('Host header must be local', async () => assert.strictEqual((await req('GET', '/api/state', { headers: { Host: 'evil.example' } })).status, 403));
  await t('/ carries the CSP and nosniff', async () => {
    const r = await req('GET', '/');
    assert.ok(/script-src 'self'/.test(r.headers['content-security-policy']) && /connect-src 'self'/.test(r.headers['content-security-policy']));
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
  });
  for (const p of ['/web/../server.js', '/web/%2e%2e/server.js', '/web/..%2fserver.js', '/web/a%5c..%5cserver.js', '/themes/neon/..%2f..%2fserver.js', '/themes/_backup/x.css', '/themes/%2e%2e/x.css', '/web/%00.js', '/web/x%zz.js', '/web//server.js']) {
    await t('static refuses ' + p, async () => { const r = await req('GET', p); assert.ok(r.status === 404 || r.status === 403, 'status ' + r.status); assert.ok(!/server\.js'|use strict/.test(r.text)); });
  }
  await t('static serves allowed file types only', async () => {
    fs.mkdirSync(path.join(ROOT, 'web'), { recursive: true });
    const probe = path.join(ROOT, 'web', '_probe.js'), bin = path.join(ROOT, 'web', '_probe.exe');
    fs.writeFileSync(probe, '1;'); fs.writeFileSync(bin, 'x');
    try {
      const a = await req('GET', '/web/_probe.js'), b = await req('GET', '/web/_probe.exe');
      assert.strictEqual(a.status, 200); assert.ok(/javascript/.test(a.headers['content-type']));
      assert.strictEqual(b.status, 404);
    } finally { fs.unlinkSync(probe); fs.unlinkSync(bin); }
  });
  await t('themes folder serves no js', async () => {
    fs.mkdirSync(path.join(dirs.themes, 'jstest'), { recursive: true });
    fs.writeFileSync(path.join(dirs.themes, 'jstest', 'a.js'), '1;'); fs.writeFileSync(path.join(dirs.themes, 'jstest', 'a.css'), 'b{}');
    assert.strictEqual((await req('GET', '/themes/jstest/a.js')).status, 404);
    assert.strictEqual((await req('GET', '/themes/jstest/a.css')).status, 200);
    fs.rmSync(path.join(dirs.themes, 'jstest'), { recursive: true });
  });
  await t('/hook and /statusline refuse any Origin', async () => {
    assert.strictEqual((await req('POST', '/hook', { body: '{}', headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.strictEqual((await req('POST', '/hook', { body: '{}', headers: ORIGIN })).status, 403);
    assert.strictEqual((await req('POST', '/statusline', { body: '{}', headers: ORIGIN })).status, 403);
  });
  await t('browser POSTs need the exact dashboard origin', async () => {
    for (const h of [{}, { Origin: 'http://evil.example' }, { Origin: 'http://127.0.0.1:1' }, { Origin: 'http://127.0.0.1:' + PORT + '.evil.example' }, { Origin: 'null' }]) {
      assert.strictEqual((await req('POST', '/api/alerts/dismiss', { body: '{"key":"x"}', headers: h })).status, 403, JSON.stringify(h));
      assert.strictEqual((await req('POST', '/api/themes/install', { body: Buffer.alloc(10), headers: h })).status, 403, JSON.stringify(h));
    }
  });
  await t('cross-site GETs to the API are refused', async () => assert.strictEqual((await req('GET', '/api/state', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403));

  console.log('tool trail, files, segments');
  const A = sess('trail');
  await ev(A, 'UserPromptSubmit', { prompt: 'SECRET-PROMPT-TEXT-123' });
  await pre(A, 'Read', { file_path: 'src/a.js' }, 'r1');
  await post(A, 'Read', { file_path: 'src/a.js' }, 'r1');
  await pre(A, 'Edit', { file_path: 'src/a.js' }, 'e1');
  await pre(A, 'Bash', { command: 'npm   test' }, 'b1');
  await post(A, 'Bash', { command: 'npm   test' }, 'b1', null, true);
  await pre(A, 'Grep', { pattern: 'foo', path: 'src/b.js' }, 'g1');
  await post(A, 'Grep', { pattern: 'foo', path: 'src/b.js' }, 'g1');
  await pre(A, 'Write', { file_path: 'src/c.js' }, 'w1'); // never closed
  await t('trail pairs by tool_use_id and records results', async () => {
    const m = find(await state(), A).main;
    assert.deepStrictEqual(m.trail.map((x) => x.tool + ':' + x.state), ['Read:ok', 'Edit:running', 'Bash:failed', 'Grep:ok', 'Write:running']);
    assert.ok(m.trail[0].dur >= 0 && m.trail[2].dur >= 0 && m.trail[4].dur === null);
    assert.strictEqual(m.trail[2].text, 'Bash · npm test');
  });
  await post(A, 'Edit', { file_path: 'src/a.js' }, 'e1');
  await t('files per agent: counts distinct files by kind', async () => {
    const d = await detail(A.session_id);
    const f = Object.fromEntries(d.main.files.map((x) => [x.rel, x]));
    assert.strictEqual(f['src/a.js'].read, 1); assert.strictEqual(f['src/a.js'].edit, 1); assert.strictEqual(f['src/b.js'].search, 1);
    assert.deepStrictEqual(find(await state(), A).main.files, { read: 1, edited: 1, searched: 1 });
    assert.strictEqual(d.main.files[0].rel, 'src/a.js', 'edited files first');
  });
  await ev(A, 'Stop');
  await t('an unfinished call becomes unknown when the agent stops', async () => {
    assert.strictEqual(find(await state(), A).main.trail.pop().state, 'unknown');
  });
  await t('segments: idle, work, idle with closed ends', async () => {
    const g = (await detail(A.session_id)).segments;
    assert.deepStrictEqual(g.map((x) => x.state), ['idle', 'work', 'idle']);
    assert.ok(g[0].end > 0 && g[1].end > 0 && g[2].end === 0);
  });
  await t('detail 404 for an unknown session', async () => assert.strictEqual((await req('GET', '/api/session/nope/detail')).status, 404));

  console.log('alerts');
  const B = sess('alerts'), sub = { agent_id: 'sa1', agent_type: 'test-runner' };
  await ev(B, 'UserPromptSubmit');
  await pre(B, 'Agent', { subagent_type: 'test-runner', description: 'tests' }, 'ag1');
  await ev(B, 'SubagentStart', sub);
  const rules = async () => (await state()).alerts.filter((a) => a.sid === B.session_id).map((a) => a.rule).sort();
  for (let n = 1; n <= 3; n++) {
    await pre(B, 'Bash', { command: 'npm test' }, 'f' + n, sub);
    await post(B, 'Bash', { command: 'npm test' }, 'f' + n, sub, true);
    if (n === 2) await t('no looping alert after 2 failures', async () => assert.deepStrictEqual(await rules(), []));
  }
  await t('LOOPING on the 3rd failure, with the spec label', async () => {
    const a = (await state()).alerts.find((x) => x.rule === 'looping' && x.sid === B.session_id);
    assert.ok(a && a.label === 'LOOPING: npm test failed 3 times' && a.who === 'test-runner' && a.agent === 'sa1', JSON.stringify(a));
  });
  await t('raised once, not on every event', async () => {
    await pre(B, 'Read', { file_path: 'x.js' }, 'x1', sub); await post(B, 'Read', { file_path: 'x.js' }, 'x1', sub);
    assert.strictEqual((await state()).alerts.filter((a) => a.rule === 'looping' && a.sid === B.session_id).length, 1);
  });
  await t('a different command failing does not count', async () => {
    await pre(B, 'Bash', { command: 'npm run lint' }, 'l1', sub); await post(B, 'Bash', { command: 'npm run lint' }, 'l1', sub, true);
    assert.strictEqual((await state()).alerts.filter((a) => a.rule === 'looping' && a.sid === B.session_id).length, 1);
  });
  await t('the same command succeeding clears it', async () => {
    await pre(B, 'Bash', { command: 'npm  test' }, 's1', sub); await post(B, 'Bash', { command: 'npm  test' }, 's1', sub);
    assert.deepStrictEqual(await rules(), []);
  });
  await t('REPEATING after 5 runs of the same read', async () => {
    for (let n = 0; n < 5; n++) { await pre(B, 'Read', { file_path: 'SRC\\Server.js' }, 'rp' + n); await post(B, 'Read', { file_path: 'src/server.js' }, 'rp' + n); }
    const a = (await state()).alerts.find((x) => x.rule === 'repeating' && x.sid === B.session_id);
    assert.ok(a && a.label === 'REPEATING: Read Server.js 5 times', JSON.stringify(a));
  });
  await t('CHURN after 6 edits of one file by one agent', async () => {
    for (let n = 0; n < 6; n++) { await pre(B, 'Edit', { file_path: path.join(B.cwd, 'index.html') }, 'ch' + n); await post(B, 'Edit', { file_path: path.join(B.cwd, 'index.html') }, 'ch' + n); }
    const a = (await state()).alerts.find((x) => x.rule === 'churn' && x.sid === B.session_id);
    assert.ok(a && a.label === 'CHURN: index.html edited 6 times', JSON.stringify(a));
  });
  await t('dismiss hides one alert and keeps it hidden', async () => {
    const key = (await state()).alerts.find((x) => x.rule === 'churn' && x.sid === B.session_id).key;
    assert.strictEqual((await req('POST', '/api/alerts/dismiss', { body: { key }, headers: ORIGIN })).status, 200);
    await pre(B, 'Edit', { file_path: path.join(B.cwd, 'index.html') }, 'ch9'); await post(B, 'Edit', { file_path: path.join(B.cwd, 'index.html') }, 'ch9');
    assert.ok(!(await rules()).includes('churn'));
    assert.strictEqual((await req('POST', '/api/alerts/dismiss', { body: { key: 'nope' }, headers: ORIGIN })).status, 404);
    assert.strictEqual((await req('POST', '/api/alerts/dismiss', { body: 'not json', headers: ORIGIN })).status, 400);
  });
  const beforeRestart = {
    alerts: (await state()).alerts.filter((a) => a.sid === B.session_id).map((a) => a.key).sort(),
    subTrail: JSON.stringify(find(await state(), B).subs[0].trail), files: JSON.stringify(find(await state(), B).main.files), segs: JSON.stringify((await detail(B.session_id)).segments),
    turns: JSON.stringify((await detail(B.session_id)).turnStarts), trailA: JSON.stringify(find(await state(), A).main.trail), rev: find(await state(), B).rev
  };
  await t('the log holds no prompt text', () => {
    const all = fs.readdirSync(dirs.log).filter((f) => /\.jsonl$/.test(f)).map((f) => fs.readFileSync(path.join(dirs.log, f), 'utf8')).join('\n');
    assert.ok(all.length > 100 && !/SECRET-PROMPT-TEXT/.test(all));
  });

  console.log('restart: state rebuilds from the log');
  await stopServer(); await startServer();
  await t('alerts (including the dismissed one), trails, files, segments and turns match after restart', async () => {
    const st = await state(), d = await detail(B.session_id);
    assert.deepStrictEqual(st.alerts.filter((a) => a.sid === B.session_id).map((a) => a.key).sort(), beforeRestart.alerts);
    assert.strictEqual(JSON.stringify(find(st, B).subs[0].trail), beforeRestart.subTrail);
    assert.strictEqual(JSON.stringify(find(st, B).main.files), beforeRestart.files);
    assert.strictEqual(JSON.stringify(d.turnStarts), beforeRestart.turns);
    assert.strictEqual(JSON.stringify(find(st, A).main.trail), beforeRestart.trailA);
    assert.strictEqual(JSON.stringify(d.segments.map((x) => x.state)), JSON.stringify(JSON.parse(beforeRestart.segs).map((x) => x.state)));
  });
  await t('a cleared alert is not raised again by replay', async () => assert.ok(!(await state()).alerts.some((a) => a.rule === 'looping' && a.sid === B.session_id)));
  await t('a new turn clears the rest', async () => {
    await ev(B, 'UserPromptSubmit');
    assert.strictEqual((await state()).alerts.filter((a) => a.sid === B.session_id).length, 0);
  });

  console.log('time based alerts');
  const C = sess('time');
  const old = Date.now() - 3 * 60000;
  await hook(Object.assign({ hook_event_name: 'UserPromptSubmit', ts: old }, C));
  await hook(Object.assign({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' }, tool_use_id: 'p1', ts: old }, C));
  const D = sess('quiet');
  await hook(Object.assign({ hook_event_name: 'UserPromptSubmit', ts: Date.now() - 80000 }, D));
  await hook(Object.assign({ hook_event_name: 'UserPromptSubmit', ts: Date.now() - 140000 }, sess('quiet2')));
  const W = sess('wait');
  const t0 = Date.now() - 12 * 60000;
  await hook(Object.assign({ hook_event_name: 'UserPromptSubmit', ts: t0 }, W));
  await hook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'x', description: 'd' }, tool_use_id: 'wg', ts: t0 }, W));
  await hook(Object.assign({ hook_event_name: 'SubagentStart', agent_id: 'w1', agent_type: 'x', ts: t0 }, W));
  // time based alerts are derived on the 4 s tick, so let one tick pass before asserting
  await new Promise((r) => setTimeout(r, 4500));
  await t('unanswered permission after 2 minutes, with a notice-ready label', async () => {
    const a = (await state()).alerts.find((x) => x.rule === 'unanswered' && x.sid === C.session_id);
    assert.ok(a && /^NEEDS YOU for 3m$/.test(a.label), JSON.stringify(a));
  });
  await t('dismissing a time alert hides it until it starts again', async () => {
    const a = (await state()).alerts.find((x) => x.rule === 'unanswered' && x.sid === C.session_id);
    await req('POST', '/api/alerts/dismiss', { body: { key: a.key }, headers: ORIGIN });
    assert.ok(!(await state()).alerts.some((x) => x.rule === 'unanswered' && x.sid === C.session_id));
  });
  await t('QUIET then STUCK? for a working agent with no events', async () => {
    assert.ok((await state()).alerts.some((x) => x.rule === 'quiet' && x.sid === D.session_id && /^QUIET for 1m/.test(x.label)));
    const st = await state();
    assert.ok(st.alerts.some((x) => x.rule === 'stuck' && /^STUCK\? no activity for 2m/.test(x.label)));
  });
  await t('WAITING 12m on 1 agent', async () => assert.ok((await state()).alerts.some((x) => x.rule === 'longwait' && x.sid === W.session_id && x.label === 'WAITING 12m on 1 agent')));
  await t('main lane is shaded as waiting while a foreground subagent runs', async () => {
    const g = (await detail(W.session_id)).segments;
    assert.strictEqual(g[g.length - 1].state, 'wait');
    const sa = (await detail(W.session_id)).subs.w1;
    assert.ok(sa.callTs === t0 && sa.startTs === t0, 'callTs and startTs');
  });

  console.log('transcripts: result panel, models, path check');
  const claudeDir = dirs.claude;
  fs.mkdirSync(path.join(claudeDir, 'projects', 'p'), { recursive: true });
  const E1 = sess('panel');
  const mainT = path.join(claudeDir, 'projects', 'p', E1.session_id + '.jsonl');
  const subT = path.join(claudeDir, 'projects', 'p', 'agent-ex1.jsonl');
  const line = (o) => JSON.stringify(o) + '\n';
  fs.writeFileSync(mainT, line({ type: 'user', message: { role: 'user', content: 'main prompt MAIN-PROMPT-TEXT' } }) +
    line({ type: 'assistant', message: { id: 'm1', role: 'assistant', model: 'claude-opus-4-7', content: [{ type: 'text', text: 'MAIN-REPLY-TEXT' }], usage: { input_tokens: 100, output_tokens: 50 } } }));
  fs.writeFileSync(subT, line({ type: 'user', message: { role: 'user', content: 'BRIEF-TEXT <script>alert(1)</script>' } }) +
    line({ type: 'assistant', message: { id: 's1', role: 'assistant', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', name: 'Read' }], usage: { input_tokens: 10, output_tokens: 5 } } }) +
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'TOOL-OUTPUT-TEXT' }] } }) +
    line({ type: 'assistant', message: { id: 's2', role: 'assistant', model: 'claude-haiku-4-5', content: [{ type: 'text', text: 'RESULT-TEXT-FINAL' }], usage: { input_tokens: 20, output_tokens: 8 } } }));
  await ev(E1, 'UserPromptSubmit', { transcript_path: mainT });
  await pre(E1, 'Agent', { subagent_type: 'Explore', description: 'look around', model: 'sonnet' }, 'eg1');
  await ev(E1, 'SubagentStart', { agent_id: 'ex1', agent_type: 'Explore' });
  await t('a subagent with a requested model shows it as expected before its first reply', async () => {
    const s = find(await state(), E1).subs[0];
    assert.deepStrictEqual([s.model, s.modelSource], ['Sonnet', 'expected']);
  });
  await ev(E1, 'SubagentStop', { agent_id: 'ex1', agent_type: 'Explore', agent_transcript_path: subT });
  await post(E1, 'Agent', {}, 'eg1');
  await wait(300);
  await t('model confirmed from the transcript wins over the requested one', async () => {
    const s = find(await state(), E1).subs[0];
    assert.deepStrictEqual([s.model, s.modelSource, s.modelFull], ['Haiku', 'confirmed', 'claude-haiku-4-5']);
  });
  await t('main model comes from the transcript (and effort from the status line)', async () => {
    await req('POST', '/statusline', { body: { session_id: E1.session_id, model: { display_name: 'Opus 4.7' }, effort: { level: 'high' } } });
    const m = find(await state(), E1).main;
    assert.deepStrictEqual([m.model, m.effort, m.modelSource, m.modelFull], ['Opus', 'high', 'confirmed', 'claude-opus-4-7']);
  });
  await t('a /model switch shows up as a change marker', async () => {
    await req('POST', '/statusline', { body: { session_id: E1.session_id, model: { display_name: 'Sonnet 4.6' } } });
    const s = find(await state(), E1);
    assert.deepStrictEqual([s.main.model, s.modelChanges.length && s.modelChanges[s.modelChanges.length - 1].from, s.modelChanges.length && s.modelChanges[s.modelChanges.length - 1].to], ['Sonnet', 'Opus', 'Sonnet']);
  });
  await t('the agent definition supplies an expected model, inherited otherwise', async () => {
    const F = sess('def');
    fs.mkdirSync(path.join(F.cwd, '.claude', 'agents'), { recursive: true });
    fs.writeFileSync(path.join(F.cwd, '.claude', 'agents', 'cheap-bot.md'), '---\nname: cheap-bot\nmodel: haiku\n---\nSECRET-AGENT-BODY\n');
    await ev(F, 'UserPromptSubmit');
    await pre(F, 'Agent', { subagent_type: 'cheap-bot', description: 'd' }, 'df1');
    await ev(F, 'SubagentStart', { agent_id: 'df', agent_type: 'cheap-bot' });
    await pre(F, 'Agent', { subagent_type: 'other', description: 'd' }, 'df2');
    await ev(F, 'SubagentStart', { agent_id: 'dg', agent_type: 'other' });
    await req('POST', '/statusline', { body: { session_id: F.session_id, model: { display_name: 'Opus' } } });
    const s = find(await state(), F);
    assert.deepStrictEqual(s.subs.map((x) => [x.model, x.modelSource]), [['Haiku', 'expected'], ['Opus', 'inherited']]);
    assert.ok(!JSON.stringify(s).includes('SECRET-AGENT-BODY'));
  });
  await t('agent panel returns brief and result for a subagent', async () => {
    const r = await req('GET', '/api/agent/' + E1.session_id + '/ex1');
    const j = r.json();
    assert.strictEqual(r.status, 200);
    assert.ok(j.brief.startsWith('BRIEF-TEXT') && j.result === 'RESULT-TEXT-FINAL' && j.state === 'done' && j.type === 'Explore', JSON.stringify(j));
    assert.ok(!/TOOL-OUTPUT/.test(r.text));
  });
  await t('agent panel for main: latest reply, no brief', async () => {
    const j = (await req('GET', '/api/agent/' + E1.session_id + '/main')).json();
    assert.ok(j.brief === null && j.result === 'MAIN-REPLY-TEXT', JSON.stringify(j));
  });
  await t('long text is capped at 20 000 characters', async () => {
    fs.appendFileSync(subT, line({ type: 'assistant', message: { id: 's3', role: 'assistant', content: [{ type: 'text', text: 'z'.repeat(30000) }], usage: { input_tokens: 1, output_tokens: 1 } } }));
    const j = (await req('GET', '/api/agent/' + E1.session_id + '/ex1')).json();
    assert.ok(j.result.length === 20000 && j.truncated === true);
  });
  await t('unknown session or agent gives 404', async () => {
    assert.strictEqual((await req('GET', '/api/agent/nope/main')).status, 404);
    assert.strictEqual((await req('GET', '/api/agent/' + E1.session_id + '/nope')).status, 404);
    assert.strictEqual((await req('GET', '/api/agent/%E0%A4%A/main')).status, 404);
  });
  const outside = path.join(TMP, 'outside.jsonl');
  fs.writeFileSync(outside, line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'OUTSIDE-SECRET' }] } }));
  const G = sess('evil');
  await ev(G, 'UserPromptSubmit', { transcript_path: outside });
  await ev(G, 'SubagentStart', { agent_id: 'evil1', agent_type: 'x' });
  await ev(G, 'SubagentStop', { agent_id: 'evil1', agent_type: 'x', agent_transcript_path: path.join(claudeDir, '..', 'outside.jsonl') });
  await t('a transcript path outside .claude is refused (main, and with ..)', async () => {
    for (const a of ['main', 'evil1']) {
      const r = await req('GET', '/api/agent/' + G.session_id + '/' + a);
      assert.strictEqual(r.status, 403, a); assert.ok(!/OUTSIDE-SECRET/.test(r.text));
    }
  });
  await t('a path that does not exist outside .claude is refused, not "not found"', async () => {
    const H = sess('evil2');
    await ev(H, 'UserPromptSubmit', { transcript_path: path.join(TMP, 'nope', 'x.jsonl') });
    assert.strictEqual((await req('GET', '/api/agent/' + H.session_id + '/main')).status, 403);
  });
  await t('a non-jsonl file inside .claude is refused', async () => {
    const H = sess('evil3'), f = path.join(claudeDir, 'settings.json');
    fs.writeFileSync(f, '{"k":"SETTINGS-SECRET"}');
    await ev(H, 'UserPromptSubmit', { transcript_path: f });
    const r = await req('GET', '/api/agent/' + H.session_id + '/main');
    assert.strictEqual(r.status, 403); assert.ok(!/SETTINGS-SECRET/.test(r.text));
  });
  await t('a symlink inside .claude that points outside is refused', async () => {
    const H = sess('evil4'), l = path.join(claudeDir, 'link.jsonl');
    try { fs.symlinkSync(outside, l); } catch (e) { console.log('       (symlink not permitted here, skipped)'); return; }
    await ev(H, 'UserPromptSubmit', { transcript_path: l });
    assert.strictEqual((await req('GET', '/api/agent/' + H.session_id + '/main')).status, 403);
  });
  await t('a transcript that does not exist yet inside .claude is a note, not an error', async () => {
    const H = sess('missing');
    await ev(H, 'UserPromptSubmit', { transcript_path: path.join(claudeDir, 'projects', 'p', 'later.jsonl') });
    const r = await req('GET', '/api/agent/' + H.session_id + '/main');
    assert.strictEqual(r.status, 200); assert.ok(r.json().notes.length);
  });
  await t('the log and the snapshot hold no brief, result or reply text', async () => {
    const all = fs.readdirSync(dirs.log).filter((f) => /\.jsonl$/.test(f)).map((f) => fs.readFileSync(path.join(dirs.log, f), 'utf8')).join('\n') + (await req('GET', '/api/state')).text + JSON.stringify(await detail(E1.session_id));
    for (const w of ['BRIEF-TEXT', 'RESULT-TEXT-FINAL', 'MAIN-REPLY-TEXT', 'MAIN-PROMPT-TEXT', 'TOOL-OUTPUT-TEXT', 'SECRET-PROMPT-TEXT']) assert.ok(!all.includes(w), w);
  });

  console.log('cost by agent type');
  await ev(E1, 'Stop');
  await wait(11000); // the 4 s tick scans twice: once to see the size, once to see it unchanged for 1.2 s
  await t('summaries: main at Stop, subagent after the transcript settles; totals match the cards', async () => {
    const j = (await req('GET', '/api/agent-types?range=today')).json();
    const sub = j.rows.find((r) => r.type === 'Explore'), main = j.rows.find((r) => r.type === 'main');
    assert.ok(sub && sub.runs === 1 && sub.model === 'Haiku', JSON.stringify(j.rows));
    assert.ok(main && main.model === 'Opus' && main.avgMs === null, JSON.stringify(main));
    const card = find(await state(), E1);
    assert.strictEqual(sub.tokens + main.tokens, card.tokens, 'tokens: panel ' + (sub.tokens + main.tokens) + ' vs cards ' + card.tokens);
    assert.ok(Math.abs(j.rows.reduce((n, r) => n + r.share, 0) - 1) < 1e-9);
    assert.strictEqual((await req('GET', '/api/agent-types?range=week')).json().range, 'week');
  });
  await t('the day log holds no text from the summary lines', () => {
    const all = fs.readdirSync(dirs.log).filter((f) => /\.jsonl$/.test(f)).map((f) => fs.readFileSync(path.join(dirs.log, f), 'utf8')).join('\n');
    assert.ok(/"internal":"agentsummary"/.test(all));
  });
  const typesBefore = JSON.stringify((await req('GET', '/api/agent-types?range=today')).json().rows);
  await stopServer(); await startServer();
  await t('agent type figures survive a restart without double counting', async () => {
    await wait(1500);
    assert.strictEqual(JSON.stringify((await req('GET', '/api/agent-types?range=today')).json().rows), typesBefore);
  });
  await t('a subagent summary is counted on the day it started', async () => {
    const F = sess('midnight');
    const start = new Date(); start.setDate(start.getDate() - 1); start.setHours(23, 59, 30, 0);
    const ts = start.getTime();
    for (const e of [{ hook_event_name: 'UserPromptSubmit' }, { hook_event_name: 'SubagentStart', agent_id: 'mn', agent_type: 'Late' }]) await hook(Object.assign({ ts }, F, e));
    await hook(Object.assign({ ts: ts + 45000 }, F, { hook_event_name: 'SubagentStop', agent_id: 'mn', agent_type: 'Late' }));
    await wait(10500);
    assert.ok(!(await req('GET', '/api/agent-types?range=today')).json().rows.some((r) => r.type === 'Late'), 'not today');
    assert.ok((await req('GET', '/api/agent-types?range=week')).json().rows.some((r) => r.type === 'Late'), 'in the week');
  });

  console.log('snapshot size');
  await t('10 sessions with subagents and full trails stay under 100 KB', async () => {
    for (let n = 0; n < 10; n++) {
      const S = sess('big' + n);
      await ev(S, 'UserPromptSubmit');
      for (let k = 0; k < 4; k++) {
        const a = { agent_id: 'bg' + k, agent_type: 'general-purpose' };
        await pre(S, 'Agent', { subagent_type: 'general-purpose', description: 'Task number ' + k + ' with a reasonably long description' }, 'bga' + k);
        await ev(S, 'SubagentStart', a);
        for (let m = 0; m < 10; m++) { await pre(S, 'Read', { file_path: 'src/module' + m + '/file' + k + '.js' }, 'br' + k + m, a); await post(S, 'Read', { file_path: 'src/module' + m + '/file' + k + '.js' }, 'br' + k + m, a); }
      }
      for (let m = 0; m < 10; m++) { await pre(S, 'Bash', { command: 'git log --oneline -n ' + m }, 'bm' + m); await post(S, 'Bash', { command: 'git log --oneline -n ' + m }, 'bm' + m); }
    }
    const r = await req('GET', '/api/state');
    console.log('       snapshot: ' + (r.buf.length / 1024).toFixed(1) + ' KB, ' + r.json().sessions.length + ' sessions');
    assert.ok(r.buf.length < 100 * 1024);
  });

  console.log('themes: list, install, export');
  const themes = async () => (await req('GET', '/api/themes')).json();
  const install = (buf, q) => req('POST', '/api/themes/install' + (q || ''), { body: buf, headers: Object.assign({ 'Content-Type': 'application/zip' }, ORIGIN) });
  const outsideBefore = fs.readdirSync(TMP).sort().join();
  await t('install: ../evil.css, a .js file, a symlink, an absolute path, oversize and a bad CRC are all rejected, nothing unpacked', async () => {
    const crcBad = themeZip('crc', 1); crcBad.writeUInt32LE(1, cdOf(crcBad) + 16);
    const symZ = writeZip([{ name: 'sy/theme.json', data: themeFiles('sy', 1)[0].data }, { name: 'sy/a.css', data: Buffer.from('x') }]);
    // patch the second central entry to be a symlink
    let p = cdOf(symZ); p += 46 + 'sy/theme.json'.length; symZ.writeUInt16LE((3 << 8) | 20, p + 4); symZ.writeUInt32LE((0xA1FF << 16) >>> 0, p + 38);
    const cases = { evil: themeZip('evil', 1, [{ name: '../evil.css', data: Buffer.from('x') }]), js: themeZip('js', 1, [{ name: 'run.js', data: Buffer.from('x') }]), abs: writeZip(themeFiles('abs', 1).map((f) => ({ name: f.name, data: f.data })).concat([{ name: '/abs.css', data: Buffer.from('x') }])),
      big: themeZip('big', 1, [{ name: 'huge.css', data: Buffer.alloc(6 * 1024 * 1024, 'a') }]), crc: crcBad, sym: symZ, script: themeZip('script', 1, [{ name: 'templates/session.html', data: Buffer.from('<div><script>alert(1)</script></div>') }]) };
    for (const k of Object.keys(cases)) {
      const r = await install(cases[k], '?name=' + k + '.zip');
      assert.strictEqual(r.status, 422, k + ' got ' + r.status + ' ' + r.text);
      assert.ok(r.json().ok === false && r.json().report.length, k);
    }
    const ids = (await themes()).map((x) => x.id);
    assert.ok(!ids.some((i) => ['evil', 'js', 'abs', 'big', 'crc', 'sym', 'script'].includes(i)), ids.join());
    assert.strictEqual(fs.readdirSync(TMP).sort().join(), outsideBefore, 'nothing written outside the temp folders');
    assert.ok(!fs.existsSync(path.join(dirs.themes, 'evil.css')) && !fs.existsSync(path.join(TMP, 'evil.css')));
    const rej = fs.readdirSync(path.join(dirs.themes, '_rejected'));
    assert.ok(rej.includes('script.zip') && rej.includes('script.txt'), rej.join());
    assert.ok(/script/.test(fs.readFileSync(path.join(dirs.themes, '_rejected', 'script.txt'), 'utf8')));
    assert.ok(!fs.existsSync(path.join(dirs.themes, '_staging')) || fs.readdirSync(path.join(dirs.themes, '_staging')).length === 0, 'staging cleaned');
  });
  await t('install: a built-in id cannot be replaced; bad layout and bad id are refused', async () => {
    assert.strictEqual((await install(themeZip('neon', 9))).status, 422);
    assert.strictEqual((await install(writeZip([{ name: 'a/x.css', data: Buffer.from('x') }]))).status, 422);
    assert.strictEqual((await install(themeZip('Bad_Id', 1))).status, 422);
    assert.strictEqual((await install(Buffer.from('nope'))).status, 422);
    assert.strictEqual((await install(writeZip([{ name: 'a/theme.json', data: Buffer.from('{}') }, { name: 'b/theme.json', data: Buffer.from('{}') }]))).status, 422);
  });
  let installed;
  await t('install: a valid zip lands in themes/<id>/, the zip moves to _installed, and it is listed', async () => {
    installed = themeZip('mytheme', 1, [{ name: 'theme.css', data: Buffer.from('.a{color:red}') }, { name: 'templates/session.html', data: Buffer.from('<div>{{name}}</div>') }]);
    const r = await install(installed);
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual([r.json().id, r.json().version, r.json().replaced], ['mytheme', 1, false]);
    assert.ok(fs.existsSync(path.join(dirs.themes, 'mytheme', 'theme.json')) && fs.existsSync(path.join(dirs.themes, '_installed', 'mytheme-v1.zip')));
    const e = (await themes()).find((x) => x.id === 'mytheme');
    assert.ok(e && e.name === 'mytheme' && e.layout === true && e.builtin === false && e.swatches.length === 4 && e.error === '', JSON.stringify(e));
    assert.strictEqual((await req('GET', '/themes/mytheme/theme.css')).status, 200);
  });
  await t('install: same version needs confirmation, force replaces, higher version keeps a backup', async () => {
    let r = await install(installed);
    assert.strictEqual(r.status, 409); assert.strictEqual(r.json().needsConfirm, true);
    r = await install(installed, '?force=1');
    assert.strictEqual(r.status, 200);
    r = await install(themeZip('mytheme', 2));
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json().replaced, true);
    assert.ok(fs.existsSync(path.join(dirs.themes, '_backup', 'mytheme-v1', 'theme.json')));
    assert.strictEqual((await install(themeZip('mytheme', 1))).status, 409);
  });
  await t('export then install on a clean tree gives identical files', async () => {
    const ex = await req('GET', '/api/themes/mytheme/export');
    assert.strictEqual(ex.status, 200);
    assert.ok(/attachment; filename="mytheme-v2\.zip"/.test(ex.headers['content-disposition']));
    const names = readZip(ex.buf).map((e) => e.name);
    assert.ok(names.every((n) => n.startsWith('mytheme/')) && names.includes('mytheme/theme.json'));
    fs.rmSync(path.join(dirs.themes, 'mytheme'), { recursive: true });
    const r = await install(ex.buf);
    assert.strictEqual(r.status, 200, r.text);
    const again = await req('GET', '/api/themes/mytheme/export');
    assert.ok(again.buf.equals(ex.buf), 'second export is byte-identical');
    assert.strictEqual((await req('GET', '/api/themes/..%2f..%2fx/export')).status, 404);
    assert.strictEqual((await req('GET', '/api/themes/nothere/export')).status, 404);
  });
  await t('a zip dropped into themes/ is installed within 2 seconds; a bad one is moved to _rejected', async () => {
    fs.writeFileSync(path.join(dirs.themes, 'dropped.zip'), themeZip('dropped', 1));
    fs.writeFileSync(path.join(dirs.themes, 'evil-drop.zip'), themeZip('evildrop', 1, [{ name: 'x.js', data: Buffer.from('1') }]));
    const t0 = Date.now();
    let found = false;
    while (Date.now() - t0 < 2000 && !found) { await wait(100); found = (await themes()).some((x) => x.id === 'dropped'); }
    assert.ok(found, 'not listed after ' + (Date.now() - t0) + ' ms');
    assert.ok(Date.now() - t0 <= 2000);
    await wait(600);
    assert.ok(!fs.existsSync(path.join(dirs.themes, 'dropped.zip')) && !fs.existsSync(path.join(dirs.themes, 'evil-drop.zip')));
    assert.ok(fs.existsSync(path.join(dirs.themes, '_rejected', 'evil-drop.txt')));
    assert.ok(!(await themes()).some((x) => x.id === 'evildrop'));
  });
  await t('a theme folder dropped in while running is listed within 2 seconds, and a "theme" event is sent', async () => {
    const events = [];
    const sse = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => { res.on('data', (c) => { const m = String(c).match(/event: theme\ndata: (.*)/); if (m) events.push(JSON.parse(m[1])); }); });
    await wait(300);
    fs.mkdirSync(path.join(dirs.themes, 'colors'), { recursive: true });
    fs.writeFileSync(path.join(dirs.themes, 'colors', 'theme.json'), JSON.stringify({ name: 'Colors', version: 1, contract: 1, mode: 'dark' }));
    const t0 = Date.now(); let found = false;
    while (Date.now() - t0 < 2000 && !found) { await wait(100); found = (await themes()).some((x) => x.id === 'colors'); }
    assert.ok(found);
    await wait(800);
    fs.writeFileSync(path.join(dirs.themes, 'colors', 'theme.json'), JSON.stringify({ name: 'Colors', version: 2, contract: 1, mode: 'dark' }));
    await wait(1200);
    sse.destroy();
    assert.deepStrictEqual(events.map((e) => e.id + ':' + e.change), ['colors:added', 'colors:changed']);
    assert.strictEqual((await themes()).find((x) => x.id === 'colors').version, 2, 'listing refreshed after edit');
  });
  await t('folders starting with _ are never themes', async () => assert.ok(!(await themes()).some((x) => x.id.startsWith('_'))));
  await t('an oversized upload is refused with 413 and JSON', async () => {
    // Declare a 26 MB body but send only a little of it: the server must refuse on Content-Length
    // alone. Pushing the whole body races the server's early close and fails with EPIPE on Linux.
    const r = await new Promise((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port: PORT, path: '/api/themes/install', method: 'POST', headers: Object.assign({ 'Content-Type': 'application/zip', 'Content-Length': 26 * 1024 * 1024 }, ORIGIN) }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => { rq.destroy(); const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode, json: () => JSON.parse(text) }); });
      });
      rq.on('error', (e) => { if (e.code !== 'ECONNRESET' && e.code !== 'EPIPE') reject(e); });
      rq.write(Buffer.alloc(64 * 1024, 1));
    });
    assert.strictEqual(r.status, 413); assert.strictEqual(r.json().ok, false);
  });

  console.log('notices (SSE)');
  await t('permission request emits one notice with an id; reconnect does not replay it', async () => {
    const got = [];
    const open = () => new Promise((resolve) => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => { res.on('data', (c) => { const s = String(c); const re = /id: (\d+)\nevent: notice\ndata: (.*)/g; let m; while ((m = re.exec(s))) got.push(JSON.parse(m[2])); }); resolve(r); }); });
    const c1 = await open();
    const S = sess('notice');
    await ev(S, 'UserPromptSubmit');
    await hook(Object.assign({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'n1' }, S));
    await wait(400);
    c1.destroy();
    const n = got.filter((x) => x.sid === S.session_id);
    assert.strictEqual(n.length, 1); assert.strictEqual(n[0].kind, 'ask'); assert.ok(n[0].id > 1e15);
    const before = got.length;
    const c2 = await open(); await wait(400); c2.destroy();
    assert.strictEqual(got.length, before, 'no replay on reconnect');
  });
  await t('notice ids increase; turn finished only past notifyTurnSeconds; failure always', async () => {
    const got = [];
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => { res.on('data', (c) => { const re = /event: notice\ndata: (.*)/g; let m; const s = String(c); while ((m = re.exec(s))) got.push(JSON.parse(m[1])); }); });
    await wait(300);
    const S = sess('turn');
    await ev(S, 'UserPromptSubmit'); await ev(S, 'Stop'); // short turn
    const L = sess('long');
    await hook(Object.assign({ hook_event_name: 'UserPromptSubmit', ts: Date.now() - 90000 }, L)); await ev(L, 'Stop');
    const X = sess('failed');
    await ev(X, 'UserPromptSubmit'); await ev(X, 'StopFailure');
    await wait(400); r.destroy();
    const kinds = got.map((x) => x.kind + ':' + x.sid.split('-')[1]);
    assert.deepStrictEqual(kinds, ['done:long', 'fail:failed']);
    assert.ok(got[1].id > got[0].id);
  });

  await stopServer();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); stopServer().then(() => process.exit(1)); });
