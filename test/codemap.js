'use strict';
// Code map tests: node test/codemap.js. Builds a throwaway git repo, starts a real server on a spare port with a temp
// log folder, sends hook events, and checks the map's structure, live layers, blast radius, tests and 7-day hotspots.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ops-codemap-'));
const PORT = 4960 + Math.floor(Math.random() * 30);
const LOG = path.join(TMP, 'log'), REPO = path.join(TMP, 'demo-shop');
fs.mkdirSync(LOG, { recursive: true });
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the throwaway repo ----------
const put = (rel, text) => { const f = path.join(REPO, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const g = (...a) => execFileSync('git', a, { cwd: REPO, stdio: 'ignore' });
fs.mkdirSync(REPO, { recursive: true });
put('src/cart.js', "const price = require('./price');\nmodule.exports = { total: (xs) => xs.reduce((a, x) => a + price.of(x), 0) };\n");
put('src/price.js', "module.exports = { of: (x) => x.p };\n");
put('src/api/orders.ts', "import { total } from '../cart';\nexport const order = (xs: any[]) => total(xs);\n");
put('src/ui/app.js', "import '../api/orders';\nimport './app.css';\n");
put('src/ui/app.css', "@import './base.css';\nbody{}\n");
put('src/ui/base.css', 'html{}\n');
put('index.html', '<script src="/src/ui/app.js"></script>\n');
put('test/cart.test.js', "const cart = require('../src/cart');\n");
put('tools/report.py', 'from tools import helpers\n');
put('tools/helpers.py', 'X = 1\n');
put('logo.png', Buffer.from([137, 80, 78, 71, 0, 0, 0, 0]));
put('node_modules/x/index.js', 'ignored\n');
put('.gitignore', 'node_modules/\n');
g('init'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'T'); g('add', '-A'); g('commit', '-m', 'init');
put('src/cart.js', fs.readFileSync(path.join(REPO, 'src/cart.js'), 'utf8') + '// one\n// two\n');
put('src/new.js', 'a\nb\nc\n');

// a 7-day log line from yesterday, as the server writes them
const y = new Date(Date.now() - 86400000), dk = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
fs.writeFileSync(path.join(LOG, dk + '.jsonl'), [1, 2, 3].map((n) => JSON.stringify({ ts: y.getTime() + n, hook_event_name: 'PostToolUse', session_id: 'old-' + n, cwd: REPO, tool_name: 'Edit', tool_input: { file_path: path.join(REPO, 'src', 'price.js') } })).join('\n') + '\n');

// ---------- server ----------
let child;
function start() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, { AGENT_OPS_PORT: String(PORT), AGENT_OPS_LOG_DIR: LOG, AGENT_OPS_THEMES_DIR: path.join(TMP, 'themes'), AGENT_OPS_CLAUDE_DIR: path.join(TMP, 'claude'), AGENT_OPS_TOKEN: 'tok', AGENT_OPS_ALLOW_TS: '1' }) });
    let out = ''; child.stdout.on('data', (x) => { out += x; if (/running at/.test(out)) resolve(); }); child.stderr.on('data', (x) => { out += x; });
    child.on('exit', (c) => { if (!/running at/.test(out)) reject(new Error('server exited ' + c + ': ' + out)); });
  });
}
function req(method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const b = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: Object.assign(b ? { 'Content-Type': 'application/json', 'Content-Length': b.length } : {}, headers) }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (x) => { s += x; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) { /* not json */ } resolve({ status: res.statusCode, json: j }); });
    });
    r.on('error', reject); r.end(b);
  });
}
const S = { session_id: 'cm-1', cwd: REPO };
const hook = (o) => req('POST', '/hook', Object.assign({}, S, o));
const tool = async (name, file, agent, id) => {
  const ti = { file_path: path.join(REPO, file) };
  await hook(Object.assign({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: ti, tool_use_id: id }, agent || {}));
  await hook(Object.assign({ hook_event_name: 'PostToolUse', tool_name: name, tool_input: ti, tool_use_id: id }, agent || {}));
};

(async () => {
  await start();
  let repoId = '';
  try {
    await hook({ hook_event_name: 'UserPromptSubmit' });
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'ui-builder', description: 'x' }, tool_use_id: 'a1' });
    await hook({ hook_event_name: 'SubagentStart', agent_id: 's1', agent_type: 'ui-builder' });
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'theme-writer', description: 'y' }, tool_use_id: 'a2' });
    await hook({ hook_event_name: 'SubagentStart', agent_id: 's2', agent_type: 'theme-writer' });
    await tool('Read', 'src/price.js', null, 'r1');
    await tool('Read', 'src/api/orders.ts', { agent_id: 's1', agent_type: 'ui-builder' }, 'r2');
    await tool('Edit', 'src/cart.js', { agent_id: 's1', agent_type: 'ui-builder' }, 'e1');
    await tool('Edit', 'src/cart.js', { agent_id: 's2', agent_type: 'theme-writer' }, 'e2');
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 'b1' });
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 'b1' });
    await wait(300);

    await t('the repository is listed', async () => {
      const r = await req('GET', '/api/codemap/repos');
      assert.strictEqual(r.status, 200);
      const x = r.json.repos.find((z) => z.name === 'demo-shop');
      assert.ok(x, JSON.stringify(r.json)); assert.strictEqual(x.source, 'local'); assert.ok(x.live >= 1);
      repoId = x.id;
    });
    await t('structure lists tracked and untracked files, skips ignored ones, counts lines', async () => {
      const r = await req('GET', '/api/codemap?repo=' + repoId);
      assert.strictEqual(r.status, 200);
      const f = new Map(r.json.files.map((x) => [x[0], x]));
      assert.ok(f.has('src/new.js') && f.has('src/cart.js') && f.has('logo.png'));
      assert.ok(!Array.from(f.keys()).some((k) => k.startsWith('node_modules')));
      assert.strictEqual(f.get('src/new.js')[1], 3);
      assert.strictEqual(f.get('logo.png')[2], 1);
      assert.strictEqual(f.get('test/cart.test.js')[3], 1);
      assert.ok(r.json.scanId && r.json.git);
    });
    await t('blast radius follows require, import, html script and css @import', async () => {
      const a = (await req('GET', '/api/codemap/file?repo=' + repoId + '&path=src/price.js')).json;
      assert.deepStrictEqual(a.importers, ['src/cart.js']);
      assert.strictEqual(a.blastTotal, 5, JSON.stringify(a)); // cart, test, orders, app.js, index.html
      const c = (await req('GET', '/api/codemap/file?repo=' + repoId + '&path=src/ui/base.css')).json;
      assert.deepStrictEqual(c.importers, ['src/ui/app.css']);
      const p = (await req('GET', '/api/codemap/file?repo=' + repoId + '&path=tools/helpers.py')).json;
      assert.deepStrictEqual(p.importers, ['tools/report.py']);
    });
    await t('tests that import a file count as covering it', async () => {
      const a = (await req('GET', '/api/codemap/file?repo=' + repoId + '&path=src/cart.js')).json;
      assert.deepStrictEqual(a.tests, ['test/cart.test.js']);
      assert.ok(a.lastCommit > 0);
      const b = (await req('GET', '/api/codemap/file?repo=' + repoId + '&path=src/new.js')).json;
      assert.strictEqual(b.testCount, 0);
    });
    await t('live layers: editing, reading, collision, agents and trails', async () => {
      const L = (await req('GET', '/api/codemap/live?repo=' + repoId)).json;
      const f = new Map(L.files.map((x) => [x.rel, x]));
      assert.ok(f.get('src/cart.js').editing && f.get('src/cart.js').collision, JSON.stringify(f.get('src/cart.js')));
      assert.ok(f.get('src/price.js').read && !f.get('src/price.js').editing);
      const ui = L.agents.find((a) => a.name === 'ui-builder');
      assert.ok(ui && ui.at === 'src/cart.js'); assert.deepStrictEqual(ui.trail.map((x) => x.rel), ['src/api/orders.ts', 'src/cart.js']);
      assert.ok(L.checks.test && L.checks.test.ok);
    });
    await t('uncommitted changes with line counts', async () => {
      const L = (await req('GET', '/api/codemap/live?repo=' + repoId)).json;
      const c = new Map(L.changes.map((x) => [x.rel, x]));
      assert.strictEqual(c.get('src/cart.js').add, 2);
      assert.ok(c.get('src/new.js').untracked); assert.strictEqual(c.get('src/new.js').add, 3);
    });
    await t('7-day hotspots come from the day logs', async () => {
      const L = (await req('GET', '/api/codemap/live?repo=' + repoId)).json;
      const h = L.hot.find((x) => x.rel === 'src/price.js');
      assert.ok(h, JSON.stringify(L.hot)); assert.strictEqual(h.edits, 3); assert.strictEqual(h.agents, 3); assert.strictEqual(h.days.length, 7); assert.strictEqual(h.days[5], 3);
    });
    await t('bad input is refused', async () => {
      assert.strictEqual((await req('GET', '/api/codemap?repo=nope')).status, 404);
      assert.strictEqual((await req('GET', '/api/codemap/file?repo=' + repoId + '&path=../../etc/passwd')).status, 400);
      assert.strictEqual((await req('POST', '/api/codemap/github', { repo: 'a/b' })).status, 403);
      const r = await req('POST', '/api/codemap/github', { repo: 'not a repo' }, { Origin: 'http://127.0.0.1:' + PORT, 'X-AO-Token': 'tok' });
      assert.strictEqual(r.status, 400);
    });
    await t('a cross-site page cannot read the map', async () => {
      assert.strictEqual((await req('GET', '/api/codemap/repos', null, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    });
  } finally {
    child.kill();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
