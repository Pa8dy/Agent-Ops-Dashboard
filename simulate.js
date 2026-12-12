'use strict';
// Sends a scripted set of fake events to the dashboard so you can see it working
// without running Claude Code. Usage: node simulate.js [scenario] [--fast]   (server.js must be running)
// Scenarios: parallel, loop, background, longwait, permission, churn, approve, away, codex, projects, codemap. No scenario runs the full demo.
// Port: --port N, else AGENT_OPS_PORT, else config.json. Port 4777 (your real dashboard) is refused unless you pass --real.
// projects writes dated log files into --log-dir (it does not post). Use --log-dir with a temp folder, never your real log/.
// --fast back-dates events so long waits show at once; start the server with AGENT_OPS_ALLOW_TS=1 for that.
// It also creates two throwaway git repos in your temp folder so the branch panel has something to show.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch (e) { /* defaults */ }
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.findIndex((a) => a === '--' + n || a.startsWith('--' + n + '=')); if (i < 0) return undefined; return argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : argv[i + 1]; };
const port = Number(opt('port')) || Number(process.env.AGENT_OPS_PORT) || cfg.port || 4777;
const REAL = argv.includes('--real');
const FAST = argv.includes('--fast');
const ago = (ms) => (FAST ? Date.now() - ms : undefined);

// Resolves { status, text } (status 0 if the dashboard is unreachable). A held /permission request can take a minute.
function call(method, url, ev, timeout) {
  return new Promise((resolve) => {
    const body = ev === undefined ? null : JSON.stringify(ev);
    const req = http.request({ host: '127.0.0.1', port, path: url, method, timeout: timeout || 10000, headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', (e) => { console.error('Could not reach the dashboard on port ' + port + ': ' + e.message); resolve({ status: 0, text: '' }); });
    req.end(body);
  });
}
const post = (url, ev, timeout) => call('POST', url, ev, timeout);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- demo repos ----
const demoRoot = path.join(os.tmpdir(), 'agent-ops-demo');
const repoA = path.join(demoRoot, 'demo-api-service');
const repoB = path.join(demoRoot, 'demo-infra-scripts');
function setupRepos() {
  const g = (cwd, args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  const put = (cwd, rel, text) => { const f = path.join(cwd, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  try {
    fs.rmSync(demoRoot, { recursive: true, force: true });
    fs.mkdirSync(demoRoot, { recursive: true });
    const remote = path.join(demoRoot, 'remote.git');
    g(demoRoot, ['init', '--bare', remote]);
    for (const [dir, files] of [[repoA, ['src/routes/orders.ts', 'src/services/orders.ts']], [repoB, ['deploy/backup.sh']]]) {
      fs.mkdirSync(dir, { recursive: true });
      g(dir, ['init']);
      g(dir, ['config', 'user.email', 'demo@example.com']); g(dir, ['config', 'user.name', 'Demo']);
      files.forEach((f) => put(dir, f, '// demo\n'));
      g(dir, ['add', '-A']); g(dir, ['commit', '-m', 'Initial commit']);
      g(dir, ['branch', '-M', 'main']);
    }
    // Repo A: a feature branch with an upstream, two unpushed commits, and some uncommitted work.
    g(repoA, ['remote', 'add', 'origin', remote]); g(repoA, ['push', '-u', 'origin', 'main']);
    g(repoA, ['checkout', '-b', 'feature/order-validation']); g(repoA, ['push', '-u', 'origin', 'feature/order-validation']);
    for (const n of [1, 2]) { put(repoA, 'src/services/orders.ts', '// demo\n// change ' + n + '\n'); g(repoA, ['commit', '-am', 'Validate order totals, step ' + n]); }
    put(repoA, 'src/routes/orders.ts', '// demo\n// edited\n');
    put(repoA, 'src/middleware/auth.ts', '// staged\n'); g(repoA, ['add', 'src/middleware/auth.ts']);
    put(repoA, 'notes.md', 'scratch\n');
    g(repoA, ['worktree', 'add', path.join(demoRoot, 'demo-api-service-hotfix'), '-b', 'hotfix/login-timeout']);
    // Repo B: a local-only branch with a dirty file.
    g(repoB, ['checkout', '-b', 'chore/backup-script']);
    put(repoB, 'deploy/backup.sh', '#!/bin/sh\necho changed\n');
    return true;
  } catch (e) {
    console.log('Could not create demo repos (is git installed?). The branch panel will be empty. ' + e.message);
    return false;
  }
}

const A = { session_id: 'demo-aaaa-1111', cwd: repoA };
const A2 = { session_id: 'demo-cccc-3333', cwd: repoA };
const B = { session_id: 'demo-bbbb-2222', cwd: repoB };
const ev = (s, name, extra) => Object.assign({ hook_event_name: name }, s, extra || {});
const tool = (s, phase, name, input, id, agent, resp) => ev(s, phase, Object.assign({ tool_name: name, tool_input: input, tool_use_id: id }, agent || {}, resp ? { tool_response: resp } : {}));
const ordersFile = path.join(repoA, 'src', 'routes', 'orders.ts');
const inFive = Math.floor(Date.now() / 1000) + 2.5 * 3600, inWeek = Math.floor(Date.now() / 1000) + 3.2 * 86400;
const limitsPost = (five, seven, s, ctx) => post('/statusline', { session_id: s.session_id, cwd: s.cwd, model: { display_name: 'Opus' }, effort: { level: 'high' },
  context_window: { used_percentage: ctx }, cost: { total_lines_added: 120, total_lines_removed: 34 },
  rate_limits: { five_hour: { used_percentage: five, resets_at: inFive }, seven_day: { used_percentage: seven, resets_at: inWeek } } });

async function demo() {
  console.log('Creating demo repos in ' + demoRoot + ' ...');
  setupRepos();
  console.log('Sending demo events for about 45 seconds...');
  const a1 = { agent_id: 'ag1', agent_type: 'Explore' }, a2 = { agent_id: 'ag2', agent_type: 'code-reviewer' }, a3 = { agent_id: 'ag3', agent_type: 'test-runner' };
  await post('/hook', ev(A, 'UserPromptSubmit'));
  await post('/hook', ev(B, 'UserPromptSubmit'));
  await post('/hook', ev(A2, 'UserPromptSubmit'));
  await limitsPost(41, 63, A, 34); await limitsPost(41, 63, B, 12); await limitsPost(41, 63, A2, 8);
  await wait(1000);
  await post('/hook', tool(A, 'PreToolUse', 'Read', { file_path: 'src/routes/index.ts' }, 't1'));
  await post('/hook', tool(B, 'PreToolUse', 'Read', { file_path: 'deploy/backup.sh' }, 'u1'));
  await wait(1500);
  await post('/hook', tool(A, 'PostToolUse', 'Read', { file_path: 'src/routes/index.ts' }, 't1'));
  await post('/hook', tool(B, 'PostToolUse', 'Read', { file_path: 'deploy/backup.sh' }, 'u1'));
  await post('/hook', tool(B, 'PreToolUse', 'Bash', { command: 'npm run build' }, 'u3'));
  await post('/hook', tool(B, 'PostToolUse', 'Bash', { command: 'npm run build' }, 'u3'));
  await post('/hook', tool(A, 'PreToolUse', 'Agent', { subagent_type: 'Explore', description: 'Find order validation code' }, 'g1'));
  await post('/hook', tool(A, 'PreToolUse', 'Agent', { subagent_type: 'code-reviewer', description: 'Review the orders route' }, 'g2'));
  await post('/hook', tool(A, 'PreToolUse', 'Agent', { subagent_type: 'test-runner', description: 'Run the orders tests' }, 'g3'));
  await post('/hook', ev(A, 'SubagentStart', a1));
  await post('/hook', ev(A, 'SubagentStart', a2));
  await post('/hook', ev(A, 'SubagentStart', a3));
  await post('/hook', tool(B, 'PreToolUse', 'Bash', { command: 'rm -rf ./dist' }, 'u2'));
  await post('/hook', tool(B, 'PermissionRequest', 'Bash', { command: 'rm -rf ./dist' }, 'u2'));
  // Two sessions edit the same file: the dashboard raises a collision warning.
  await post('/hook', tool(A, 'PreToolUse', 'Edit', { file_path: ordersFile }, 'e1', a2));
  await post('/hook', tool(A2, 'PreToolUse', 'Edit', { file_path: ordersFile }, 'e2'));
  await post('/hook', tool(A, 'PostToolUse', 'Edit', { file_path: ordersFile }, 'e1', a2));
  await post('/hook', tool(A2, 'PostToolUse', 'Edit', { file_path: ordersFile }, 'e2'));
  const steps = [
    [a1, 'Grep', { pattern: 'validateOrder' }], [a2, 'Read', { file_path: 'src/routes/orders.ts' }], [a3, 'Bash', { command: 'npm test -- orders' }],
    [a1, 'Read', { file_path: 'src/services/orders.ts' }], [a2, 'Bash', { command: 'git diff main' }], [a1, 'Glob', { pattern: '**/*.spec.ts' }],
    [a2, 'Read', { file_path: 'src/middleware/auth.ts' }], [a1, 'Read', { file_path: 'src/db/schema.ts' }]
  ];
  let n = 0;
  for (const [ag, name, input] of steps) {
    const id = 's' + (n++);
    await post('/hook', tool(A, 'PreToolUse', name, input, id, ag));
    await wait(1400);
    // The test run fails once, so the TEST badge shows a failure.
    await post('/hook', tool(A, name === 'Bash' && /npm test/.test(input.command) ? 'PostToolUseFailure' : 'PostToolUse', name, input, id, ag));
    if (n === 4) { await post('/hook', tool(B, 'PostToolUse', 'Bash', { command: 'rm -rf ./dist' }, 'u2')); }
    if (n === 5) await limitsPost(42, 63, A, 36);
  }
  await post('/hook', ev(A, 'SubagentStop', a1));
  await post('/hook', tool(A, 'PostToolUse', 'Agent', { subagent_type: 'Explore' }, 'g1'));
  await post('/hook', ev(B, 'Stop'));
  await wait(4000);
  await post('/hook', ev(A, 'SubagentStop', a2));
  await post('/hook', tool(A, 'PostToolUse', 'Agent', { subagent_type: 'code-reviewer' }, 'g2'));
  await wait(5000);
  await post('/hook', ev(A, 'SubagentStop', a3));
  await post('/hook', tool(A, 'PostToolUse', 'Agent', { subagent_type: 'test-runner' }, 'g3'));
  await wait(1000);
  await post('/hook', tool(A, 'PreToolUse', 'Bash', { command: 'npm run lint' }, 't8'));
  await post('/hook', tool(A, 'PostToolUse', 'Bash', { command: 'npm run lint' }, 't8'));
  await post('/hook', tool(A, 'PreToolUse', 'Edit', { file_path: ordersFile }, 't9'));
  await wait(3000);
  await post('/hook', tool(A, 'PostToolUse', 'Edit', { file_path: ordersFile }, 't9'));
  await wait(2000);
  await post('/hook', ev(A, 'Stop'));
  await post('/hook', ev(A2, 'Stop'));
  await wait(3000);
  await post('/hook', ev(A, 'SessionEnd'));
  await post('/hook', ev(A2, 'SessionEnd'));
  await post('/hook', ev(B, 'SessionEnd'));
  console.log('Demo finished. The demo sessions disappear from the dashboard after two minutes.');
  console.log('Demo repos are in ' + demoRoot + ' and can be deleted any time.');
}

// ---- named scenarios: each one exercises a feature and its alert ----
const scn = (name) => ({ session_id: 'sim-' + name + '-' + Date.now().toString(36), cwd: path.join(demoRoot, 'scenario-' + name) });
const T = (s, phase, name, input, id, agent, resp, ts) => Object.assign(tool(s, phase, name, input, id, agent, resp), ts ? { ts } : {});
const E = (s, name, extra, ts) => Object.assign(ev(s, name, extra), ts ? { ts } : {});
const scenarios = {
  // Two subagents start together and overlap; the main lane is shaded as waiting while they run.
  async parallel() {
    const S = scn('parallel'), a = { agent_id: 'p1', agent_type: 'Explore' }, b = { agent_id: 'p2', agent_type: 'general-purpose' };
    await post('/hook', E(S, 'UserPromptSubmit'));
    await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: 'Explore', description: 'Map the repo' }, 'pg1'));
    await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: 'general-purpose', description: 'Draft the notes', model: 'haiku' }, 'pg2'));
    await post('/hook', E(S, 'SubagentStart', a)); await post('/hook', E(S, 'SubagentStart', b));
    for (let n = 0; n < 4; n++) {
      for (const [ag, name, input] of [[a, 'Grep', { pattern: 'router' }], [b, 'Read', { file_path: 'docs/notes.md' }]]) {
        await post('/hook', T(S, 'PreToolUse', name, input, 'pt' + n + ag.agent_id, ag)); await wait(700);
        await post('/hook', T(S, 'PostToolUse', name, input, 'pt' + n + ag.agent_id, ag));
      }
    }
    await post('/hook', E(S, 'SubagentStop', a)); await post('/hook', T(S, 'PostToolUse', 'Agent', {}, 'pg1'));
    await wait(1500);
    await post('/hook', E(S, 'SubagentStop', b)); await post('/hook', T(S, 'PostToolUse', 'Agent', {}, 'pg2'));
    await post('/hook', E(S, 'Stop'));
  },
  // The same command fails three times: LOOPING on the third failure, cleared by a success.
  async loop() {
    const S = scn('loop'), a = { agent_id: 'l1', agent_type: 'test-runner' };
    await post('/hook', E(S, 'UserPromptSubmit'));
    await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: 'test-runner', description: 'Run and fix unit tests' }, 'lg1'));
    await post('/hook', E(S, 'SubagentStart', a));
    for (let n = 1; n <= 3; n++) {
      await post('/hook', T(S, 'PreToolUse', 'Bash', { command: 'npm test' }, 'lb' + n, a)); await wait(600);
      await post('/hook', T(S, 'PostToolUseFailure', 'Bash', { command: 'npm test' }, 'lb' + n, a));
      console.log('npm test failed ' + n + (n === 3 ? ' times: LOOPING should be raised now' : ' time(s)'));
    }
    await wait(6000);
    await post('/hook', T(S, 'PreToolUse', 'Bash', { command: 'npm test' }, 'lb4', a)); await wait(600);
    await post('/hook', T(S, 'PostToolUse', 'Bash', { command: 'npm test' }, 'lb4', a));
    console.log('npm test passed: LOOPING should clear');
    await post('/hook', E(S, 'SubagentStop', a)); await post('/hook', T(S, 'PostToolUse', 'Agent', {}, 'lg1')); await post('/hook', E(S, 'Stop'));
  },
  // A background agent is drawn dashed and does not make the main lane wait.
  async background() {
    const S = scn('background'), a = { agent_id: 'b1', agent_type: 'code-reviewer' };
    await post('/hook', E(S, 'UserPromptSubmit'));
    await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: 'code-reviewer', description: 'Review in the background', run_in_background: true }, 'bg1'));
    await post('/hook', E(S, 'SubagentStart', a));
    await post('/hook', T(S, 'PostToolUse', 'Agent', {}, 'bg1'));
    for (let n = 0; n < 4; n++) {
      await post('/hook', T(S, 'PreToolUse', 'Read', { file_path: 'src/app.js' }, 'bm' + n)); await wait(800);
      await post('/hook', T(S, 'PostToolUse', 'Read', { file_path: 'src/app.js' }, 'bm' + n));
      await post('/hook', T(S, 'PreToolUse', 'Read', { file_path: 'src/lib/' + n + '.js' }, 'bs' + n, a)); await wait(500);
      await post('/hook', T(S, 'PostToolUse', 'Read', { file_path: 'src/lib/' + n + '.js' }, 'bs' + n, a));
    }
    await post('/hook', E(S, 'Stop')); await wait(3000);
    await post('/hook', E(S, 'SubagentStop', a));
  },
  // The main agent has waited on a foreground subagent for 12 minutes: WAITING 12m on 1 agent.
  async longwait() {
    const S = scn('longwait'), a = { agent_id: 'w1', agent_type: 'general-purpose' }, t0 = ago(12 * 60000);
    if (!FAST) console.log('Without --fast the wait is real: the alert appears after 10 minutes.');
    await post('/hook', E(S, 'UserPromptSubmit', null, t0));
    await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: 'general-purpose', description: 'A very long job' }, 'wg1', null, null, t0));
    await post('/hook', E(S, 'SubagentStart', a, t0));
    await wait(FAST ? 25000 : 11 * 60000);
    await post('/hook', E(S, 'SubagentStop', a)); await post('/hook', T(S, 'PostToolUse', 'Agent', {}, 'wg1')); await post('/hook', E(S, 'Stop'));
  },
  // A permission request has been waiting 3 minutes: NEEDS YOU for 3m.
  async permission() {
    const S = scn('permission'), t0 = ago(3 * 60000);
    if (!FAST) console.log('Without --fast the alert appears after 2 minutes.');
    await post('/hook', E(S, 'UserPromptSubmit', null, t0));
    await post('/hook', T(S, 'PreToolUse', 'Bash', { command: 'git push --force' }, 'pm1', null, null, t0));
    await post('/hook', T(S, 'PermissionRequest', 'Bash', { command: 'git push --force' }, 'pm1', null, null, t0));
    await wait(FAST ? 15000 : 130000);
    await post('/hook', T(S, 'PostToolUse', 'Bash', { command: 'git push --force' }, 'pm1'));
    await post('/hook', E(S, 'Stop'));
  },
  // One agent edits the same file six times: CHURN.
  async churn() {
    const S = scn('churn'), file = path.join(S.cwd, 'index.html');
    await post('/hook', E(S, 'UserPromptSubmit'));
    for (let n = 1; n <= 6; n++) {
      await post('/hook', T(S, 'PreToolUse', 'Edit', { file_path: file }, 'ce' + n)); await wait(500);
      await post('/hook', T(S, 'PostToolUse', 'Edit', { file_path: file }, 'ce' + n));
    }
    await wait(5000);
    await post('/hook', E(S, 'Stop'));
  }
};

// ---- v3 scenarios ----
const { spawn } = require('child_process');
const DEMO = path.join(os.tmpdir(), 'agent-ops-demo');
// Pipes one Codex-shaped event through codex-hook.js exactly as Codex would run it; resolves what the hook printed.
function codexHook(e) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, 'codex-hook.js')], { env: Object.assign({}, process.env, { AGENT_OPS_PORT: String(port) }) });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => resolve(out.trim())); c.on('error', () => resolve(''));
    c.stdin.on('error', () => {}); c.stdin.end(JSON.stringify(e));
  });
}
const get = async (p) => { const r = await call('GET', p); try { return JSON.parse(r.text); } catch (e) { return null; } };

// ---- projects: dated JSONL written straight into a log folder (no posting) ----
// Returns what the server should report, so tests can compare. Day 1 (yesterday): alpha has two parallel 10-minute
// sessions (10 min active, 20 min agent); beta has one 5-minute session. Day 2 (the day before): alpha 30 min, beta 20 min (Codex) + 8 min.
function projectsData(logDir) {
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const at = (back, min) => new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - back, 0, min).getTime();
  const plan = [[1, 'sim-proj-a1', 'alpha', 'claude', 600, 10, 0.4], [1, 'sim-proj-a2', 'alpha', 'claude', 600, 10, 0.6], [1, 'sim-proj-b1', 'beta', 'claude', 840, 5, 0.25],
    [2, 'sim-proj-a3', 'alpha', 'claude', 540, 30, 1.1], [2, 'sim-proj-b2', 'beta', 'codex', 660, 20, 0.5], [2, 'sim-proj-b3', 'beta', 'claude', 700, 8, 0.15]];
  const lines = {}, expected = { days: {}, sessions: {} }, spans = {};
  const dayOf = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const put = (ts, o) => { const k = dayOf(ts); (lines[k] = lines[k] || []).push(Object.assign({ ts }, o)); };
  for (const [back, sid, proj, src, startMin, dur, cost] of plan) {
    const cwd = path.join(DEMO, 'proj-' + proj), file = path.join(cwd, 'src', 'main.js'), s = { session_id: sid, cwd };
    const a = at(back, startMin), z = a + dur * 60000, srcTag = src === 'codex' ? { src: 'codex' } : {};
    const e = (ts, name, x) => put(ts, Object.assign({ hook_event_name: name }, s, srcTag, x || {}));
    e(a, 'UserPromptSubmit');
    [['Read', { file_path: file }], ['Edit', { file_path: file }], ['Bash', { command: 'npm test' }]].forEach(([name, input], i) => {
      const ts = a + Math.floor(dur * 60000 * (i + 1) / 5);
      e(ts, 'PreToolUse', { tool_name: name, tool_input: input, tool_use_id: sid + '-t' + i });
      e(ts + 2000, 'PostToolUse', { tool_name: name, tool_input: input, tool_use_id: sid + '-t' + i });
    });
    e(z, 'Stop'); e(z + 1000, 'SessionEnd');
    const day = dayOf(z);
    put(z, { internal: 'agentsummary', day, sid, agent: 'main', type: 'main', model: src === 'codex' ? 'gpt-5' : 'claude-sonnet-4-5', start: a, end: z, in: 1000, out: 500, cr: 0, cw: 0, cost, tools: 3, fails: 0 });
    const dd = expected.days[day] = expected.days[day] || {};
    const dp = dd[proj] = dd[proj] || { name: 'proj-' + proj, sessions: 0, cost: 0, agentMs: 0, activeMs: 0 };
    dp.sessions++; dp.cost = Math.round((dp.cost + cost) * 1e6) / 1e6; dp.agentMs += z - a;
    (spans[day + '|' + proj] = spans[day + '|' + proj] || []).push([a, z, dp]);
    expected.sessions[sid] = { project: proj, day, src, cost, ms: z - a };
  }
  Object.values(spans).forEach((list) => { // active time = union of the intervals
    list.sort((x, y) => x[0] - y[0]); let end = 0;
    list.forEach(([a, z, dp]) => { dp.activeMs += Math.max(0, z - Math.max(a, end)); end = Math.max(end, z); });
  });
  fs.mkdirSync(logDir, { recursive: true });
  Object.keys(lines).forEach((k) => fs.writeFileSync(path.join(logDir, k + '.jsonl'), lines[k].sort((x, y) => x.ts - y.ts).map((o) => JSON.stringify(o)).join('\n') + '\n'));
  return expected;
}

Object.assign(scenarios, {
  // Permission requests that wait for an answer. The dashboard must be open: press ALLOW or DENY, or let the hold time run out.
  async approve() {
    const S1 = scn('approve1'), S2 = scn('approve2');
    const ask = async (S, id, command) => {
      await post('/hook', E(S, 'UserPromptSubmit'));
      await post('/hook', T(S, 'PreToolUse', 'Bash', { command }, id));
      await post('/hook', T(S, 'PermissionRequest', 'Bash', { command }, id)); // the logging entry
      const t = Date.now();
      console.log('Waiting for an answer to: ' + command + ' (' + S.session_id + ')');
      const r = await post('/permission', T(S, 'PermissionRequest', 'Bash', { command }, id), 70000); // the deciding entry
      console.log('  ' + (Date.now() - t) + ' ms, HTTP ' + r.status + ': ' + (r.text || '(nothing)'));
      let verdict = 'no decision (the terminal prompt would appear)';
      try { const d = JSON.parse(r.text).hookSpecificOutput.decision; verdict = d.behavior + (d.message ? ' with note "' + d.message + '"' : ''); } catch (e) { /* none */ }
      console.log('  -> ' + verdict);
      await post('/hook', T(S, 'PostToolUse', 'Bash', { command }, id)); await post('/hook', E(S, 'Stop'));
    };
    console.log('Open the dashboard and press ALLOW / DENY (keys A / D / T). The hold time is permissionHoldSeconds (default 20).');
    await Promise.all([ask(S1, 'ap1', 'git push --force origin main'), (async () => { await wait(1000); await ask(S2, 'ap2', 'rm -rf ./build && npm run build'); })()]);
  },
  // A burst of activity (one session finishes, one fails repeatedly, one waits on you), then the digest the dashboard would show.
  async away() {
    const since = Date.now() - 1000, A1 = scn('away-done'), A2 = scn('away-fail'), A3 = scn('away-ask');
    for (const S of [A1, A2, A3]) await post('/hook', E(S, 'UserPromptSubmit'));
    for (let n = 0; n < 3; n++) {
      const f = path.join(A1.cwd, 'f' + n + '.js');
      await post('/hook', T(A1, 'PreToolUse', 'Edit', { file_path: f }, 'ad' + n)); await post('/hook', T(A1, 'PostToolUse', 'Edit', { file_path: f }, 'ad' + n));
      await post('/hook', T(A2, 'PreToolUse', 'Bash', { command: 'npm test' }, 'af' + n)); await post('/hook', T(A2, 'PostToolUseFailure', 'Bash', { command: 'npm test' }, 'af' + n));
    }
    await post('/hook', T(A1, 'PreToolUse', 'Bash', { command: 'npm test' }, 'ad9')); await post('/hook', T(A1, 'PostToolUse', 'Bash', { command: 'npm test' }, 'ad9'));
    await post('/hook', E(A1, 'Stop'));
    await post('/hook', T(A3, 'PreToolUse', 'Bash', { command: 'git push' }, 'aa1')); await post('/hook', T(A3, 'PermissionRequest', 'Bash', { command: 'git push' }, 'aa1'));
    await wait(1500);
    const d = await get('/api/digest?since=' + since);
    if (!d) return console.log('No digest came back: is the v3 server running with awayCard on?');
    console.log('Digest: quiet=' + d.quiet + ', needs you ' + d.needsYou.length + ', finished ' + d.finished.length + ', problems ' + d.problems.length + ', spend $' + (d.spend && d.spend.cost));
    d.needsYou.forEach((x) => console.log('  needs you: ' + x.name + ' - ' + x.what));
    d.finished.forEach((x) => console.log('  finished:  ' + x.name + ', ' + x.turns + ' turn(s)'));
    d.problems.forEach((x) => console.log('  problem:   ' + x.kind + ' - ' + x.name + ': ' + x.text));
  },
  // Codex-shaped events through codex-hook.js: a prompt, a shell command, an edit to a file a Claude session is also
  // editing (collision warning), and a permission prompt that waits like a real one.
  async codex() {
    const C = { session_id: 'sim-codex-' + Date.now().toString(36), cwd: path.join(DEMO, 'scenario-codex'), model: 'gpt-5' };
    const Cl = scn('codex-claude'); Cl.cwd = C.cwd;
    const shared = path.join(C.cwd, 'src', 'shared.js');
    const cx = (name, extra) => codexHook(Object.assign({ hook_event_name: name, turn_id: 'turn-1' }, C, extra || {}));
    const patch = (f) => ({ input: '*** Begin Patch\n*** Update File: ' + f + '\n@@\n-old\n+new\n*** End Patch' });
    const sh = (c) => ({ command: ['bash', '-lc', c] });
    await cx('SessionStart', { source: 'startup' });
    await cx('UserPromptSubmit', { prompt: 'fix the shared module' });
    await post('/hook', E(Cl, 'UserPromptSubmit'));
    await post('/hook', T(Cl, 'PreToolUse', 'Edit', { file_path: shared }, 'cc1'));
    await cx('PreToolUse', { tool_name: 'shell', tool_input: sh('npm test'), tool_use_id: 'cx1' }); await wait(600);
    await cx('PostToolUse', { tool_name: 'shell', tool_input: sh('npm test'), tool_use_id: 'cx1', tool_response: { exit_code: 0 } });
    await cx('PreToolUse', { tool_name: 'apply_patch', tool_input: patch(shared), tool_use_id: 'cx2' });
    console.log('Collision: a Claude and a Codex session both touched ' + shared + ' (look for the warning).');
    await cx('PostToolUse', { tool_name: 'apply_patch', tool_input: patch(shared), tool_use_id: 'cx2' });
    console.log('Codex permission prompt: answer it in the dashboard, or wait for the hold time...');
    const t = Date.now(), out = await cx('PermissionRequest', { tool_name: 'shell', tool_input: sh('rm -rf node_modules'), tool_use_id: 'cx3' });
    console.log('  the hook printed after ' + (Date.now() - t) + ' ms: ' + (out || '(nothing: Codex shows its normal prompt)'));
    await post('/hook', T(Cl, 'PostToolUse', 'Edit', { file_path: shared }, 'cc1')); await post('/hook', E(Cl, 'Stop'));
    await cx('Stop'); await cx('SessionEnd');
  },
  // Sessions across two repos over two simulated days, written as dated JSONL into --log-dir. Start the server on that folder afterwards.
  async projects() {
    const dir = opt('log-dir');
    if (!dir) return console.error('projects needs --log-dir <folder> (a throwaway folder, for example one in your temp directory).');
    if (path.resolve(dir).toLowerCase() === path.join(__dirname, 'log').toLowerCase() && !REAL) return console.error('Refusing to write fake data into the real log folder. Pass --real if you really mean it.');
    const x = projectsData(path.resolve(dir));
    console.log('Wrote ' + Object.keys(x.days).length + ' day files with ' + Object.keys(x.sessions).length + ' sessions into ' + path.resolve(dir));
    Object.keys(x.days).sort().forEach((d) => Object.keys(x.days[d]).forEach((p) => { const r = x.days[d][p]; console.log('  ' + d + ' ' + r.name + ': ' + r.sessions + ' session(s), active ' + r.activeMs / 60000 + ' min, agent ' + r.agentMs / 60000 + ' min, cost $' + r.cost); }));
  }
});

// Code map: a small throwaway repo with imports and a test, then three subagents working in it. Two edit the same
// file (collision), one runs the tests. Open the CODE MAP screen on the test server to see it.
scenarios.codemap = async function () {
  const dir = path.join(DEMO, 'demo-shop'), put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    put('src/cart.js', "const price = require('./price');\nmodule.exports = { total: (xs) => xs.reduce((a, x) => a + price.of(x), 0) };\n");
    put('src/price.js', 'module.exports = { of: (x) => x.p };\n');
    put('src/api/orders.js', "const { total } = require('../cart');\nmodule.exports = (xs) => total(xs);\n");
    put('src/ui/app.js', "import '../api/orders';\nimport './app.css';\n" + '// ui\n'.repeat(60));
    put('src/ui/app.css', 'body{}\n'.repeat(40));
    put('index.html', '<script src="/src/ui/app.js"></script>\n');
    put('test/cart.test.js', "const cart = require('../src/cart');\n");
    put('README.md', '# Demo shop\n' + 'text\n'.repeat(30));
    const g = (args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    g(['init']); g(['config', 'user.email', 'demo@example.com']); g(['config', 'user.name', 'Demo']); g(['add', '-A']); g(['commit', '-m', 'Initial commit']);
    put('src/cart.js', fs.readFileSync(path.join(dir, 'src/cart.js'), 'utf8') + '// validate totals\n');
  } catch (e) { console.log('Could not build the demo repo (is git installed?): ' + e.message); return; }
  const S = { session_id: 'sim-codemap-' + Date.now().toString(36), cwd: dir };
  const A = { agent_id: 'cm1', agent_type: 'ui-builder' }, B = { agent_id: 'cm2', agent_type: 'pricing-fixer' }, C = { agent_id: 'cm3', agent_type: 'test-runner' };
  const f = (rel) => ({ file_path: path.join(dir, rel) });
  const step = async (ag, name, input, id) => { await post('/hook', T(S, 'PreToolUse', name, input, id, ag)); await wait(500); await post('/hook', T(S, 'PostToolUse', name, input, id, ag)); };
  await post('/hook', E(S, 'UserPromptSubmit'));
  for (const ag of [A, B, C]) { await post('/hook', T(S, 'PreToolUse', 'Agent', { subagent_type: ag.agent_type, description: 'Demo task' }, 'cmg' + ag.agent_id)); await post('/hook', E(S, 'SubagentStart', ag)); }
  await step(null, 'Read', f('README.md'), 'cm-m1');
  await step(A, 'Read', f('src/ui/app.js'), 'cm-a1'); await step(B, 'Read', f('src/price.js'), 'cm-b1');
  await step(A, 'Read', f('src/api/orders.js'), 'cm-a2'); await step(B, 'Edit', f('src/cart.js'), 'cm-b2');
  await step(A, 'Edit', f('src/cart.js'), 'cm-a3');
  console.log('ui-builder and pricing-fixer both edited src/cart.js: the code map shows a collision.');
  await step(C, 'Read', f('test/cart.test.js'), 'cm-c1'); await step(C, 'Bash', { command: 'npm test' }, 'cm-c2');
  console.log('Agents stay on the map for a while; the session is left open. Repo: ' + dir);
};

module.exports = { projectsData };
if (require.main === module) {
  const which = argv.find((a, i) => !a.startsWith('-') && !/^--(port|log-dir)$/.test(argv[i - 1] || ''));
  if (which && !scenarios[which]) console.error('Unknown scenario "' + which + '". Try: ' + Object.keys(scenarios).join(', '));
  else if (which !== 'projects' && port === 4777 && !REAL) {
    console.error('Refusing to send fake events to port 4777 (your real dashboard): they would land in the real log.\nStart a test server on another port (AGENT_OPS_PORT=4790 node server.js) and use --port 4790, or pass --real.');
    process.exit(1);
  } else if (!which) demo();
  else scenarios[which]().then(() => console.log('Scenario ' + which + ' finished.'));
}
