'use strict';
// Agent Ops: local dashboard for Claude Code agent activity.
// Receives Claude Code HTTP hooks and status line data, keeps state in memory,
// reads git state from your own repos, and streams it all to the browser.
// No dependencies. No model calls. Binds to localhost only.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const os = require('os');
const crypto = require('crypto');
const { readZip, writeZip, EXTS } = require('./zip');

const ROOT = __dirname;
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } }
const DEFAULT_PRICES = { opus: { in: 5, out: 25 }, sonnet: { in: 3, out: 15 }, haiku: { in: 1, out: 5 },
  // OpenAI models for Codex sessions: best guesses, like the Claude prices. The longest matching key wins.
    'gpt-5': { in: 1.25, out: 10 }, o3: { in: 2, out: 8 }, 'o4-mini': { in: 1.1, out: 4.4 }, 'gpt-4.1': { in: 2, out: 8 }, codex: { in: 1.5, out: 6 }, default: { in: 5, out: 25 } };
const cfg = Object.assign({
  port: 4777, host: '127.0.0.1', retentionDays: 7, quietSeconds: 45,
  prices: {},
  cacheReadFactor: 0.1, cacheWriteFactor: 1.25,
  gitRefreshSeconds: 6, pullRequests: true, prRefreshSeconds: 120, collisionMinutes: 5,
  maxSubsPerSession: 60, endedKeepMinutes: 10,
  timeline: true, timelineDefault: 'tree', toolTrail: true, toolTrailLength: 8,
  alerts: { repeatFail: 3, repeatCall: 5, churn: 6, windowMinutes: 10, waitAlertMinutes: 10, askAlertMinutes: 2 },
  filesPerAgent: true, notifications: true, notifyTurnSeconds: 60, agentTypes: true, resultPanel: true,
  themes: true, defaultTheme: 'neon', modelBadges: true, modelNames: {},
  permissionApproval: true, permissionHoldSeconds: 20, awayCard: true, awayMinutes: 10, history: true, pinnedSessions: true,
  ambient: true, constellation: true, ambientDimMinutes: 15, ambientNight: ['22:00', '07:00'], codex: true, codexTranscripts: true, projects: true, summaryDays: 400, projectNames: {}, userName: '', codeMap: true, codeMapMaxFiles: 20000, codeMapRescanSeconds: 30
}, readJson(path.join(ROOT, 'config.json'), {}));
// Environment overrides exist so tests never touch the real log, limits cache or themes.
cfg.prices = Object.assign({}, DEFAULT_PRICES, cfg.prices); // an older config.json still gets the OpenAI prices
if (process.env.AGENT_OPS_PORT) cfg.port = Number(process.env.AGENT_OPS_PORT);
// Test-only overrides: a JSON object merged into the config, and a fixed token so tests can send it.
if (process.env.AGENT_OPS_CFG) { try { Object.assign(cfg, JSON.parse(process.env.AGENT_OPS_CFG)); } catch (e) { /* ignore bad JSON */ } }
if (cfg.alerts && typeof cfg.alerts === 'object') cfg.alerts = Object.assign({ repeatFail: 3, repeatCall: 5, churn: 6, windowMinutes: 10, waitAlertMinutes: 10, askAlertMinutes: 2 }, cfg.alerts);
const ALLOW_TS = process.env.AGENT_OPS_ALLOW_TS === '1';
const SETTLE_MS = Number(process.env.AGENT_OPS_SETTLE_MS) || 30000; // how long a subagent transcript must stay unchanged before its summary line

const LOG_DIR = process.env.AGENT_OPS_LOG_DIR || path.join(ROOT, 'log');
const LIMITS_FILE = process.env.AGENT_OPS_LOG_DIR ? path.join(LOG_DIR, 'limits-cache.json') : path.join(ROOT, 'limits-cache.json');
const THEMES_DIR = process.env.AGENT_OPS_THEMES_DIR || path.join(ROOT, 'themes');
const CODEX_DIR = process.env.AGENT_OPS_CODEX_DIR || path.join(os.homedir(), '.codex');
const NO_GIT = process.env.AGENT_OPS_NO_GIT === '1';
const LIMIT_HIST_MS = Number(process.env.AGENT_OPS_LIMIT_HIST_MS) || 300000;
const SUMMARY_DIR = path.join(LOG_DIR, 'summary'), PINNED_DIR = path.join(LOG_DIR, 'pinned');
const INDEX_FILE = path.join(LOG_DIR, 'index.json'), LIMIT_HIST_FILE = path.join(LOG_DIR, 'limits-history.jsonl');
fs.mkdirSync(LOG_DIR, { recursive: true });
// Action token: created per start, given only to our own page (index.html), required on every new state-changing request.
const TOKEN = process.env.AGENT_OPS_TOKEN || crypto.randomBytes(16).toString('hex');

// sessions, feed, stats, fileTouch, gitWake and sessionExtra are swapped for empty ones during a throwaway replay (see throwaway()).
let sessions = new Map();
let feed = [];
let stats = {};
let recent = [];
const beats = new Map(); // session id -> [[ts, failed]] for the last ten minutes (Vitals heartbeat)
const minuteCalls = new Map(); // minute number -> { calls, fails } for the last hour (Constellation strip)
const clients = new Set();
const dayUsage = new Map();
const trackers = new Map();
let sessionExtra = new Map();
let fileTouch = new Map();
let permissions = [];            // feature 1: pending and just-resolved permission requests, memory only
const index = new Map();         // session index rows (shared foundation 1), mirrored in log/index.json
const idxDirty = new Set();
const sidSum = new Map();        // sid -> { cost, tokens } from the per-turn summary lines in the log
let codexLimits = null;          // latest Codex rate-limit reading found in a Codex transcript
let dispNames = new Map();
const agentDays = {};            // day -> agent summary rows (feature 6)
const summarized = new Set();    // sid|agent keys that already have a summary line
const mainSumPrev = new Map();   // sid -> usage and counters already summarised for the main agent
const sumWatch = new Map();      // sid|agent -> subagent transcript being watched until it stops growing
const dismissedAt = new Map();   // alert key -> time it was dismissed
const timeRaised = new Set();    // time based alert keys already announced
let replaying = false;
let lastNoticeId = 0;
const TRAIL_MAX = 50, SEG_MAX = 500, FILES_MAX = 500;

const pad = (n) => String(n).padStart(2, '0');
const day = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const tail2 = (p) => String(p || '').split(/[\\/]/).filter(Boolean).slice(-2).join('/');
const nk = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const zero = () => ({ in: 0, out: 0, cr: 0, cw: 0, cost: 0 });
const isAgentTool = (n) => n === 'Agent' || n === 'Task';
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const durText = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60) + 'm' : m ? m + 'm ' + (s % 60) + 's' : s + 's'; };
const cap = (s, n) => (s.length > n ? s.slice(0, n) : s);

// What two tool calls must share to count as "the same". Bash is whitespace-collapsed, files are normalised.
function targetOf(name, i) {
  i = i || {};
  if (i.command != null) return String(i.command).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (i.file_path || i.notebook_path) return nk(i.file_path || i.notebook_path);
  if (i.pattern) return String(i.pattern).slice(0, 120);
  if (i.url || i.query) return String(i.url || i.query).slice(0, 120);
  return isAgentTool(name) ? String(i.subagent_type || '') + ':' + String(i.description || '').slice(0, 60) : '';
}
// Short family name from a model id or display name.
function shortModel(m) {
  m = String(m || '').toLowerCase();
  if (!m) return '';
  const names = cfg.modelNames || {};
  const k = Object.keys(names).find((x) => m.indexOf(x.toLowerCase()) >= 0);
  if (k) return names[k];
  // OpenAI families (Codex sessions)
  if (m.indexOf('codex') >= 0) return 'Codex';
  const gpt = /gpt-(\d+(?:\.\d+)?)/.exec(m), oN = /(?:^|[^a-z])(o\d+(?:-mini)?)(?![a-z0-9])/.exec(m);
  if (gpt) return 'GPT-' + gpt[1];
  if (oN && m.indexOf('claude') < 0) return oN[1];
  const f = ['opus', 'sonnet', 'haiku'].find((x) => m.indexOf(x) >= 0);
  const w = f || (m.replace(/^claude-/, '').match(/[a-z]+/) || [''])[0];
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function dayStat(d) {
  return stats[d] || (stats[d] = { sessions: new Set(), tools: 0, agents: 0, fails: 0, asks: 0, waitMs: 0, askMs: 0, workMs: 0, longestWaitMs: 0, files: {} });
}

function summary(name, i) {
  i = i || {};
  let t = '';
  if (isAgentTool(name)) t = [i.subagent_type, i.description].filter(Boolean).join(': ').slice(0, 90);
  else if (i.file_path) t = base(i.file_path);
  else if (i.notebook_path) t = base(i.notebook_path);
  else if (i.command) t = String(i.command).replace(/\s+/g, ' ').slice(0, 90);
  else if (i.pattern) t = '"' + String(i.pattern).slice(0, 60) + '"';
  else if (i.description) t = String(i.description).slice(0, 80);
  else if (i.url) t = String(i.url).slice(0, 80);
  else if (i.query) t = String(i.query).slice(0, 80);
  return t ? name + ' · ' + t : String(name || 'tool');
}

// Hook input is untrusted. These fields are only ever used as strings, and ids become object keys, so anything else is dropped:
// an object or number here used to crash the server (sid.slice) and an id like "__proto__" reached Object.prototype through s.subs[aid].
const EV_STR = ['hook_event_name', 'session_id', 'cwd', 'transcript_path', 'agent_id', 'agent_type', 'tool_name', 'tool_use_id',
  'notification_type', 'message', 'agent_transcript_path', 'reason', 'source'];
const TI_STR = ['file_path', 'notebook_path', 'pattern', 'description', 'subagent_type', 'url', 'query', 'path', 'model'];
const EV_KEYS = new Set(['session_id', 'agent_id', 'tool_use_id']);
const okKey = (v) => typeof v === 'string' && v !== '' && !(v in Object.prototype);
const okStr = (k, v) => typeof v === 'string' && (!EV_KEYS.has(k) || okKey(v));
// Returns a copy with only well-typed fields, or null when the event cannot belong to a session. Used for live events and for log replay.
function cleanEvent(ev) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
  if (!okKey(ev.session_id) || typeof ev.hook_event_name !== 'string' || !ev.hook_event_name) return null;
  const o = Object.assign({}, ev);
  EV_STR.forEach((k) => { if (o[k] != null && !okStr(k, o[k])) delete o[k]; });
  if (o.tool_input != null) {
    const i = o.tool_input;
    if (typeof i !== 'object' || Array.isArray(i)) delete o.tool_input;
    else {
      const ti = Object.assign({}, i);
      TI_STR.forEach((k) => { if (ti[k] != null && typeof ti[k] !== 'string') delete ti[k]; });
      if (ti.command != null && typeof ti.command !== 'string') ti.command = Array.isArray(ti.command) ? ti.command.map(String).join(' ') : String(ti.command);
      o.tool_input = ti;
    }
  }
  if (!Number.isFinite(o.ts)) o.ts = Date.now();
  return o;
}
// Keep only what the dashboard needs. Prompt text and tool output are never stored.
function slim(ev) {
  const i = ev.tool_input && typeof ev.tool_input === 'object' ? ev.tool_input : {};
  const ti = {};
  TI_STR.forEach((k) => { if (typeof i[k] === 'string') ti[k] = i[k]; });
  if (i.run_in_background != null) ti.run_in_background = !!i.run_in_background;
  if (i.command != null) ti.command = String(i.command).slice(0, 200);
  const o = { ts: ev.ts };
  EV_STR.forEach((k) => { if (ev[k] != null && okStr(k, ev[k])) o[k] = ev[k]; });
  if (ev.src === 'claude' || ev.src === 'codex') o.src = ev.src;       // missing means claude
  if (typeof ev.model === 'string' && ev.model) o.model = ev.model.slice(0, 60);
  if (Object.keys(ti).length) o.tool_input = ti;
  // Only an exit code or error flag is kept from a tool response, never its content.
  const tr = ev.tool_response;
  if (tr && typeof tr === 'object' && !Array.isArray(tr)) {
    const code = [tr.exit_code, tr.exitCode, tr.returncode, tr.returnCode].find((v) => typeof v === 'number');
    const err = tr.is_error === true || tr.isError === true || tr.interrupted === true;
    if (code !== undefined || err) o.resp = { code, err };
  }
  return o;
}

function pushFeed(ts, s, agent, kind, text) {
  feed.unshift({ ts, sess: s.name, agent, kind, text });
  if (feed.length > 60) feed.length = 60;
}

// Per-agent live record: tool trail (shared foundation 1), file set (2) and counters used by summaries.
const newAgent = () => ({ trail: [], files: new Map(), tools: 0, fails: 0 });

function ensureSub(s, aid, type, ts) {
  let sub = s.subs[aid];
  if (!sub) {
    sub = s.subs[aid] = Object.assign(newAgent(), { id: aid, type: type || 'subagent', desc: '', bg: false, status: 'work', startTs: ts, lastTs: ts, endTs: 0, tool: 'Starting', transcript: '', cwd: '', turn: s.turn, callTs: 0, returnTs: 0, reqModel: '' });
    const keys = Object.keys(s.pending).sort((a, b) => s.pending[a].ts - s.pending[b].ts);
    const k = keys.find((x) => !s.pending[x].agentId && (!s.pending[x].type || !type || s.pending[x].type === type))
      || keys.find((x) => !s.pending[x].agentId);
    if (k) { s.pending[k].agentId = aid; sub.desc = s.pending[k].desc; sub.bg = s.pending[k].bg; sub.callTs = s.pending[k].ts; sub.reqModel = s.pending[k].model || ''; }
  }
  if (type && sub.type === 'subagent') sub.type = type;
  return sub;
}

// ---------- session status, plus time accounting for the stats panel ----------
function statusOf(s) {
  const subs = Object.keys(s.subs).map((k) => s.subs[k]);
  const active = subs.filter((x) => x.status === 'work');
  const pend = Object.keys(s.pending).map((k) => s.pending[k]).filter((p) => !p.bg);
  const latestStart = active.reduce((m, x) => Math.max(m, x.startTs), 0);
  const fgActive = active.filter((x) => !x.bg);
  const waiting = s.turnActive && (pend.length > 0 || (fgActive.length > 0 && s.mainActivityTs < latestStart));
  const waitSince = waiting ? Math.min.apply(null, pend.map((p) => p.ts).concat(fgActive.map((x) => x.startTs))) : 0;
  const status = s.ended ? 'ended' : s.attention ? 'ask' : waiting ? 'wait' : s.turnActive ? 'work' : 'idle';
  return { status, waiting, waitSince, waitingOn: waiting ? Math.max(pend.length, fgActive.length) : 0 };
}
const MAXSEG = 20 * 60000;
function account(s, ts) {
  const seg = Math.min(Math.max(ts - s.stateTs, 0), MAXSEG);
  const st = dayStat(day(ts));
  if (s.state === 'wait') st.waitMs += seg; else if (s.state === 'ask') st.askMs += seg; else if (s.state === 'work') st.workMs += seg;
  s.stateTs = ts;
}
// Main agent state segments for the timeline: every state change closes one and opens the next.
function segTo(s, state, ts) {
  const last = s.segs[s.segs.length - 1];
  if (last && last.state === state) return;
  if (last) last.end = ts;
  s.segs.push({ state, start: ts, end: 0 });
  if (s.segs.length > SEG_MAX) s.segs.shift();
}
function transition(s, ts) {
  const now = statusOf(s).status;
  if (now === s.state) return;
  segTo(s, now, ts);
  const st = dayStat(day(ts));
  if (s.state === 'wait') st.longestWaitMs = Math.max(st.longestWaitMs, Math.min(ts - s.runStart, 86400000));
  if (now === 'ask') st.asks++;
  s.state = now; s.runStart = ts;
}

// ---------- test / build / lint badges, inferred from Bash commands ----------
const CHECKS = [
  ['test', /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bpytest\b|\bjest\b|\bvitest\b|\bgo\s+test\b|\bcargo\s+test\b|\bdotnet\s+test\b|\bphpunit\b|\bmvn\b[^|&;]*\btest\b|\bgradlew?\b[^|&;]*\btest\b|\bctest\b|\brspec\b/i],
  ['build', /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|\btsc\b(?!\s+--noEmit)|\bcargo\s+build\b|\bdotnet\s+build\b|\bgo\s+build\b|\bmake\b|\bmvn\b[^|&;]*\b(?:package|compile|install)\b|\bgradlew?\b[^|&;]*\bbuild\b|\bvite\s+build\b|\bwebpack\b/i],
  ['lint', /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|typecheck|check)\b|\beslint\b|\bruff\b|\bflake8\b|\bmypy\b|\btsc\s+--noEmit\b|\bprettier\b[^|&;]*--check|\bclippy\b|\bgolangci-lint\b/i]
];
function recordCheck(s, ev, E, who, ts) {
  const cmd = String((ev.tool_input || {}).command || '').replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""');
  if (!cmd) return;
  const r = ev.resp || {};
  const ok = !(E === 'PostToolUseFailure' || r.err === true || (typeof r.code === 'number' && r.code !== 0));
  CHECKS.forEach((c) => { if (c[1].test(cmd)) s.checks[c[0]] = { ok, ts, who }; });
}

// ---------- file touches, for collision warnings ----------
function normPath(p, cwd) {
  let x = String(p || '').replace(/\\/g, '/');
  if (!/^([a-zA-Z]:)?\//.test(x)) x = String(cwd || '').replace(/\\/g, '/') + '/' + x;
  return x.replace(/\/{2,}/g, '/').toLowerCase();
}
function touchFile(s, ev, who, ts) {
  const ti = ev.tool_input || {};
  const p = ti.file_path || ti.notebook_path;
  if (!p) return;
  const key = normPath(p, s.cwd);
  let m = fileTouch.get(key);
  if (!m) { m = new Map(); fileTouch.set(key, m); }
  m.set(s.id + '|' + (ev.agent_id || 'main'), { ts, sid: s.id, agent: ev.agent_id || 'main', who, file: tail2(p) });
}
function collisions(now) {
  const win = cfg.collisionMinutes * 60000, out = [];
  fileTouch.forEach((m, key) => {
    const act = [];
    m.forEach((v, k) => {
      const s = sessions.get(v.sid);
      if (now - v.ts > 3600000 || !s) { m.delete(k); return; }
      if (now - v.ts < win && !s.ended) act.push(v);
    });
    if (!m.size) { fileTouch.delete(key); return; }
    if (act.length < 2) return;
    const sids = Array.from(new Set(act.map((a) => a.sid)));
    if (sids.length === 1 && act.filter((a) => a.who !== 'main').length < 2) return;
    out.push({ file: act[0].file, sids, agents: act.map((a) => [a.sid, a.agent]), actors: act.map((a) => (dispNames.get(a.sid) || '?') + '/' + a.who), ts: Math.max.apply(null, act.map((a) => a.ts)) });
  });
  return out;
}

// ---------- notices: one-off events for browser notifications (never replayed) ----------
function notice(kind, s, title, body, extra) {
  if (replaying) return;
  lastNoticeId = Math.max(lastNoticeId + 1, Date.now() * 1000);
  const msg = 'id: ' + lastNoticeId + '\nevent: notice\ndata: ' + JSON.stringify(Object.assign({ id: lastNoticeId, ts: Date.now(), kind, sid: s ? s.id : '', name: s ? (dispNames.get(s.id) || s.name) : '', title, body: body || '' }, extra)) + '\n\n';
  clients.forEach((res) => { try { res.write(msg); } catch (e) { clients.delete(res); } });
}

// ---------- per-agent tool trail and file set ----------
const failedOf = (E, ev) => { const r = ev.resp || {}; return E === 'PostToolUseFailure' || r.err === true || (typeof r.code === 'number' && r.code !== 0); };
function trailPush(ag, ent) { ag.trail.push(ent); if (ag.trail.length > TRAIL_MAX) ag.trail.shift(); }
function trailOpen(ag, ev, ts, text) {
  const ent = { id: ev.tool_use_id || 'x' + ts + ag.tools, ts, tool: ev.tool_name || '', text, tgt: targetOf(ev.tool_name, ev.tool_input), state: 'running', dur: null };
  trailPush(ag, ent); ag.tools++;
  return ent;
}
function trailClose(ag, ev, E, ts, text) {
  let ent = null;
  for (let k = ag.trail.length - 1; k >= 0 && ev.tool_use_id; k--) if (ag.trail[k].id === ev.tool_use_id) { ent = ag.trail[k]; break; }
  if (!ent) { ent = trailOpen(ag, ev, ts, text); ent.dur = 0; }
  const failed = failedOf(E, ev);
  ent.state = failed ? 'failed' : 'ok'; ent.dur = ts - ent.ts;
  if (failed) ag.fails++;
  return ent;
}
// A tool whose post event never arrives (interrupted turn) is marked unknown once its agent stops.
function trailSettle(ag) { ag.trail.forEach((x) => { if (x.state === 'running') x.state = 'unknown'; }); }
function fileTouchAgent(s, ag, ev, ts) {
  const i = ev.tool_input || {}, n = ev.tool_name;
  const kind = n === 'Read' ? 'read' : EDIT_TOOLS.has(n) ? 'edit' : (n === 'Grep' || n === 'Glob') && i.path ? 'search' : '';
  const p = i.file_path || i.notebook_path || (kind === 'search' ? i.path : '');
  if (!kind || !p) return;
  const key = normPath(p, ag.cwd || s.cwd);
  let f = ag.files.get(key);
  if (!f) { f = { path: String(p), read: 0, edit: 0, search: 0, last: 0 }; ag.files.set(key, f); }
  f[kind]++; f.last = ts;
  if (ag.files.size > FILES_MAX) {
    const oldest = Array.from(ag.files.entries()).sort((a, b) => a[1].last - b[1].last)[0];
    ag.files.delete(oldest[0]);
  }
}
function fileCounts(ag) {
  const c = { read: 0, edited: 0, searched: 0 };
  ag.files.forEach((f) => { if (f.read) c.read++; if (f.edit) c.edited++; if (f.search) c.searched++; });
  return c;
}

// ---------- alerts (feature 3). Trail rules live on the session so replay() rebuilds them. ----------
function raise(s, rule, agentKey, who, tgtKey, label, text, ts) {
  const key = s.id + '|' + agentKey + '|' + rule + '|' + tgtKey;
  const have = s.alerts.get(key);
  if (have) { have.label = label; have.text = text; return; }
  s.alerts.set(key, { key, sid: s.id, agent: agentKey, who, rule, label, text, ts, since: ts, tgtKey, dismissed: false });
  s.alertCount++; if (s.alertLog.length < 200) s.alertLog.push({ ts, rule, label });
  if (!replaying) appendLog(ts, { internal: 'alert', ts, sid: s.id, rule, label }); // for the digest; replay() ignores it
  pushFeed(ts, s, who, 'ask', 'Alert: ' + label);
  notice('alert', s, label, who + ' in ' + (dispNames.get(s.id) || s.name));
}
function trailAlerts(s, agentKey, who, ag, ent, ts) {
  const A = cfg.alerts;
  if (!A || !ent.tgt) return;
  const win = A.windowMinutes * 60000;
  const what = ent.text.indexOf(' · ') >= 0 ? ent.text.slice(ent.text.indexOf(' · ') + 3) : ent.tool;
  const label = (tail) => (ent.tool === 'Bash' ? what : ent.tool + ' ' + what) + tail;
  const tgtKey = ent.tool + '\t' + ent.tgt;
  const same = ag.trail.filter((x) => x.tool === ent.tool && x.tgt === ent.tgt && ts - x.ts <= win);
  const failed = same.filter((x) => x.state === 'failed');
  if (failed.length >= A.repeatFail) {
    raise(s, 'looping', agentKey, who, tgtKey, 'LOOPING: ' + label(' failed ' + failed.length + ' times'), label(' failed ' + failed.length + ' times in ' + durText(ts - failed[0].ts)), ts);
  }
  const runs = same.filter((x) => ts - x.ts <= win / 2);
  if (runs.length >= A.repeatCall) {
    raise(s, 'repeating', agentKey, who, tgtKey, 'REPEATING: ' + label(' ' + runs.length + ' times'), label(' ' + runs.length + ' times in ' + durText(ts - runs[0].ts)), ts);
  }
  if (EDIT_TOOLS.has(ent.tool)) {
    const edits = ag.trail.filter((x) => EDIT_TOOLS.has(x.tool) && x.tgt === ent.tgt && x.state !== 'failed' && ts - x.ts <= win);
    if (edits.length >= A.churn) raise(s, 'churn', agentKey, who, ent.tgt, 'CHURN: ' + what + ' edited ' + edits.length + ' times', what + ' edited ' + edits.length + ' times in ' + durText(ts - edits[0].ts), ts);
  }
}
function applyDismiss(key, ts) {
  dismissedAt.set(key, ts);
  const s = sessions.get(String(key).split('|')[0]);
  const a = s && s.alerts.get(key);
  if (a) a.dismissed = true;
}
// Time based rules are re-derived from live state on every snapshot, never logged.
function timeAlerts(now) {
  const A = cfg.alerts, out = [];
  if (!A) return out;
  const add = (s, agent, who, rule, since, label) => {
    const key = s.id + '|' + agent + '|' + rule + '|';
    if (!(dismissedAt.get(key) >= since)) out.push({ key, sid: s.id, agent, who, rule, label, text: label, ts: since, since, time: true });
  };
  sessions.forEach((s) => {
    if (s.ended) return;
    const so = statusOf(s), q = cfg.quietSeconds * 1000;
    const quiet = (agent, who, last) => {
      const idle = now - last;
      if (idle > 3 * q) add(s, agent, who, 'stuck', last, 'STUCK? no activity for ' + durText(idle));
      else if (idle > q) add(s, agent, who, 'quiet', last, 'QUIET for ' + durText(idle));
    };
    if (so.status === 'work') quiet('main', 'main', s.mainActivityTs || s.lastTs);
    Object.keys(s.subs).forEach((k) => { const x = s.subs[k]; if (x.status === 'work') quiet(k, x.type, x.lastTs); });
    if (so.status === 'wait' && now - so.waitSince > A.waitAlertMinutes * 60000) add(s, 'main', 'main', 'longwait', so.waitSince, 'WAITING ' + Math.floor((now - so.waitSince) / 60000) + 'm on ' + so.waitingOn + (so.waitingOn === 1 ? ' agent' : ' agents'));
    if (s.attention && s.attentionTs && now - s.attentionTs > A.askAlertMinutes * 60000) add(s, 'main', 'main', 'unanswered', s.attentionTs, 'NEEDS YOU for ' + Math.floor((now - s.attentionTs) / 60000) + 'm');
  });
  return out;
}
function allAlerts(now) {
  const out = [];
  sessions.forEach((s) => { if (!s.ended) s.alerts.forEach((a) => { if (!a.dismissed) out.push(a); }); });
  return out.concat(timeAlerts(now)).sort((a, b) => b.ts - a.ts);
}
const alertView = (a) => ({ key: a.key, sid: a.sid, agent: a.agent, who: a.who, rule: a.rule, label: a.label, text: a.text, ts: a.ts, since: a.since });
// Announce a time based alert once when it first appears; forget it when it ends.
function scanTimeAlerts(now, silent) {
  const live = new Set();
  timeAlerts(now).forEach((a) => {
    live.add(a.key);
    if (timeRaised.has(a.key)) return;
    timeRaised.add(a.key);
    if (silent) return;
    const s = sessions.get(a.sid);
    pushFeed(now, s, a.who, 'ask', 'Alert: ' + a.label);
    s.alertCount++;
    appendLog(now, { internal: 'alert', ts: now, sid: s.id, rule: a.rule, label: a.label });
    notice('alert', s, a.label, a.who + ' in ' + (dispNames.get(s.id) || s.name));
  });
  timeRaised.forEach((k) => { if (!live.has(k)) timeRaised.delete(k); });
}

function apply(ev) {
  ev = cleanEvent(ev);
  if (!ev) return;
  const ts = ev.ts, sid = ev.session_id, E = ev.hook_event_name;
  let s = sessions.get(sid);
  if (!s) {
    s = { id: sid, cwd: ev.cwd || '', name: base(ev.cwd) || sid.slice(0, 8), transcript: ev.transcript_path || '', firstTs: ts, lastTs: ts,
      turnActive: false, attention: null, attentionTs: 0, tool: '', mainActivityTs: 0, pending: {}, subs: {}, ended: false, usage: { main: zero(), subs: {} },
      state: 'idle', stateTs: ts, runStart: ts, checks: {}, turn: 0, turnTs: ts,
      main: newAgent(), segs: [{ state: 'idle', start: ts, end: 0 }], turnStarts: [], alerts: new Map(), rev: 0, mainShort: '', chgIdx: 0, modelChanges: [],
      src: ev.src === 'codex' ? 'codex' : 'claude', days: new Set(), fileDay: {}, alertCount: 0, alertLog: [], lastStop: '', lastToolFailed: false, evModel: '', idxTs: 0 };
    sessions.set(sid, s);
  }
  account(s, ts);
  if (ev.transcript_path) s.transcript = ev.transcript_path;
  s.lastTs = ts; s.ended = false; s.days.add(day(ts));
  if (s.src === 'codex' && ev.model) s.evModel = ev.model;
  const aid = ev.agent_id;
  if (ev.cwd && !aid) s.cwd = ev.cwd;
  const st = dayStat(day(ts));
  st.sessions.add(sid);
  const i = ev.tool_input || {};
  let sub = null;
  if (aid && E !== 'SubagentStop') { sub = ensureSub(s, aid, ev.agent_type, ts); if (ev.cwd && ev.cwd !== s.cwd) sub.cwd = ev.cwd; }
  const who = sub ? sub.type : 'main';

  switch (E) {
    case 'SessionStart':
      pushFeed(ts, s, 'main', 'idle', 'Session started');
      break;
    case 'UserPromptSubmit':
      s.turnActive = true; s.attention = null; s.tool = 'Thinking'; s.pending = {}; s.mainActivityTs = ts;
      // New turn. Finished subagents stay attached to the session (grouped by turn) until it ends;
      // only the oldest finished ones are dropped once a session has more than maxSubsPerSession.
      s.turn++; s.turnTs = ts;
      s.turnStarts.push({ turn: s.turn, ts }); if (s.turnStarts.length > 200) s.turnStarts.shift();
      s.alerts.clear(); // a new turn clears every alert for the session
      s.lastStop = ''; s.lastToolFailed = false;
      {
        const done = Object.keys(s.subs).filter((k) => s.subs[k].status === 'done').sort((a, b) => s.subs[a].startTs - s.subs[b].startTs);
        const extra = Object.keys(s.subs).length - cfg.maxSubsPerSession;
        done.slice(0, Math.max(0, extra)).forEach((k) => { delete s.subs[k]; });
      }
      pushFeed(ts, s, 'main', 'work', 'Prompt submitted');
      break;
    case 'PreToolUse': {
      st.tools++;
      s.attention = null;
      const text = summary(ev.tool_name, i);
      if (sub) { sub.tool = text; sub.lastTs = ts; sub.status = 'work'; }
      else {
        s.turnActive = true; s.tool = text;
        if (isAgentTool(ev.tool_name)) {
          s.pending[ev.tool_use_id || ('p' + ts + s.main.tools)] = { type: i.subagent_type || '', desc: i.description || '', bg: !!i.run_in_background, ts, agentId: null, model: String(i.model || '').slice(0, 60) };
        } else s.mainActivityTs = ts;
      }
      trailAlerts(s, aid || 'main', who, sub || s.main, trailOpen(sub || s.main, ev, ts, text), ts);
      if (EDIT_TOOLS.has(ev.tool_name)) touchFile(s, ev, who, ts);
      pushFeed(ts, s, who, !sub && isAgentTool(ev.tool_name) ? 'wait' : 'work', text);
      break;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure':
      s.attention = null;
      {
        const ag = sub || s.main, ent = trailClose(ag, ev, E, ts, summary(ev.tool_name, i));
        s.lastToolFailed = failedOf(E, ev);
        if (E === 'PostToolUse' && !failedOf(E, ev)) {
          fileTouchAgent(s, ag, ev, ts);
          // The same tool and target succeeding again ends a looping alert.
          s.alerts.forEach((a, k) => { if (a.rule === 'looping' && a.agent === (aid || 'main') && a.tgtKey === ent.tool + '\t' + ent.tgt) s.alerts.delete(k); });
        } else trailAlerts(s, aid || 'main', who, ag, ent, ts);
      }
      if (sub) { sub.lastTs = ts; sub.tool = 'Thinking'; }
      else {
        if (isAgentTool(ev.tool_name)) {
          const p = s.pending[ev.tool_use_id];
          if (p) {
            // Cross-check: a foreground Agent call returning means its subagent has finished.
            if (!p.bg && p.agentId && s.subs[p.agentId]) {
              if (s.subs[p.agentId].status === 'work') { s.subs[p.agentId].status = 'done'; s.subs[p.agentId].endTs = ts; s.subs[p.agentId].tool = ''; }
              s.subs[p.agentId].returnTs = ts;
            }
            delete s.pending[ev.tool_use_id];
          }
        } else s.mainActivityTs = ts;
        s.tool = 'Thinking';
      }
      if (E === 'PostToolUseFailure') { st.fails++; pushFeed(ts, s, who, 'fail', 'Failed: ' + summary(ev.tool_name, i)); }
      if (ev.tool_name === 'Bash') recordCheck(s, ev, E, who, ts);
      if (EDIT_TOOLS.has(ev.tool_name)) {
        touchFile(s, ev, who, ts);
        const label = tail2(i.file_path || i.notebook_path);
        if (label && E === 'PostToolUse') {
          st.files[label] = (st.files[label] || 0) + 1;
          const fd = s.fileDay[day(ts)] || (s.fileDay[day(ts)] = {});
          if (fd[label] || Object.keys(fd).length < 200) fd[label] = (fd[label] || 0) + 1;
          const ks = Object.keys(st.files);
          if (ks.length > 300) ks.sort((a, b) => st.files[a] - st.files[b]).slice(0, 100).forEach((k) => { delete st.files[k]; });
        }
      }
      break;
    case 'PermissionRequest':
      if (!s.attention) s.attentionTs = ts;
      s.attention = 'Approve ' + summary(ev.tool_name, i);
      pushFeed(ts, s, who, 'ask', 'Permission needed: ' + summary(ev.tool_name, i));
      notice('ask', s, 'Needs you', s.attention, { tool: ev.tool_name || '', target: targetOf(ev.tool_name, i), permId: (permissions.find((p) => p.state === 'pending' && p.sid === sid && p.tool === ev.tool_name) || {}).id || null });
      break;
    case 'Notification': {
      const msg = String(ev.message || '');
      if (/permission|approv|elicitation/i.test((ev.notification_type || '') + ' ' + msg)) {
        if (!s.attention) { s.attention = msg || 'Permission needed'; s.attentionTs = ts; notice('ask', s, 'Needs you', s.attention); }
        pushFeed(ts, s, who, 'ask', msg || 'Permission needed');
      }
      break;
    }
    case 'SubagentStart':
      st.agents++;
      pushFeed(ts, s, who, 'work', 'Subagent started' + (sub.desc ? ': ' + sub.desc : ''));
      break;
    case 'SubagentStop': {
      const x = s.subs[aid];
      if (x) {
        x.status = 'done'; x.endTs = ts; x.lastTs = ts; x.tool = '';
        if (x.bg && !x.returnTs) x.returnTs = ts;
        trailSettle(x);
        notice('subdone', s, x.type + ' finished', x.desc);
        if (ev.agent_transcript_path) x.transcript = ev.agent_transcript_path;
        // Cross-check: if the Agent tool's return is missed, the stop still clears the wait.
        Object.keys(s.pending).forEach((k) => { if (s.pending[k].agentId === aid && !s.pending[k].bg) delete s.pending[k]; });
        pushFeed(ts, s, x.type, 'done', 'Subagent finished, result returned');
      }
      break;
    }
    case 'Stop':
    case 'StopFailure':
      if (E === 'StopFailure') notice('fail', s, 'Turn failed', s.tool);
      else if (s.turnActive && ts - s.turnTs > cfg.notifyTurnSeconds * 1000) notice('done', s, 'Turn finished', 'after ' + durText(ts - s.turnTs));
      s.turnActive = false; s.attention = null; s.pending = {}; s.tool = ''; s.lastStop = E;
      // A finished turn means every foreground subagent has returned; only background ones may still run.
      Object.keys(s.subs).forEach((k) => { const x = s.subs[k]; if (x.status === 'work' && !x.bg) { x.status = 'done'; x.endTs = ts; x.tool = ''; } });
      trailSettle(s.main);
      pushFeed(ts, s, 'main', E === 'Stop' ? 'idle' : 'fail', E === 'Stop' ? 'Turn finished' : 'Turn ended with an error');
      break;
    case 'SessionEnd':
      s.ended = true; s.turnActive = false; s.pending = {}; s.attention = null; s.tool = '';
      trailSettle(s.main); Object.keys(s.subs).forEach((k) => trailSettle(s.subs[k]));
      pushFeed(ts, s, 'main', 'ended', 'Session ended');
      break;
    default:
      break;
  }
  transition(s, ts);
  s.rev++;
  // Tools that can change files prompt a quick git refresh for this session's folder.
  if ((EDIT_TOOLS.has(ev.tool_name) || ev.tool_name === 'Bash') && /^PostToolUse/.test(E)) gitWake.add(aid && sub && sub.cwd ? sub.cwd : s.cwd);
  else if (E === 'Stop' || E === 'SubagentStop') gitWake.add(s.cwd);
}

// ---------- token usage (best guess, read from the session transcripts) ----------
function price(model) {
  const m = String(model || '').toLowerCase();
  const k = Object.keys(cfg.prices).filter((x) => x !== 'default' && m.indexOf(x.toLowerCase()) >= 0).sort((a, b) => b.length - a.length)[0];
  return cfg.prices[k || 'default'] || { in: 0, out: 0 };
}
// The ONE gate for reading a transcript: it must be a .jsonl file inside the user's .claude folder.
// Throws with code REFUSED (outside, wrong type, odd path) or MISSING (not there yet).
// Allowed transcript folders: the user's .claude folder, plus the Codex folder when Codex transcripts are on.
function transcriptRoots() {
  const out = [];
  [process.env.AGENT_OPS_CLAUDE_DIR || path.join(os.homedir(), '.claude')].concat(cfg.codex && cfg.codexTranscripts ? [CODEX_DIR] : []).forEach((d) => { try { out.push(fs.realpathSync(d)); } catch (e) { /* folder missing */ } });
  return out;
}
const under = (p, root) => { const win = process.platform === 'win32'; return (win ? p.toLowerCase() : p).startsWith((win ? root.toLowerCase() : root) + path.sep); };
const isCodexFile = (real) => { try { return under(real, fs.realpathSync(CODEX_DIR)); } catch (e) { return false; } };
function safeTranscript(p) {
  const fail = (code, msg) => { const e = new Error(msg); e.code = code; throw e; };
  if (typeof p !== 'string' || !p || p.indexOf('\0') >= 0) fail('REFUSED', 'no transcript path');
  const roots = transcriptRoots();
  if (!roots.length) fail('REFUSED', 'no .claude folder');
  let real;
  try { real = fs.realpathSync(p); } catch (e) {
    // Not there yet: judge the path as written so a missing file outside the allowed folders is still refused.
    const inside = roots.some((r) => under(path.resolve(p), r));
    fail(inside ? 'MISSING' : 'REFUSED', inside ? 'transcript not found' : 'path is outside .claude');
  }
  if (!roots.some((r) => under(real, r)) || !/\.jsonl$/i.test(real)) fail('REFUSED', 'path is outside .claude');
  if (!fs.statSync(real).isFile()) fail('REFUSED', 'not a file');
  return real;
}
// Codex rollout files: only token counts, the model id and rate limits are read, never message text.
// Fields (seen in real files): turn_context.payload.model; event_msg/token_count.payload.info.total_token_usage
// {input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens}; payload.rate_limits.{primary,secondary}
// {used_percent, window_minutes, resets_at (seconds)}.
function readCodexUsage(file) {
  let t = trackers.get(file);
  if (!t) { t = { pos: 0, rem: '', tot: zero(), model: '', firstModel: '', changes: [], raw: null }; trackers.set(file, t); }
  let stt;
  try { stt = fs.statSync(file); } catch (e) { return t.tot; }
  if (stt.size < t.pos) { t.pos = 0; t.rem = ''; t.model = ''; t.firstModel = ''; t.changes = []; }
  if (t.pos === 0 && stt.size > 20e6) { t.pos = stt.size - 8e6; t.rem = '\u0000skip'; } // huge file: the latest totals are near the end
  if (stt.size > t.pos) {
    try {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(stt.size - t.pos);
      fs.readSync(fd, buf, 0, buf.length, t.pos);
      fs.closeSync(fd);
      t.pos = stt.size;
      const lines = (t.rem.charAt(0) === '\u0000' ? '' : t.rem) + buf.toString('utf8');
      const parts = (t.rem.charAt(0) === '\u0000' ? lines.slice(lines.indexOf('\n') + 1) : lines).split('\n');
      t.rem = parts.pop();
      for (const l of parts) {
        const tc = l.indexOf('"token_count"') >= 0, cx = l.indexOf('"turn_context"') >= 0;
        if (!tc && !cx) continue;
        try {
          const o = JSON.parse(l), p = o.payload || {};
          if (cx && p.model && typeof p.model === 'string') {
            if (!t.firstModel) t.firstModel = p.model; else if (p.model !== t.model) t.changes.push({ ts: Date.parse(o.timestamp) || Date.now(), from: t.model, to: p.model });
            t.model = p.model;
          }
          if (tc && p.type === 'token_count') {
            const u = p.info && p.info.total_token_usage;
            if (u) t.raw = u;
            if (p.rate_limits) takeCodexLimits(p.rate_limits, Date.parse(o.timestamp) || Date.now());
          }
        } catch (e) { /* partial or non-JSON line */ }
      }
      const u = t.raw || {}, pr = price(t.model), cr = u.cached_input_tokens || 0, cw = u.cache_write_input_tokens || 0;
      const inn = Math.max(0, (u.input_tokens || 0) - cr - cw), out = u.output_tokens || 0; // OpenAI counts cached input inside input_tokens
      t.tot = { in: inn, out, cr, cw, cost: (inn * pr.in + out * pr.out + cr * pr.in * cfg.cacheReadFactor + cw * pr.in) / 1e6, model: t.model };
    } catch (e) { /* file busy, try again next pass */ }
  }
  return t.tot;
}
function readUsage(file) {
  if (!file) return zero();
  try { file = safeTranscript(file); } catch (e) { return zero(); }
  if (isCodexFile(file)) return readCodexUsage(file);
  let t = trackers.get(file);
  if (!t) { t = { pos: 0, rem: '', msgs: new Map(), tot: zero(), model: '', firstModel: '', changes: [] }; trackers.set(file, t); }
  let stt;
  try { stt = fs.statSync(file); } catch (e) { return t.tot; }
  if (stt.size < t.pos) { t.pos = 0; t.rem = ''; t.msgs.clear(); t.model = ''; t.firstModel = ''; t.changes = []; }
  if (stt.size > t.pos) {
    try {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(stt.size - t.pos);
      fs.readSync(fd, buf, 0, buf.length, t.pos);
      fs.closeSync(fd);
      t.pos = stt.size;
      const lines = (t.rem + buf.toString('utf8')).split('\n');
      t.rem = lines.pop();
      for (const l of lines) {
        if (l.indexOf('"usage"') < 0) continue;
        try {
          const o = JSON.parse(l);
          const m = o.message;
          if (m && m.usage) t.msgs.set(m.id || o.uuid || String(t.msgs.size), { model: m.model || '', u: m.usage });
          if (m && m.model && m.model !== '<synthetic>') {
            if (!t.firstModel) t.firstModel = m.model;
            else if (m.model !== t.model) t.changes.push({ ts: Date.parse(o.timestamp) || Date.now(), from: t.model, to: m.model });
            t.model = m.model;
          }
        } catch (e) { /* partial or non-JSON line */ }
      }
      const tot = zero();
      t.msgs.forEach((v) => {
        const u = v.u, p = price(v.model);
        const a = u.input_tokens || 0, b = u.output_tokens || 0, c = u.cache_read_input_tokens || 0, w = u.cache_creation_input_tokens || 0;
        tot.in += a; tot.out += b; tot.cr += c; tot.cw += w;
        tot.cost += (a * p.in + b * p.out + c * p.in * cfg.cacheReadFactor + w * p.in * cfg.cacheWriteFactor) / 1e6;
      });
      tot.model = t.model;
      t.tot = tot;
    } catch (e) { /* file busy, try again next pass */ }
  }
  return t.tot;
}
const addU = (a, b) => ({ in: a.in + b.in, out: a.out + b.out, cr: a.cr + b.cr, cw: a.cw + b.cw, cost: a.cost + b.cost });
const subFile = (s, sub) => sub.transcript || path.join(path.dirname(s.transcript), s.id, 'subagents', 'agent-' + sub.id + '.jsonl');
// A model seen for the main agent. A different family from the last one is a change, shown as a timeline marker.
function observeModel(s, short, ts) {
  if (!short) return;
  if (s.mainShort && s.mainShort !== short) { s.modelChanges.push({ ts, from: s.mainShort, to: short }); if (s.modelChanges.length > 20) s.modelChanges.shift(); }
  s.mainShort = short;
}
function refreshUsage(s) {
  if (!s.transcript) return false;
  const before = JSON.stringify(s.usage);
  s.usage.main = readUsage(s.transcript);
  try {
    const t = trackers.get(safeTranscript(s.transcript));
    if (t && !s.mainShort) s.mainShort = shortModel(t.firstModel);
    if (t) for (; s.chgIdx < t.changes.length; s.chgIdx++) observeModel(s, shortModel(t.changes[s.chgIdx].to), t.changes[s.chgIdx].ts);
  } catch (e) { /* no readable transcript yet */ }
  Object.keys(s.subs).forEach((id) => { s.usage.subs[id] = readUsage(subFile(s, s.subs[id])); });
  let tot = s.usage.main;
  Object.keys(s.usage.subs).forEach((id) => { tot = addU(tot, s.usage.subs[id]); });
  s.usage.total = tot;
  dayUsage.set(s.id, { day: day(s.lastTs), tot });
  return before !== JSON.stringify(s.usage);
}

// ---------- model on every agent (feature 9). Only model ids and effort are read from agent files. ----------
const defCache = new Map();
function agentDefModel(type, cwd) {
  if (!/^[\w.-]{1,64}$/.test(type || '')) return '';
  const now = Date.now();
  for (const dir of [cwd && path.join(cwd, '.claude', 'agents'), path.join(os.homedir(), '.claude', 'agents')]) {
    if (!dir) continue;
    const f = path.join(dir, type + '.md');
    let c = defCache.get(f);
    if (!c || now - c.t > 2000) {
      let mtime = 0, model = c ? c.model : '';
      try { mtime = fs.statSync(f).mtimeMs; } catch (e) { model = ''; }
      if (mtime && (!c || c.mtime !== mtime)) {
        try {
          const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(f, 'utf8').slice(0, 4000));
          const mm = fm && /^model:\s*["']?([^"'\r\n#]+?)["']?\s*$/m.exec(fm[1]);
          model = mm ? mm[1].trim() : '';
        } catch (e) { model = ''; }
      }
      c = { t: now, mtime, model }; defCache.set(f, c);
    }
    if (c.model) return c.model;
  }
  return '';
}
// Main agent: the status line is the freshest signal (it moves the moment /model is used); the transcript gives the full id.
function mainModel(s) {
  const x = sessionExtra.get(s.id) || {}, t = s.usage.main.model || '', e = s.evModel || '';
  return { full: t || x.model || e, short: shortModel(x.model || t || e), source: t || x.model || e ? 'confirmed' : '' };
}
function subModel(s, sub) {
  const t = (s.usage.subs[sub.id] || {}).model;
  if (t) return { full: t, short: shortModel(t), source: 'confirmed' };
  const e = sub.reqModel || agentDefModel(sub.type, sub.cwd || s.cwd);
  if (e && e !== 'inherit') return { full: e, short: shortModel(e), source: 'expected' };
  const m = mainModel(s);
  return { full: m.full, short: m.short, source: m.short ? 'inherited' : '' };
}
const trailView = (x) => ({ id: x.id, ts: x.ts, tool: x.tool, text: x.text, state: x.state, dur: x.dur });
function modelFields(m, effort) {
  return cfg.modelBadges ? { model: m.short, modelFull: m.full, modelSource: m.source, effort: effort || '' } : { model: '', modelFull: '', modelSource: '', effort: '' };
}
function liveView(ag, m, effort) {
  return Object.assign({
    trail: cfg.toolTrail ? ag.trail.slice(-cfg.toolTrailLength).map(trailView) : [],
    files: cfg.filesPerAgent ? fileCounts(ag) : { read: 0, edited: 0, searched: 0 }
  }, modelFields(m, effort));
}
const fileList = (ag) => Array.from(ag.files.values()).sort((a, b) => (b.edit > 0) - (a.edit > 0) || b.last - a.last)
  .map((f) => ({ path: f.path, rel: tail2(f.path), read: f.read, edit: f.edit, search: f.search, last: f.last }));

// ---------- account limits, from the status line data ----------
let limits = readJson(LIMITS_FILE, null);
const samples = { five: [], seven: [] };
let lastLimitSave = 0;
function toMs(v) {
  if (v == null) return 0;
  if (typeof v === 'string') { const t = Date.parse(v); if (!isNaN(t)) return t; v = Number(v); }
  if (!isFinite(v)) return 0;
  return v < 1e12 ? v * 1000 : v;
}
// Keep recent readings so the burn rate can be worked out; a new window or a lower value starts over.
function sampleInto(sm, prev, pct, resetsAt, now, k) {
  if (prev && (Math.abs((prev.resetsAt || 0) - resetsAt) > 120000 || pct < prev.pct - 0.5)) sm.length = 0;
  const last = sm[sm.length - 1];
  if (!last || last.pct !== pct || now - last.t > 60000) sm.push({ t: now, pct });
  const keep = k === 'five' ? 3 * 3600000 : 24 * 3600000;
  while (sm.length && now - sm[0].t > keep) sm.shift();
}
const codexSamples = { five: [], seven: [] };
// Codex reports primary (5 hour) and secondary (weekly) windows inside its transcript.
function takeCodexLimits(rl, at) {
  if (!cfg.codex || !rl || typeof rl !== 'object' || (codexLimits && codexLimits.asOf > at)) return;
  const out = codexLimits ? Object.assign({}, codexLimits) : {};
  [rl.primary, rl.secondary].forEach((r) => {
    if (!r || typeof r.used_percent !== 'number') return;
    const k = Number(r.window_minutes) <= 600 ? 'five' : 'seven', pct = Math.max(0, Math.min(100, r.used_percent)), resetsAt = toMs(r.resets_at);
    sampleInto(codexSamples[k], out[k], pct, resetsAt, Date.now(), k);
    out[k] = { pct, resetsAt };
  });
  out.asOf = at; codexLimits = out;
}
function takeLimits(rl, now) {
  if (!rl || typeof rl !== 'object') return false;
  const out = limits ? JSON.parse(JSON.stringify(limits)) : {};
  let any = false;
  [['five', 'five_hour'], ['seven', 'seven_day']].forEach((pair) => {
    const k = pair[0], r = rl[pair[1]];
    if (!r || typeof r.used_percentage !== 'number') return;
    const pct = Math.max(0, Math.min(100, r.used_percentage));
    const resetsAt = toMs(r.resets_at);
    sampleInto(samples[k], out[k], pct, resetsAt, now, k);
    out[k] = { pct, resetsAt };
    any = true;
  });
  if (any) {
    out.asOf = now; limits = out;
    if (now - lastLimitSave > 30000) { lastLimitSave = now; fs.writeFile(LIMITS_FILE, JSON.stringify(out), () => {}); }
  }
  return any;
}
function limitView(k, now, windowMs, src, smp) {
  const lim = src || limits, sm = (smp || samples)[k];
  if (!lim || !lim[k]) return null;
  const L = lim[k];
  const o = { pct: L.pct, resetsAt: L.resetsAt, windowMs, elapsedFrac: null, ratePerHour: null, hitInMs: null, projectedAtReset: null, expired: false };
  if (L.resetsAt) {
    o.expired = now >= L.resetsAt;
    o.elapsedFrac = Math.max(0, Math.min(1, 1 - (L.resetsAt - now) / windowMs));
  }
  // Burn rate over the last 30 minutes, measured up to now so an idle spell lowers it.
  const first = sm.find((x) => now - x.t <= 30 * 60000);
  if (first && now - first.t >= 3 * 60000 && L.pct >= first.pct) {
    const rate = (L.pct - first.pct) / (now - first.t);
    o.ratePerHour = rate * 3600000;
    if (rate > 0 && L.pct < 100) o.hitInMs = (100 - L.pct) / rate;
    if (L.resetsAt && !o.expired) o.projectedAtReset = Math.min(999, L.pct + rate * (L.resetsAt - now));
  }
  return o;
}

// A limit warning fires once per window at 80% and again at 95%.
const limitLvl = { five: { r: 0, l: 0 }, seven: { r: 0, l: 0 } };
function limitNotices() {
  [['five', '5-hour'], ['seven', 'Weekly']].forEach((p) => {
    const L = limits && limits[p[0]], m = limitLvl[p[0]];
    if (!L) return;
    if (Math.abs(m.r - L.resetsAt) > 120000) { m.r = L.resetsAt; m.l = 0; }
    const lvl = L.pct >= 95 ? 95 : L.pct >= 80 ? 80 : 0;
    if (lvl > m.l) { m.l = lvl; notice('limit', null, p[1] + ' limit at ' + Math.round(L.pct) + '%', 'Crossed ' + lvl + '%'); }
    else if (lvl < m.l) m.l = lvl;
  });
}

// ---------- git state, read-only, from each session's folder ----------
const gitCache = new Map();
let gitWake = new Set();
let gitMissing = false;
const prCache = new Map();
let ghStatus = { state: 'unknown', until: 0 };
const PR_SKIP = /^(main|master|trunk|develop|HEAD)$/;

function run(cmd, args, cwd, timeout) {
  return new Promise((resolve) => {
    if (NO_GIT && (cmd === 'git' || cmd === 'gh')) return resolve({ err: Object.assign(new Error('git reads are off'), { code: 'NOGIT' }), stdout: '', stderr: '' });
    execFile(cmd, args, {
      cwd, timeout, windowsHide: true, maxBuffer: 8e6,
      env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' })
    }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}
const git = (cwd, args) => run('git', ['--no-optional-locks'].concat(args), cwd, 8000);

async function readGit(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const top = await git(cwd, ['rev-parse', '--show-toplevel', '--git-common-dir']);
  if (top.err) { if (top.err.code === 'ENOENT') gitMissing = true; return null; }
  gitMissing = false;
  const lines = top.stdout.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const root = lines[0];
  const common = path.resolve(cwd, lines[1]);
  const cb = path.basename(common);
  const repo = cb === '.git' ? path.basename(path.dirname(common)) : cb;
  const r = await Promise.all([
    git(cwd, ['status', '--porcelain=v2', '--branch']),
    git(cwd, ['log', '-1', '--format=%ct%x09%s']),
    git(cwd, ['stash', 'list']),
    git(cwd, ['worktree', 'list', '--porcelain'])
  ]);
  let branch = '', oid = '', upstream = '', ahead = 0, behind = 0, hasAb = false, staged = 0, modified = 0, untracked = 0, conflicted = 0;
  r[0].stdout.split(/\r?\n/).forEach((l) => {
    if (l.startsWith('# branch.head ')) branch = l.slice(14);
    else if (l.startsWith('# branch.oid ')) oid = l.slice(13);
    else if (l.startsWith('# branch.upstream ')) upstream = l.slice(18);
    else if (l.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(l); if (m) { ahead = +m[1]; behind = +m[2]; hasAb = true; } }
    else if (l.startsWith('1 ') || l.startsWith('2 ')) { const xy = l.slice(2, 4); if (xy[0] !== '.') staged++; if (xy[1] !== '.') modified++; }
    else if (l.startsWith('u ')) conflicted++;
    else if (l.startsWith('? ')) untracked++;
  });
  const detached = branch === '(detached)';
  if (detached) branch = oid.slice(0, 7);
  let lastCommitTs = 0, subject = '';
  const lg = r[1].stdout.trim().split('\t');
  if (lg[0] && /^\d+$/.test(lg[0])) { lastCommitTs = +lg[0] * 1000; subject = (lg[1] || '').slice(0, 60); }
  const stash = r[2].stdout.split(/\r?\n/).filter(Boolean).length;
  const worktrees = [];
  let cur = null;
  r[3].stdout.split(/\r?\n/).forEach((l) => {
    if (l.startsWith('worktree ')) { cur = { path: l.slice(9), branch: '', bare: false }; worktrees.push(cur); }
    else if (cur && l.startsWith('branch ')) cur.branch = l.slice(7).replace(/^refs\/heads\//, '');
    else if (cur && l === 'bare') cur.bare = true;
    else if (cur && l === 'detached') cur.branch = '(detached)';
  });
  return { root, key: common, repo, branch, detached, upstream, ahead, behind, hasAb, staged, modified, untracked, conflicted,
    dirty: staged + modified + untracked + conflicted > 0, dirtySince: 0, stash, lastCommitTs, subject, worktrees };
}
async function refreshGit(cwd) {
  let c = gitCache.get(cwd);
  if (!c) { c = { ts: 0, info: null, busy: false }; gitCache.set(cwd, c); }
  if (c.busy) return;
  c.busy = true;
  try {
    const info = await readGit(cwd);
    if (info) {
      const prev = c.info;
      if (info.dirty) info.dirtySince = prev && prev.dirtySince && prev.lastCommitTs === info.lastCommitTs ? prev.dirtySince : Date.now();
      c.info = info;
    } else c.info = null;
  } catch (e) { /* keep the previous reading */ }
  c.ts = Date.now(); c.busy = false;
}
async function refreshPr(key, cwd) {
  let c = prCache.get(key);
  if (!c) { c = { ts: 0, data: null, state: '', busy: false }; prCache.set(key, c); }
  if (c.busy) return;
  c.busy = true;
  try {
    const r = await run('gh', ['pr', 'view', '--json', 'number,title,state,isDraft,reviewDecision,statusCheckRollup,url'], cwd, 20000);
    if (r.err) {
      if (r.err.code === 'ENOENT') ghStatus = { state: 'missing', until: Infinity };
      else if (/no pull requests found/i.test(r.stderr)) { c.data = null; c.state = 'none'; ghStatus = { state: 'ok', until: 0 }; }
      else if (/auth|log in|login|token/i.test(r.stderr)) ghStatus = { state: 'auth', until: Date.now() + 600000 };
      else { c.data = null; c.state = 'error'; }
    } else {
      const j = JSON.parse(r.stdout);
      const ck = { pass: 0, fail: 0, pending: 0 };
      (j.statusCheckRollup || []).forEach((x) => {
        const concl = String(x.conclusion || '').toUpperCase(), state = String(x.state || '').toUpperCase(), status = String(x.status || '').toUpperCase();
        if (state) { if (state === 'SUCCESS') ck.pass++; else if (state === 'FAILURE' || state === 'ERROR') ck.fail++; else ck.pending++; }
        else if (status && status !== 'COMPLETED') ck.pending++;
        else if (concl === 'SUCCESS' || concl === 'NEUTRAL' || concl === 'SKIPPED') ck.pass++;
        else if (concl) ck.fail++;
        else ck.pending++;
      });
      c.data = { number: j.number, title: String(j.title || '').slice(0, 60), state: String(j.state || ''), draft: !!j.isDraft,
        review: String(j.reviewDecision || ''), checks: ck, url: /^https:\/\//.test(j.url || '') ? j.url : '' };
      c.state = 'ok'; ghStatus = { state: 'ok', until: 0 };
    }
  } catch (e) { c.state = 'error'; }
  c.ts = Date.now(); c.busy = false;
}
function prView(info) {
  if (!info || !cfg.pullRequests || info.detached || PR_SKIP.test(info.branch)) return null;
  const c = prCache.get(info.root + '|' + info.branch);
  return c && c.state === 'ok' && c.data ? c.data : null;
}
function gitTick() {
  const now = Date.now();
  const want = new Set();
  sessions.forEach((s) => {
    if (s.ended || now - s.lastTs > 6 * 3600000) return;
    if (s.cwd) want.add(s.cwd);
    Object.keys(s.subs).forEach((k) => { const x = s.subs[k]; if (x.cwd && x.status === 'work') want.add(x.cwd); });
  });
  let started = 0;
  want.forEach((cwd) => {
    const c = gitCache.get(cwd);
    const age = c ? now - c.ts : Infinity;
    let active = false;
    sessions.forEach((s) => { if (s.cwd === cwd && (s.turnActive || now - s.lastTs < 120000)) active = true; });
    const ttl = (active ? cfg.gitRefreshSeconds : 60) * 1000;
    const woke = gitWake.has(cwd) && age > 1500;
    if ((age >= ttl || woke) && started < 3 && !(c && c.busy)) { gitWake.delete(cwd); started++; refreshGit(cwd).then(broadcast); }
  });
  gitWake.forEach((k) => { if (!want.has(k)) gitWake.delete(k); });
  gitCache.forEach((c, k) => { if (!want.has(k) && now - c.ts > 600000) gitCache.delete(k); });
  if (cfg.pullRequests && ghStatus.state !== 'missing' && !(ghStatus.state === 'auth' && now < ghStatus.until)) {
    let n = 0;
    gitCache.forEach((c, cwd) => {
      const i = c.info;
      if (!i || !want.has(cwd) || i.detached || PR_SKIP.test(i.branch)) return;
      const key = i.root + '|' + i.branch, p = prCache.get(key);
      const age = p ? now - p.ts : Infinity;
      const ttl = (p && p.state === 'error' ? 300 : cfg.prRefreshSeconds) * 1000;
      if (age >= ttl && n < 2 && !(p && p.busy)) { n++; refreshPr(key, cwd).then(broadcast); }
    });
  }
}

// ---------- cost by agent type (feature 6): summary lines in the day log, rebuilt by replay() ----------
const logFile = (ts) => path.join(LOG_DIR, day(ts) + '.jsonl');
// Synchronous so lines land in the order events arrived; replay() depends on that order.
const appendLog = (ts, o) => { try { fs.appendFileSync(logFile(ts), JSON.stringify(o) + '\n'); } catch (e) { /* disk full or locked: live state still works */ } };
const NUM = ['in', 'out', 'cr', 'cw', 'cost', 'tools', 'fails'];
function recordSummary(r) {
  const q = sidSum.get(r.sid) || { cost: 0, tokens: 0 };
  q.cost += r.cost || 0; q.tokens += (r.in || 0) + (r.out || 0) + (r.cr || 0) + (r.cw || 0); sidSum.set(r.sid, q);
  idxDirty.add(r.sid);
  const rows = agentDays[r.day] || (agentDays[r.day] = []);
  rows.push(r); if (rows.length > 5000) rows.shift();
  if (r.agent === 'main') {
    const p = mainSumPrev.get(r.sid) || { in: 0, out: 0, cr: 0, cw: 0, cost: 0, tools: 0, fails: 0 };
    NUM.forEach((k) => { p[k] += r[k] || 0; });
    mainSumPrev.set(r.sid, p);
  } else summarized.add(r.sid + '|' + r.agent);
}
function writeSummary(r) { appendLog(r.ts, Object.assign({ internal: 'agentsummary' }, r)); recordSummary(r); }
// Main agent: what the transcript holds beyond what earlier turns already summarised.
function summariseMain(s, ts) {
  const u = s.usage.main, p = mainSumPrev.get(s.id) || {};
  const r = { ts, day: day(s.turnTs), sid: s.id, agent: 'main', type: 'main', model: mainModel(s).full, start: s.turnTs, end: ts };
  NUM.forEach((k) => { r[k] = Math.max(0, (k === 'tools' || k === 'fails' ? s.main[k] : u[k]) - (p[k] || 0)); });
  if (r.in + r.out + r.cr + r.cw + r.tools > 0) writeSummary(r);
}
// Subagent: once its transcript has stopped growing for 30 s, so late usage is included.
function watchSub(s, sub) {
  const k = s.id + '|' + sub.id;
  if (!summarized.has(k) && !sumWatch.has(k)) sumWatch.set(k, { s, sub, size: -2, since: Date.now() });
}
function scanSummaries(now) {
  sumWatch.forEach((w, k) => {
    let size = -1;
    try { size = fs.statSync(safeTranscript(subFile(w.s, w.sub))).size; } catch (e) { /* no transcript: treat as stable */ }
    if (size !== w.size) { w.size = size; w.since = now; return; }
    if (now - w.since < SETTLE_MS) return;
    sumWatch.delete(k);
    if (summarized.has(k)) return;
    const u = readUsage(subFile(w.s, w.sub)), y = w.sub;
    writeSummary({ ts: now, day: day(y.startTs), sid: w.s.id, agent: y.id, type: y.type, model: u.model || subModel(w.s, y).full, start: y.startTs, end: y.endTs || y.lastTs,
      in: u.in, out: u.out, cr: u.cr, cw: u.cw, cost: u.cost, tools: y.tools, fails: y.fails });
  });
}
function agentTypes(range) {
  const from = range === 'week' ? day(Date.now() - 6 * 86400000) : day(Date.now()), to = day(Date.now());
  const g = new Map();
  let cost = 0, tokens = 0;
  Object.keys(agentDays).filter((d) => d >= from && d <= to).forEach((d) => agentDays[d].forEach((r) => {
    const m = shortModel(r.model), k = r.type + '|' + m;
    let x = g.get(k);
    if (!x) { x = { type: r.type, model: m, runs: 0, totalMs: 0, tokens: 0, cost: 0, tools: 0, fails: 0 }; g.set(k, x); }
    x.runs++; x.totalMs += Math.max(0, (r.end || 0) - (r.start || 0)); x.tokens += r.in + r.out + r.cr + r.cw; x.cost += r.cost; x.tools += r.tools; x.fails += r.fails;
    cost += r.cost; tokens += r.in + r.out + r.cr + r.cw;
  }));
  const rows = Array.from(g.values()).sort((a, b) => b.cost - a.cost).map((x) => ({ type: x.type, model: x.model, runs: x.runs, avgMs: x.type === 'main' ? null : x.totalMs / x.runs,
    totalMs: x.totalMs, tokens: x.tokens, cost: x.cost, failRate: x.tools ? x.fails / x.tools : 0, share: cost ? x.cost / cost : 0 }));
  return { range: range === 'week' ? 'week' : 'today', rows, total: { cost, tokens }, note: range === 'week' && cfg.retentionDays < 7 ? 'Set retentionDays to 7 or more for a full week.' : '' };
}

const pageCfg = () => Object.assign({ timeline: !!cfg.timeline, timelineDefault: cfg.timelineDefault, toolTrail: !!cfg.toolTrail, toolTrailLength: cfg.toolTrailLength, alerts: !!cfg.alerts,
  filesPerAgent: !!cfg.filesPerAgent, notifications: !!cfg.notifications, notifyTurnSeconds: cfg.notifyTurnSeconds, agentTypes: !!cfg.agentTypes, resultPanel: !!cfg.resultPanel,
  themes: !!cfg.themes, defaultTheme: cfg.defaultTheme, modelBadges: !!cfg.modelBadges, quietSeconds: cfg.quietSeconds },
  { permissionApproval: !!cfg.permissionApproval, permissionHoldSeconds: holdSeconds(), awayCard: !!cfg.awayCard, awayMinutes: cfg.awayMinutes, history: !!cfg.history, pinnedSessions: !!cfg.pinnedSessions && !!cfg.history,
    ambient: !!cfg.ambient, ambientDimMinutes: cfg.ambientDimMinutes, ambientNight: cfg.ambientNight, codex: !!cfg.codex, codexTranscripts: !!cfg.codexTranscripts, projects: !!cfg.projects, constellation: cfg.constellation !== false, codeMap: cfg.codeMap !== false, userName: userName() });
// The first name used in greetings: config userName, else the account name, tidied ("david.byers" -> "David").
const userName = () => { let n = String(cfg.userName || ''); if (!n) { try { n = os.userInfo().username || ''; } catch (e) { n = ''; } n = n.split(/[._\s-]/)[0]; } n = n.replace(/[^\p{L}\p{N}' -]/gu, '').slice(0, 40); return n ? n.charAt(0).toUpperCase() + n.slice(1) : ''; };
const holdSeconds = () => Math.min(50, Math.max(5, Number(cfg.permissionHoldSeconds) || 20));

// ---------- heavy data for one session, only when the page asks (shared foundation 4) ----------
const tokSum = (x) => (x ? x.in + x.out + x.cr + x.cw : 0);
function detail(s, at) {
  const subs = {};
  Object.keys(s.subs).forEach((k) => {
    const y = s.subs[k], u = s.usage.subs[k];
    subs[k] = Object.assign({ id: y.id, type: y.type, desc: y.desc, bg: y.bg, status: y.status, turn: y.turn || 0, startTs: y.startTs, endTs: y.endTs, callTs: y.callTs, returnTs: y.returnTs,
      trail: y.trail.map(trailView), files: fileList(y), tokens: tokSum(u), cost: u ? u.cost : 0 }, modelFields(subModel(s, y), ''));
  });
  const x = sessionExtra.get(s.id) || {};
  return { id: s.id, rev: s.rev, now: at || Date.now(), turnStarts: s.turnStarts, segments: s.segs, modelChanges: s.modelChanges,
    main: Object.assign({ trail: s.main.trail.map(trailView), files: fileList(s.main) }, modelFields(mainModel(s), x.effort)), subs };
}

// ---------- brief and result for the side drawer (feature 7): read from disk on demand, never stored ----------
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '');
function transcriptLines(real) {
  const size = fs.statSync(real).size, fd = fs.openSync(real, 'r');
  try {
    const read = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos); return b.toString('utf8').split('\n'); };
    if (size <= 8e6) return read(0, size);
    const head = read(0, 1e6); head.pop();            // drop the cut-off last line
    const tail = read(size - 4e6, 4e6); tail.shift(); // and the cut-off first line
    return head.concat(tail);
  } finally { fs.closeSync(fd); }
}
function agentPanel(s, agent) {
  const isMain = agent === 'main', sub = isMain ? null : s.subs[agent];
  if (!isMain && !sub) return { code: 404, body: { error: 'unknown agent' } };
  const u = isMain ? s.usage.main : s.usage.subs[agent];
  const x = sessionExtra.get(s.id) || {};
  const body = Object.assign({
    state: isMain ? (s.turnActive ? 'running' : 'done') : sub.status === 'work' ? 'running' : 'done',
    type: isMain ? 'main' : sub.type, desc: isMain ? '' : sub.desc, turn: isMain ? s.turn : sub.turn, startTs: isMain ? s.turnTs : sub.startTs, endTs: isMain ? (s.turnActive ? 0 : s.lastTs) : sub.endTs,
    tokens: tokSum(u), cost: u ? u.cost : 0, brief: null, result: null, truncated: false, notes: []
  }, modelFields(isMain ? mainModel(s) : subModel(s, sub), isMain ? x.effort : ''));
  let real;
  try { real = safeTranscript(isMain ? s.transcript : subFile(s, sub)); } catch (e) {
    if (e.code === 'REFUSED') return { code: 403, body: { error: 'Transcript path refused: it is not a .jsonl file inside your .claude folder.' } };
    body.notes.push('Transcript not found yet.');
    return { code: 200, body };
  }
  let brief = null, result = null;
  try {
    transcriptLines(real).forEach((l) => {
      if (!l) return;
      let o; try { o = JSON.parse(l); } catch (e) { return; }
      const m = o && o.message;
      if (!m) return;
      const role = m.role || o.type, t = textOf(m.content).trim();
      if (!t) return;
      if (role === 'user') { if (isMain) result = null; else if (brief === null) brief = t; } else if (role === 'assistant') result = t;
    });
  } catch (e) { body.notes.push('Transcript could not be read.'); }
  const trim = (t) => { if (t && t.length > 20000) { body.truncated = true; return cap(t, 20000); } return t; };
  body.brief = isMain ? null : trim(brief); body.result = trim(result);
  if (!isMain && brief === null) body.notes.push('Brief not found in the transcript.');
  if (result === null) body.notes.push(body.state === 'running' ? 'No reply yet.' : 'Result not found in the transcript.');
  return { code: 200, body };
}

// ---------- throwaway replay: run events through apply() into empty globals, never touching live state ----------
// apply() only writes sessions, feed, stats, fileTouch, gitWake and (via notice) nothing while replaying, so swapping those is enough.
function throwaway(fn) {
  const sv = [sessions, feed, stats, fileTouch, gitWake, sessionExtra, replaying];
  sessions = new Map(); feed = []; stats = {}; fileTouch = new Map(); gitWake = new Set(); sessionExtra = new Map(); replaying = true;
  try { return fn(); } finally { [sessions, feed, stats, fileTouch, gitWake, sessionExtra, replaying] = sv; }
}
function atomicWrite(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text); fs.renameSync(tmp, file);
}
const logDays = () => { try { return fs.readdirSync(LOG_DIR).map((f) => /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f)).filter(Boolean).map((m) => m[1]).sort(); } catch (e) { return []; } };
const dayLines = (d) => { try { return fs.readFileSync(path.join(LOG_DIR, d + '.jsonl'), 'utf8').split('\n'); } catch (e) { return []; } };
function dayRange(d) { const p = d.split('-').map(Number); return [new Date(p[0], p[1] - 1, p[2]).getTime(), new Date(p[0], p[1] - 1, p[2] + 1).getTime()]; }
const dayMinus = (d, n) => { const p = d.split('-').map(Number); return day(new Date(p[0], p[1] - 1, p[2] - n).getTime()); };

// ---------- project key (shared foundation 2). Sync file walk instead of spawning git, so it is cheap on every snapshot. ----------
const projCache = new Map();
const pub = (p) => ({ id: p.id, name: p.name });
function gitRootOf(cwd) {
  let dir = path.resolve(cwd);
  for (let n = 0; n < 25; n++) {
    const g = path.join(dir, '.git');
    try {
      const st = fs.statSync(g);
      if (st.isDirectory()) return dir;
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
      if (m) {
        const gd = path.resolve(dir, m[1].trim()), i = gd.replace(/\\/g, '/').lastIndexOf('/worktrees/');
        return i > 0 ? path.dirname(gd.slice(0, i)) : dir; // a worktree maps to its main repository
      }
    } catch (e) { /* no .git here, go up */ }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return '';
}
function projectOf(cwd) {
  cwd = String(cwd || '');
  let p = projCache.get(cwd);
  if (p) return p;
  const root = (cwd && !NO_GIT && gitRootOf(cwd)) || cwd;
  const names = cfg.projectNames || {}, cands = [nk(root), nk(cwd)];
  const hit = Object.keys(names).find((k) => cands.indexOf(nk(k)) >= 0);
  const name = hit ? String(names[hit]) : base(root) || 'unknown';
  const key = hit ? 'name:' + name.toLowerCase() : nk(root) || 'unknown'; // same name = same project
  p = { id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10), name, key, root };
  projCache.set(cwd, p);
  return p;
}

// ---------- session index (shared foundation 1): log/index.json ----------
function stateOf(s, now) {
  const failed = s.lastStop === 'StopFailure' || s.lastToolFailed;
  const active = !s.ended && (s.turnActive || now - s.lastTs < cfg.quietSeconds * 4000);
  return { failed, state: active ? 'active' : failed ? 'failed' : s.ended ? 'ended' : 'finished' };
}
function rowOf(s, now, sum) {
  const st = stateOf(s, now || Date.now()), subs = Object.keys(s.subs).map((k) => s.subs[k]), q = sum || sidSum.get(s.id) || { cost: 0, tokens: 0 };
  const files = new Set();
  [s.main].concat(subs).forEach((a) => a.files.forEach((f) => { if (files.size < 200) files.add(tail2(f.path).toLowerCase()); }));
  const old = index.get(s.id), pr = projectOf(s.cwd);
  return { id: s.id, src: s.src, name: s.name, cwd: s.cwd, project: { id: pr.id, name: pr.name, key: pr.key }, first: s.firstTs, last: s.lastTs, turns: s.turn, agents: subs.length,
    state: st.state, failed: st.failed, alerts: s.alertCount, cost: q.cost, tokens: q.tokens, tools: s.main.tools + subs.reduce((n, x) => n + x.tools, 0),
    fails: s.main.fails + subs.reduce((n, x) => n + x.fails, 0), days: Array.from(s.days).sort(), pinned: !!(old && old.pinned), files: Array.from(files) };
}
function mergeRow(old, row) { // a partly pruned log must not shrink what the index already knew
  if (!old) return row;
  row.first = Math.min(row.first, old.first || row.first);
  row.days = Array.from(new Set(old.days.concat(row.days))).sort();
  return row;
}
function loadIndex() {
  const j = readJson(INDEX_FILE, null);
  if (!j || j.v !== 1 || !j.sessions || typeof j.sessions !== 'object') return false;
  Object.keys(j.sessions).forEach((k) => { const r = j.sessions[k]; if (r && r.id === k && Array.isArray(r.days)) index.set(k, r); });
  return true;
}
let idxSaved = 0;
function saveIndex() {
  try { atomicWrite(INDEX_FILE, JSON.stringify({ v: 1, sessions: Object.fromEntries(index) })); idxSaved = Date.now(); } catch (e) { /* disk trouble: memory copy still works */ }
}
let idxChanged = false;
function touchIndex(s, now) { index.set(s.id, mergeRow(index.get(s.id), rowOf(s, now))); s.idxTs = s.lastTs; idxChanged = true; }
// Rows are refreshed when a session starts, stops, ends, gets a summary line, or has been quiet for quietSeconds*4.
function flushIndex(now) {
  sessions.forEach((s) => { if (s.idxTs !== s.lastTs && now - s.lastTs > cfg.quietSeconds * 4000) idxDirty.add(s.id); });
  idxDirty.forEach((id) => { const s = sessions.get(id); if (s) touchIndex(s, now); });
  idxDirty.clear();
  if (idxChanged) { idxChanged = false; saveIndex(); }
}
function pruneIndex() {
  const cutoff = day(Date.now() - (cfg.retentionDays - 1) * 86400000);
  index.forEach((r, id) => { if (!r.pinned && day(r.last) < cutoff) { index.delete(id); idxChanged = true; } });
}

// ---------- session events from the log (and a pinned copy), for replay, pinning and rebuilds ----------
const SID_RE = /^[\w.-]{1,100}$/;
const pinnedFile = (sid) => path.join(PINNED_DIR, sid + '.jsonl');
function sessionLines(sid, days) {
  const seen = new Set(), out = [];
  const take = (text) => text.split('\n').forEach((l) => {
    if (!l || l.indexOf(sid) < 0 || seen.has(l)) return;
    try {
      const o = JSON.parse(l);
      if ((o.session_id === sid && !o.internal) || (o.sid === sid && (o.internal === 'agentsummary' || o.internal === 'permission'))) { seen.add(l); out.push({ raw: l, o }); }
    } catch (e) { /* skip bad line */ }
  });
  try { take(fs.readFileSync(pinnedFile(sid), 'utf8')); } catch (e) { /* not pinned */ }
  (days || []).forEach((d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { try { take(fs.readFileSync(path.join(LOG_DIR, d + '.jsonl'), 'utf8')); } catch (e) { /* day pruned */ } } });
  return out;
}

// ---------- replay engine (feature 3) ----------
const replays = new Map(); // sid -> { sig, events, sums, perms, snaps, markers, used }
function buildReplay(sid, row, live) {
  const lines = sessionLines(sid, row.days);
  const events = lines.filter((x) => !x.o.internal).map((x) => x.o).sort((a, b) => a.ts - b.ts);
  const sums = lines.filter((x) => x.o.internal === 'agentsummary').map((x) => x.o).sort((a, b) => a.ts - b.ts);
  const perms = lines.filter((x) => x.o.internal === 'permission').map((x) => x.o).sort((a, b) => a.ts - b.ts);
  if (!events.length) return null;
  const snaps = [], markers = [];
  const rc = throwaway(() => {
    let n = 0, turns = 0, alerts = 0, s;
    events.forEach((e) => {
      apply(e); n++;
      s = sessions.get(sid);
      const E = e.hook_event_name;
      if (E === 'UserPromptSubmit') markers.push({ ts: e.ts, kind: 'turn', label: 'Turn ' + (++turns) });
      else if (E === 'PostToolUseFailure' || E === 'StopFailure') markers.push({ ts: e.ts, kind: 'fail', label: E === 'StopFailure' ? 'Turn failed' : 'Failed: ' + summary(e.tool_name, e.tool_input) });
      if (s && s.alertLog.length > alerts) { s.alertLog.slice(alerts).forEach((a) => markers.push({ ts: a.ts, kind: 'alert', label: a.label })); alerts = s.alertLog.length; }
      if (n % 200 === 0 && s) snaps.push({ n, s: structuredClone(s) });
    });
    return { final: s };
  });
  perms.forEach((p) => markers.push({ ts: p.ts - (p.ms || 0), kind: 'prompt', label: 'Permission: ' + p.tool }));
  markers.sort((a, b) => a.ts - b.ts);
  void rc;
  return { sig: (live ? live.rev : 0) + '|' + row.last, events, sums, perms, snaps, markers: markers.slice(0, 600), used: Date.now() };
}
function getReplay(sid) {
  const live = sessions.get(sid), row = index.get(sid);
  if (!row) return null;
  let rc = replays.get(sid);
  const sig = (live ? live.rev : 0) + '|' + (live ? live.lastTs : row.last);
  if (!rc || rc.sig !== sig) {
    rc = buildReplay(sid, row, live);
    if (!rc) return null;
    rc.sig = sig; replays.set(sid, rc);
  }
  rc.used = Date.now();
  return rc;
}
// Cost and tokens in a replay come from the per-turn summary lines, as the live view's did.
function replayUsage(s, rc, at) {
  const u = { main: zero(), subs: {} };
  rc.sums.forEach((r) => {
    if (r.ts > at) return;
    const t = r.agent === 'main' ? u.main : (u.subs[r.agent] || (u.subs[r.agent] = zero()));
    NUM.slice(0, 5).forEach((k) => { t[k] += r[k] || 0; });
    if (r.model) t.model = r.model;
  });
  let tot = u.main;
  Object.keys(u.subs).forEach((k) => { tot = addU(tot, u.subs[k]); });
  u.total = tot;
  s.usage = u;
}
function replayAt(sid, at) {
  const rc = getReplay(sid);
  if (!rc) return null;
  let base = null;
  for (const sn of rc.snaps) { if (rc.events[sn.n - 1].ts <= at) base = sn; else break; }
  return throwaway(() => {
    let k = 0;
    if (base) { sessions.set(sid, structuredClone(base.s)); k = base.n; }
    for (; k < rc.events.length && rc.events[k].ts <= at; k++) apply(rc.events[k]);
    const s = sessions.get(sid);
    if (!s) return null;
    replayUsage(s, rc, at);
    const perms = rc.perms.map((p) => ({ id: p.id, sid, agent: 'main', who: 'main', src: s.src, tool: p.tool, target: p.target, cwd: s.cwd, diff: null, ts: p.ts - (p.ms || 0), expiresAt: p.ts - (p.ms || 0) + holdSeconds() * 1000,
      state: p.by === 'terminal' ? 'answered' : p.decision === 'allow' ? 'allowed' : p.decision === 'deny' ? 'denied' : 'terminal', since: p.ts }))
      .filter((p) => p.ts <= at && at <= p.since + 6000);
    const sess = view(s, at, true), x = sessionExtra.get(sid);
    void x;
    return { at, session: sess, detail: detail(s, at), perms };
  });
}
function replayMeta(sid) {
  const rc = getReplay(sid), row = index.get(sid), live = sessions.get(sid);
  if (!rc) return null;
  const st = live ? stateOf(live, Date.now()) : { state: row.state };
  return { id: sid, name: row.name, src: row.src, project: pub(row.project), first: row.first, last: row.last, blackBox: st.state === 'failed' ? Math.max(row.first, row.last - 120000) : row.first, markers: rc.markers, pinned: !!row.pinned };
}

// ---------- history (feature 3) ----------
function historyRows() {
  const now = Date.now(), rows = new Map(index);
  sessions.forEach((s) => rows.set(s.id, mergeRow(index.get(s.id), rowOf(s, now))));
  return Array.from(rows.values());
}
function history(q) {
  const all = historyRows(), needle = String(q.get('q') || '').toLowerCase().trim();
  const src = q.get('src'), dayQ = q.get('day'), flag = q.get('flag'), proj = q.get('project');
  const limit = Math.max(1, Math.min(1000, Number(q.get('limit')) || 200));
  const rows = all.filter((r) => (!proj || r.project.id === proj) && (!src || r.src === src) && (!dayQ || r.days.indexOf(dayQ) >= 0)
    && (flag !== 'failures' || r.fails > 0 || r.failed) && (flag !== 'alerts' || r.alerts > 0)
    && (!needle || r.name.toLowerCase().indexOf(needle) >= 0 || String(r.cwd).toLowerCase().indexOf(needle) >= 0 || r.project.name.toLowerCase().indexOf(needle) >= 0 || (r.files || []).some((f) => f.indexOf(needle) >= 0)))
    .sort((a, b) => b.last - a.last);
  const pj = new Map(), dd = new Set();
  all.forEach((r) => { pj.set(r.project.id, r.project.name); r.days.forEach((d) => dd.add(d)); });
  return { sessions: rows.slice(0, limit).map((r) => { const o = Object.assign({}, r); delete o.files; return o; }),
    projects: Array.from(pj.entries()).map((e) => ({ id: e[0], name: e[1] })), days: Array.from(dd).sort().reverse() };
}
function pinSession(sid, on) {
  const row = index.get(sid) || (sessions.get(sid) && rowOf(sessions.get(sid)));
  if (!row) return 404;
  if (on) {
    const lines = sessionLines(sid, row.days).filter((x) => x.o.internal !== 'alert');
    fs.mkdirSync(PINNED_DIR, { recursive: true });
    atomicWrite(pinnedFile(sid), lines.map((x) => x.raw).join('\n') + '\n');
  } else { try { fs.unlinkSync(pinnedFile(sid)); } catch (e) { /* was not pinned */ } }
  row.pinned = on; index.set(sid, row); saveIndex();
  replays.delete(sid);
  return 200;
}
// Pinned files keep a session in history after its day logs are pruned. Rows are rebuilt from them if the index lost them.
function loadPinned() {
  let files = [];
  try { files = fs.readdirSync(PINNED_DIR).filter((f) => /\.jsonl$/.test(f)); } catch (e) { /* none */ }
  files.forEach((f) => {
    const sid = f.slice(0, -6);
    if (!SID_RE.test(sid)) return;
    const have = index.get(sid);
    if (have) { have.pinned = true; return; }
    const lines = sessionLines(sid, []);
    const events = lines.filter((x) => !x.o.internal).map((x) => x.o).sort((a, b) => a.ts - b.ts);
    if (!events.length) return;
    const sum = { cost: 0, tokens: 0 };
    lines.forEach((x) => { if (x.o.internal === 'agentsummary') { sum.cost += x.o.cost || 0; sum.tokens += x.o.in + x.o.out + x.o.cr + x.o.cw; } });
    const row = throwaway(() => { events.forEach((e) => apply(e)); const s = sessions.get(sid); return s && rowOf(s, Date.now(), sum); });
    if (row) { row.pinned = true; row.state = row.state === 'active' ? 'finished' : row.state; index.set(sid, row); idxChanged = true; }
  });
  index.forEach((r) => { if (r.pinned && !fs.existsSync(pinnedFile(r.id))) { r.pinned = false; idxChanged = true; } });
}

// ---------- daily summaries (shared foundation 3) and the projects screen (feature 6) ----------
function unionMs(iv) {
  iv.sort((a, b) => a[0] - b[0]);
  let tot = 0, cs = 0, ce = 0;
  iv.forEach((x) => { if (x[0] > ce) { tot += ce - cs; cs = x[0]; ce = x[1]; } else if (x[1] > ce) ce = x[1]; });
  return tot + (ce - cs);
}
// One day of totals per project and per session, from a sessions map (live, or rebuilt from the log).
// Durations are clipped to the day. A state still open when events stopped counts for at most MAXSEG.
function summarizeDay(d, smap, now) {
  const rg = dayRange(d), t0 = rg[0], t1 = rg[1];
  const P = {}, S = {};
  const clip = (a, b) => Math.max(0, Math.min(b, t1) - Math.max(a, t0));
  const pget = (p) => P[p.id] || (P[p.id] = { name: p.name, key: p.key, root: p.root, activeMs: 0, agentMs: 0, yourMs: 0, sessions: 0, turns: 0, cost: 0, tokens: 0, tools: 0, fails: 0, subCost: 0, commits: 0, bySrc: {}, byType: {}, files: {}, sessionIds: [], iv: [] });
  smap.forEach((s) => {
    const p = projectOf(s.cwd), pr = pget(p), open = Math.min(now, s.lastTs + MAXSEG), iv = [];
    let work = 0, ask = 0;
    s.segs.forEach((g) => {
      const e = g.end || open, ms = clip(g.start, e);
      if (!ms) return;
      if (g.state === 'work') work += ms;
      if (g.state === 'work' || g.state === 'wait') iv.push([Math.max(g.start, t0), Math.min(e, t1)]);
      else if (g.state === 'ask') ask += ms;
    });
    let agent = work;
    Object.keys(s.subs).forEach((k) => {
      const x = s.subs[k], e = x.endTs || Math.min(now, Math.max(x.lastTs, x.startTs) + MAXSEG), ms = clip(x.startTs, e);
      if (ms) { agent += ms; iv.push([Math.max(x.startTs, t0), Math.min(e, t1)]); }
    });
    if (!iv.length && !ask && !s.days.has(d)) return;
    const act = unionMs(iv.slice());
    S[s.id] = { project: p.id, src: s.src, name: s.name, turns: s.turnStarts.filter((x) => x.ts >= t0 && x.ts < t1).length, cost: 0, tokens: 0, tools: 0, fails: 0, activeMs: act, agentMs: agent, yourMs: ask };
    pr.iv = pr.iv.concat(iv); pr.agentMs += agent; pr.yourMs += ask; pr.sessionIds.push(s.id);
    const fd = s.fileDay[d] || {};
    Object.keys(fd).forEach((f) => { pr.files[f] = (pr.files[f] || 0) + fd[f]; });
  });
  (agentDays[d] || []).forEach((r) => {
    const ss = S[r.sid];
    if (!ss) return;
    const pr = P[ss.project], tok = r.in + r.out + r.cr + r.cw;
    ss.cost += r.cost; ss.tokens += tok; ss.tools += r.tools; ss.fails += r.fails;
    pr.cost += r.cost; pr.tokens += tok; pr.tools += r.tools; pr.fails += r.fails;
    if (r.agent !== 'main') pr.subCost += r.cost;
    const t = pr.byType[r.type] || (pr.byType[r.type] = { runs: 0, cost: 0, tokens: 0, ms: 0 });
    t.runs++; t.cost += r.cost; t.tokens += tok; t.ms += Math.max(0, (r.end || 0) - (r.start || 0));
  });
  Object.keys(S).forEach((sid) => {
    const ss = S[sid], pr = P[ss.project], b = pr.bySrc[ss.src] || (pr.bySrc[ss.src] = { cost: 0, tokens: 0, sessions: 0 });
    b.cost += ss.cost; b.tokens += ss.tokens; b.sessions++; pr.turns += ss.turns;
  });
  Object.keys(P).forEach((id) => {
    const pr = P[id];
    pr.activeMs = unionMs(pr.iv); delete pr.iv; pr.sessions = pr.sessionIds.length;
    const ks = Object.keys(pr.files);
    if (ks.length > 100) { const keep = {}; ks.sort((a, b) => pr.files[b] - pr.files[a]).slice(0, 100).forEach((k) => { keep[k] = pr.files[k]; }); pr.files = keep; }
  });
  return { v: 1, day: d, projects: P, sessions: S };
}
// Commits in a day from the project's local git log (read-only). Today's are cached for a minute.
const commitCache = new Map();
async function commitsIn(root, t0, t1, cacheMs) {
  if (NO_GIT || !root) return 0;
  const k = root + '|' + t0, c = commitCache.get(k);
  if (cacheMs && c && Date.now() - c.ts < cacheMs) return c.n;
  const r = await git(root, ['log', '--branches', '--since=' + new Date(t0).toISOString(), '--until=' + new Date(t1).toISOString(), '--format=%H']);
  const n = r.err ? 0 : r.stdout.split(/\r?\n/).filter(Boolean).length;
  commitCache.set(k, { ts: Date.now(), n });
  return n;
}
async function fillCommits(sum, cacheMs) {
  const rg = dayRange(sum.day), now = Date.now();
  await Promise.all(Object.keys(sum.projects).map(async (id) => { const p = sum.projects[id]; p.commits = await commitsIn(p.root, rg[0], Math.min(rg[1], now), cacheMs); }));
  return sum;
}
const sumCache = new Map();
const loadSummary = (d) => {
  if (sumCache.has(d)) return sumCache.get(d);
  const j = readJson(path.join(SUMMARY_DIR, d + '.json'), null);
  if (j && j.v === 1 && j.projects) { sumCache.set(d, j); return j; }
  return null;
};
const summaryFileDays = () => { try { return fs.readdirSync(SUMMARY_DIR).map((f) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)).filter(Boolean).map((m) => m[1]).sort(); } catch (e) { return []; } };
// Every logged event, in order, into a throwaway sessions map.
function rebuildAll() {
  return throwaway(() => {
    logDays().forEach((d) => dayLines(d).forEach((l) => { if (!l) return; try { const o = JSON.parse(l); if (!o.internal) apply(o); } catch (e) { /* skip */ } }));
    return sessions;
  });
}
async function writeSummaries(days) {
  if (!days.length) return;
  const smap = rebuildAll(), now = Date.now();
  fs.mkdirSync(SUMMARY_DIR, { recursive: true });
  for (const d of days) {
    const sum = await fillCommits(summarizeDay(d, smap, now), 0);
    try { atomicWrite(path.join(SUMMARY_DIR, d + '.json'), JSON.stringify(sum)); sumCache.set(d, sum); } catch (e) { /* retried at next start */ }
  }
}
function pruneSummaries() {
  const cutoff = day(Date.now() - cfg.summaryDays * 86400000);
  summaryFileDays().forEach((d) => { if (d < cutoff) { try { fs.unlinkSync(path.join(SUMMARY_DIR, d + '.json')); sumCache.delete(d); } catch (e) { /* ignore */ } } });
}
let curDay = day(Date.now());
// On start and at midnight: every logged day before today that lacks a summary gets one.
function catchUpSummaries() {
  const today = day(Date.now()), have = new Set(summaryFileDays());
  const missing = logDays().filter((d) => d < today && !have.has(d));
  return writeSummaries(missing).then(pruneSummaries).catch(() => {});
}
async function todaySummary(now) { return fillCommits(summarizeDay(day(now), sessions, now), 60000); }

const PROJ_COLS = ['activeMs', 'agentMs', 'yourMs', 'turns', 'cost', 'tokens', 'tools', 'fails', 'subCost', 'commits'];
async function projectData(range) {
  const now = Date.now(), today = day(now);
  let days;
  if (range === '7' || range === '30') days = Array.from({ length: Number(range) }, (x, i) => dayMinus(today, Number(range) - 1 - i));
  else if (range === 'all') days = Array.from(new Set(summaryFileDays().concat([today]))).sort();
  else { range = 'today'; days = [today]; }
  const per = [];
  for (const d of days) { const sum = d === today ? await todaySummary(now) : loadSummary(d); if (sum) per.push(sum); }
  return { range, days, per };
}
// Names live in config.json, so a stored summary is re-keyed from its folder at read time (a renamed or merged project shows up in old days too).
const reKey = (id, p) => (p.root ? projectOf(p.root) : { id, name: p.name });
function projectRows(pd) {
  const M = new Map();
  pd.per.forEach((sum) => Object.keys(sum.projects).forEach((oid) => {
    const p = sum.projects[oid], rk = reKey(oid, p), id = rk.id;
    let r = M.get(id);
    if (!r) { r = { id, name: p.name, key: p.key, sessionIds: new Set(), bySrc: {}, byDay: {}, byType: {}, files: {} }; PROJ_COLS.forEach((k) => { r[k] = 0; }); M.set(id, r); }
    r.name = rk.name; r.key = rk.key || r.key;
    PROJ_COLS.forEach((k) => { r[k] += p[k] || 0; });
    p.sessionIds.forEach((x) => r.sessionIds.add(x));
    Object.keys(p.bySrc).forEach((k) => { const b = r.bySrc[k] || (r.bySrc[k] = { cost: 0, tokens: 0, sessions: 0 }); b.cost += p.bySrc[k].cost; b.tokens += p.bySrc[k].tokens; b.sessions += p.bySrc[k].sessions; });
    Object.keys(p.byType).forEach((k) => { const b = r.byType[k] || (r.byType[k] = { runs: 0, cost: 0, tokens: 0, ms: 0 }); ['runs', 'cost', 'tokens', 'ms'].forEach((f) => { b[f] += p.byType[k][f]; }); });
    Object.keys(p.files).forEach((k) => { r.files[k] = (r.files[k] || 0) + p.files[k]; });
    const bd = r.byDay[sum.day] || (r.byDay[sum.day] = { day: sum.day, cost: 0, activeMs: 0, agentMs: 0 });
    bd.cost += p.cost; bd.activeMs += p.activeMs; bd.agentMs += p.agentMs; // shortcut: folders merged into one project add their active time (overlap is not subtracted)
  }));
  return M;
}
const rowOut = (r, days) => ({ id: r.id, name: r.name, key: r.key, activeMs: r.activeMs, agentMs: r.agentMs, yourMs: r.yourMs, sessions: r.sessionIds.size, turns: r.turns, cost: r.cost, tokens: r.tokens, tools: r.tools,
  failRate: r.tools ? r.fails / r.tools : 0, subShare: r.cost ? r.subCost / r.cost : 0, commits: r.commits,
  spark: days.slice(-30).map((d) => ({ day: d, cost: (r.byDay[d] || {}).cost || 0, activeMs: (r.byDay[d] || {}).activeMs || 0 })), bySrc: r.bySrc });
async function projectsList(range) {
  const pd = await projectData(range), M = projectRows(pd);
  const rows = Array.from(M.values()).sort((a, b) => b.cost - a.cost || b.activeMs - a.activeMs).map((r) => rowOut(r, pd.days));
  const total = { activeMs: 0, agentMs: 0, yourMs: 0, sessions: 0, turns: 0, cost: 0, tokens: 0, tools: 0, commits: 0, fails: 0, subCost: 0 };
  M.forEach((r) => { PROJ_COLS.forEach((k) => { total[k] += r[k]; }); total.sessions += r.sessionIds.size; });
  total.failRate = total.tools ? total.fails / total.tools : 0; total.subShare = total.cost ? total.subCost / total.cost : 0;
  return { range: pd.range, from: pd.days[0], to: pd.days[pd.days.length - 1], rows, total };
}
async function projectPage(id, range) {
  const pd = await projectData(range), r = projectRows(pd).get(id);
  if (!r) return null;
  const ses = new Map();
  pd.per.forEach((sum) => Object.keys(sum.sessions).forEach((sid) => {
    const x = sum.sessions[sid];
    const op = sum.projects[x.project];
    if (!op || reKey(x.project, op).id !== id) return;
    const o = ses.get(sid) || { id: sid, name: x.name, src: x.src, first: 0, last: 0, cost: 0, turns: 0, state: '', replayable: false };
    o.cost += x.cost; o.turns += x.turns; ses.set(sid, o);
  }));
  const now = Date.now();
  ses.forEach((o, sid) => { const ix = index.get(sid), s = sessions.get(sid); const row = s ? mergeRow(ix, rowOf(s, now)) : ix; if (row) { o.first = row.first; o.last = row.last; o.state = row.state; o.replayable = !!cfg.history && !!ix; } });
  return { id, name: r.name, key: r.key, range: pd.range, days: pd.days.map((d) => r.byDay[d] || { day: d, cost: 0, activeMs: 0, agentMs: 0 }),
    byType: Object.keys(r.byType).map((k) => Object.assign({ type: k }, r.byType[k])).sort((a, b) => b.cost - a.cost), bySrc: r.bySrc,
    files: Object.keys(r.files).sort((a, b) => r.files[b] - r.files[a]).slice(0, 15).map((k) => ({ name: k, count: r.files[k] })),
    sessions: Array.from(ses.values()).sort((a, b) => b.last - a.last).slice(0, 200) };
}
const csvCell = (v) => { let t = String(v); if (/^[=+\-@]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
async function projectsCsv(range) {
  const d = await projectsList(range), min = (ms) => (ms / 60000).toFixed(1);
  const lines = [['Project', 'Active min', 'Agent min', 'Your min', 'Sessions', 'Turns', 'Cost', 'Tokens', 'Tool calls', 'Fail rate', 'Subagent share', 'Commits'].join(',')];
  d.rows.forEach((r) => lines.push([r.name, min(r.activeMs), min(r.agentMs), min(r.yourMs), r.sessions, r.turns, r.cost.toFixed(4), r.tokens, r.tools, r.failRate.toFixed(4), r.subShare.toFixed(4), r.commits].map(csvCell).join(',')));
  return lines.join('\r\n') + '\r\n';
}

// ---------- Codex mapping (feature 5): the ONE table. Codex names on the left, what apply() understands on the right. ----------
// Real Codex 0.174 hooks name the shell tool "Bash" and the patch tool "apply_patch" (see docs/build-notes.md); the extra shell names
// cover older builds and the rollout files, where the shell tool is called "exec".
const argv = (v) => (Array.isArray(v) ? v.map(String).join(' ') : v == null ? '' : String(v));
const cmdOf = (ti) => argv(ti.command != null ? ti.command : ti.cmd != null ? ti.cmd : ti.input);
const shellTool = { as: 'Bash', input: (ti) => ({ command: cmdOf(ti) }) };
// A patch can touch several files; one synthetic Edit per file, so file sets, collisions and git refreshes work.
const patchTool = { as: 'Edit', input: (ti) => {
  const files = [];
  cmdOf(ti).replace(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm, (m, p) => { files.push({ file_path: p.trim() }); return m; });
  return files.length ? files : [{}];
} };
const CODEX_MAP = {
  events: { Interrupt: 'Stop', PreModelRequest: null, PostModelRequest: null, PreCompact: null, PostCompact: null }, // null = not logged
  tools: { bash: shellTool, shell: shellTool, shell_command: shellTool, local_shell: shellTool, exec: shellTool, exec_command: shellTool, 'container.exec': shellTool,
    apply_patch: patchTool, edit: patchTool, write: patchTool }
};
// Returns Claude-shaped raw events (usually one). The log then needs no mapping at replay time.
function mapCodex(raw) {
  const E = raw.hook_event_name;
  if (Object.prototype.hasOwnProperty.call(CODEX_MAP.events, E)) { if (CODEX_MAP.events[E] === null) return []; raw = Object.assign({}, raw, { hook_event_name: CODEX_MAP.events[E] }); }
  const t = raw.tool_name && CODEX_MAP.tools[String(raw.tool_name).toLowerCase()];
  if (!t) return [raw];
  const ti = raw.tool_input && typeof raw.tool_input === 'object' ? raw.tool_input : { input: raw.tool_input };
  let outs = [].concat(t.input(ti));
  if (E === 'PermissionRequest') outs = outs.slice(0, 1);
  return outs.map((o, n) => Object.assign({}, raw, { tool_name: t.as, tool_input: o, tool_use_id: raw.tool_use_id && n ? raw.tool_use_id + '#' + n : raw.tool_use_id }));
}

// ---------- permission approval (feature 1). Everything here is memory only; only a short summary line reaches the log. ----------
const ALLOW_OUT = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
const denyOut = (msg) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: msg } } });
const permView = (p) => ({ id: p.id, sid: p.sid, agent: p.agent, who: p.who, src: p.src, tool: p.tool, target: p.target, cwd: p.cwd, diff: p.diff, ts: p.ts, expiresAt: p.expiresAt, state: p.state, since: p.since });
function permDiff(tool, ti) {
  const c = (x) => cap(String(x == null ? '' : x), 2000), file = String(ti.file_path || ti.notebook_path || '');
  if (tool === 'Edit') return ti.old_string == null && ti.new_string == null ? null : { kind: 'edit', file, old: c(ti.old_string), new: c(ti.new_string) };
  if (tool === 'Write') return { kind: 'write', file, old: '', new: c(ti.content) };
  if (tool === 'MultiEdit') { const e = Array.isArray(ti.edits) ? ti.edits.filter((x) => x && typeof x === 'object') : []; return { kind: 'multiedit', file, old: c(e.map((x) => x.old_string || '').join('\n...\n')), new: c(e.map((x) => x.new_string || '').join('\n...\n')) }; }
  return null;
}
// Resolve once. The held hook request gets the decision JSON, or {} for everything that is not a plain allow or deny.
function settle(p, state, by, decision, note) {
  if (p.state !== 'pending') return false;
  clearTimeout(p.timer);
  p.state = state; p.since = Date.now();
  const out = decision === 'allow' ? ALLOW_OUT : decision === 'deny' ? denyOut(note || 'Denied from the Agent Ops dashboard') : {};
  if (p.res && !p.res.destroyed && !p.res.writableEnded) { try { sendJson(p.res, 200, out); } catch (e) { /* connection gone */ } }
  p.res = null;
  appendLog(p.since, { internal: 'permission', ts: p.since, id: p.id, sid: p.sid, tool: p.tool, target: p.short, by, decision, ms: p.since - p.ts }); // no note, diff or full command
  setTimeout(() => { permissions = permissions.filter((x) => x !== p); broadcast(); }, 6000).unref();
  broadcast();
  return true;
}
// The agent moved on, so the question was answered somewhere else (usually the terminal).
function releasePerms(ev) {
  const E = ev.hook_event_name;
  if (!permissions.length || !/^(PostToolUse|PostToolUseFailure|Stop|StopFailure|UserPromptSubmit|SessionEnd)$/.test(E)) return;
  permissions.forEach((p) => { if (p.state === 'pending' && p.sid === ev.session_id && (!/^PostToolUse/.test(E) || p.agent === (ev.agent_id || 'main'))) settle(p, 'answered', 'terminal', 'none'); });
}
function handoffAll() { permissions.forEach((p) => settle(p, 'terminal', 'timeout', 'none')); }
// A throw in here would be an unhandled rejection, which stops the whole server, so every failure answers {} instead.
async function permissionHook(req, res) {
  if (req.headers.origin) { res.writeHead(403); return res.end(); }
  const buf = await readRaw(req, 8e6), none = () => { if (!res.headersSent) sendJson(res, 200, {}); };
  try { holdPermission(req, res, buf, none); } catch (e) { none(); }
}
function holdPermission(req, res, buf, none) {
  let raw;
  try { raw = JSON.parse(buf.toString('utf8')); } catch (e) { return none(); }
  if (!buf || !raw || typeof raw !== 'object' || Array.isArray(raw) || !okKey(raw.session_id) || !cfg.permissionApproval) return none();
  raw.ts = ALLOW_TS && Number.isFinite(raw.ts) ? raw.ts : Date.now();
  const codex = raw.src === 'codex';
  if (codex && !cfg.codex) return none();
  const me = codex ? mapCodex(raw)[0] || raw : raw;
  if (codex) ingest(raw); // Codex posts only here, so the normal event ingest happens now
  if (typeof me.tool_name !== 'string' || !me.tool_name) return none(); // nothing to ask about
  if (!clients.size) return none(); // nobody is looking: the terminal prompt must not wait for us
  const ti = me.tool_input && typeof me.tool_input === 'object' && !Array.isArray(me.tool_input) ? me.tool_input : {}, tool = me.tool_name, aid = okKey(me.agent_id) ? me.agent_id : 'main';
  const s = sessions.get(me.session_id), sub = s && s.subs[aid];
  const now = Date.now();
  const p = { id: crypto.randomBytes(5).toString('hex'), sid: me.session_id, agent: aid, who: aid === 'main' ? 'main' : (sub && sub.type) || (typeof me.agent_type === 'string' && me.agent_type) || 'subagent', src: codex ? 'codex' : 'claude',
    tool, target: cap(ti.command != null ? String(ti.command) : String(ti.file_path || ti.notebook_path || targetOf(tool, ti)), 4000), short: targetOf(tool, ti), cwd: String(me.cwd || (s && s.cwd) || ''),
    diff: permDiff(tool, ti), ts: now, expiresAt: now + holdSeconds() * 1000, state: 'pending', since: now, res, timer: null };
  p.timer = setTimeout(() => settle(p, 'terminal', 'timeout', 'none'), holdSeconds() * 1000);
  res.on('close', () => { if (p.state === 'pending') settle(p, 'answered', 'terminal', 'none'); }); // the hook was cancelled or the terminal won
  permissions.push(p);
  if (permissions.length > 50) permissions.shift();
  broadcast();
}
function decidePermission(id, body) {
  const p = permissions.find((x) => x.id === id);
  if (!p) return { code: 404, body: { ok: false } };
  if (p.state !== 'pending') return { code: 409, body: { ok: false, state: p.state } };
  const d = body && body.decision, note = typeof body.note === 'string' ? body.note.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 300) : '';
  if (d === 'allow') settle(p, 'allowed', 'dashboard', 'allow');
  else if (d === 'deny') settle(p, 'denied', 'dashboard', 'deny', note);
  else if (d === 'terminal') settle(p, 'terminal', 'dashboard', 'none');
  else return { code: 400, body: { ok: false } };
  return { code: 200, body: { ok: true } };
}

// ---------- limits history, for the digest: one reading every five minutes, percentages only ----------
let lastHist = 0;
function recordLimitHist(now) {
  if (!limits || now - lastHist < LIMIT_HIST_MS) return;
  lastHist = now;
  const v = (k) => (limits[k] && now < (limits[k].resetsAt || Infinity) ? limits[k].pct : null);
  try { fs.appendFileSync(LIMIT_HIST_FILE, JSON.stringify({ ts: now, five: v('five'), seven: v('seven') }) + '\n'); } catch (e) { /* ignore */ }
}
function readLimitHist() {
  try { return fs.readFileSync(LIMIT_HIST_FILE, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean); } catch (e) { return []; }
}
function pruneLimitHist() {
  const cutoff = dayRange(day(Date.now() - (cfg.retentionDays - 1) * 86400000))[0], h = readLimitHist();
  if (h.some((x) => x.ts < cutoff)) { try { atomicWrite(LIMIT_HIST_FILE, h.filter((x) => x.ts >= cutoff).map((x) => JSON.stringify(x)).join('\n') + '\n'); } catch (e) { /* ignore */ } }
}

// ---------- "while you were away" (feature 2): built only from the log, the index and live state ----------
const checkKinds = (cmd) => { const c = String(cmd || '').replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""'); return CHECKS.filter((x) => x[1].test(c)).map((x) => x[0]); };
const RULE_KIND = { looping: 'looping', repeating: 'repeating', churn: 'churn', quiet: 'quiet', stuck: 'stuck', longwait: 'stuck', unanswered: 'stuck' };
async function digest(since, until) {
  const now = Date.now(), days = logDays();
  until = until > 0 ? Math.min(until, now) : now;
  since = Math.max(Number(since) || 0, days.length ? dayRange(days[0])[0] : now);
  if (since > until) since = until;
  const per = new Map(), problems = [];
  let cost = 0, tokens = 0;
  const get = (sid) => { let p = per.get(sid); if (!p) { p = { sid, cwd: '', src: 'claude', stops: 0, ms: 0, turnStart: 0, ended: false, cost: 0, tokens: 0, checks: {} }; per.set(sid, p); } return p; };
  const nameOf = (sid, cwd) => { const r = index.get(sid), s = sessions.get(sid); return (s && (dispNames.get(sid) || s.name)) || (r && r.name) || base(cwd) || String(sid).slice(0, 8); };
  const projOf = (sid, cwd) => { const r = index.get(sid), s = sessions.get(sid); return s || !r ? pub(projectOf((s && s.cwd) || cwd)) : pub(r.project); };
  for (let d = day(since); d <= day(until); d = day(dayRange(d)[1] + 3600000)) {
    dayLines(d).forEach((l) => {
      if (!l) return;
      let o; try { o = JSON.parse(l); } catch (e) { return; }
      if (!(o.ts >= since && o.ts <= until)) { if (!o.internal && o.session_id && o.ts < since) { const p = get(o.session_id); if (o.hook_event_name === 'UserPromptSubmit') p.turnStart = o.ts; } return; }
      if (o.internal === 'agentsummary') { const t = o.in + o.out + o.cr + o.cw; cost += o.cost; tokens += t; const p = get(o.sid); p.cost += o.cost; p.tokens += t; return; }
      if (o.internal === 'alert') { problems.push({ kind: RULE_KIND[o.rule] || 'stuck', sid: o.sid, name: '', text: o.label, ts: o.ts }); get(o.sid); return; }
      if (o.internal || !o.session_id) return;
      const p = get(o.session_id), E = o.hook_event_name;
      if (o.cwd) p.cwd = o.cwd;
      if (o.src === 'codex') p.src = 'codex';
      if (E === 'UserPromptSubmit') p.turnStart = o.ts;
      else if (E === 'Stop' || E === 'StopFailure') { p.stops++; if (p.turnStart) p.ms += o.ts - p.turnStart; p.turnStart = 0; if (E === 'StopFailure') problems.push({ kind: 'failed', sid: p.sid, name: '', text: 'A turn ended with an error', ts: o.ts }); }
      else if (E === 'SessionEnd') p.ended = true;
      else if ((E === 'PostToolUse' || E === 'PostToolUseFailure') && o.tool_name === 'Bash' && o.tool_input) {
        const ok = !(E === 'PostToolUseFailure' || (o.resp && (o.resp.err === true || (typeof o.resp.code === 'number' && o.resp.code !== 0))));
        checkKinds(o.tool_input.command).forEach((k) => { p.checks[k] = ok ? 'pass' : 'fail'; });
      }
    });
  }
  const finished = Array.from(per.values()).filter((p) => p.stops > 0 || p.ended).sort((a, b) => a.sid < b.sid ? -1 : 1).map((p) => ({ sid: p.sid, name: nameOf(p.sid, p.cwd), project: projOf(p.sid, p.cwd), src: p.src, turns: p.stops, ms: p.ms,
    cost: p.cost, tokens: p.tokens, ended: p.ended, replayable: !!cfg.history && index.has(p.sid), checks: { test: p.checks.test || null, build: p.checks.build || null, lint: p.checks.lint || null } }));
  problems.forEach((x) => { const p = per.get(x.sid); x.name = nameOf(x.sid, p && p.cwd); });
  collisions(now).forEach((c) => { if (c.ts >= since && c.ts <= until) problems.push({ kind: 'collision', sid: c.sids[0], name: c.actors.join(' + '), text: 'Two agents edited ' + c.file, ts: c.ts }); });
  const hist = readLimitHist().filter((x) => x.ts >= since && x.ts <= until);
  [['five', '5-hour'], ['seven', 'Weekly']].forEach((k) => [80, 95].forEach((lvl) => { const h = hist.find((x) => x[k[0]] != null && x[k[0]] >= lvl); if (h) problems.push({ kind: 'limit', sid: '', name: '', text: k[1] + ' limit passed ' + lvl + '%', ts: h.ts }); }));
  problems.sort((a, b) => a.ts - b.ts);
  const needsYou = Array.from(sessions.values()).filter((s) => s.attention && !s.ended).sort((a, b) => a.attentionTs - b.attentionTs).map((s) => ({ sid: s.id, name: dispNames.get(s.id) || s.name, project: pub(projectOf(s.cwd)), src: s.src,
    since: s.attentionTs, what: s.attention, permId: (permissions.find((p) => p.state === 'pending' && p.sid === s.id) || {}).id || null }));
  // Commits in the range for every project that had sessions in it (local git log, read-only).
  const roots = new Map();
  per.forEach((p) => { const s = sessions.get(p.sid), r = index.get(p.sid), pr = s ? projectOf(s.cwd) : r ? projectOf(r.cwd) : projectOf(p.cwd); roots.set(pr.id, pr); });
  const commits = [];
  await Promise.all(Array.from(roots.values()).map(async (pr) => {
    if (NO_GIT || !pr.root) return;
    const r = await git(pr.root, ['log', '--branches', '--since=' + new Date(since).toISOString(), '--until=' + new Date(until).toISOString(), '--format=%s']);
    const subj = r.err ? [] : r.stdout.split(/\r?\n/).filter(Boolean);
    if (subj.length) commits.push({ project: pub(pr), count: subj.length, subjects: subj.slice(0, 3).map((x) => x.slice(0, 80)) });
  }));
  const prs = [];
  gitCache.forEach((c) => { const i = c.info, pv = prView(i), pr = i && roots.get(projectOf(i.root).id); if (pv && pr) prs.push({ project: pub(pr), number: pv.number, title: pv.title, state: pv.state }); });
  const lim = (k) => { const a = hist.filter((x) => x[k] != null); return a.length ? { from: a[0][k], to: a[a.length - 1][k] } : null; };
  const out = { since, until, quiet: false, needsYou, finished, problems, git: { commits, prs }, spend: { cost, tokens, five: lim('five'), seven: lim('seven') } };
  out.quiet = !needsYou.length && !finished.length && !problems.length && !commits.length && !prs.length;
  return out;
}

// ---------- snapshot for the browser ----------
function gitView(cwd) {
  const c = gitCache.get(cwd), i = c && c.info;
  if (!i) return null;
  return { repo: i.repo, branch: i.branch, detached: i.detached, upstream: i.upstream, ahead: i.ahead, behind: i.behind, hasAb: i.hasAb,
    staged: i.staged, modified: i.modified, untracked: i.untracked, conflicted: i.conflicted, dirty: i.dirty, dirtySince: i.dirtySince,
    stash: i.stash, lastCommitTs: i.lastCommitTs, subject: i.subject, pr: prView(i) };
}
function view(s, now, replay) {
  const subs = Object.keys(s.subs).map((k) => s.subs[k]).sort((a, b) => a.startTs - b.startTs);
  const so = statusOf(s);
  const u = s.usage.total || s.usage.main;
  const tok = (x) => (x ? x.in + x.out + x.cr + x.cw : 0);
  const x = sessionExtra.get(s.id) || {};
  const beat = []; if (!replay) { for (let i = 0; i < 60; i++) beat.push([0, 0]); (beats.get(s.id) || []).forEach(([t, f]) => { const b = 59 - Math.floor((now - t) / 10000); if (b >= 0 && b < 60) beat[b][f]++; }); }
  return {
    beat,
    id: s.id, name: dispNames.get(s.id) || s.name, cwd: s.cwd, turn: s.turn, turnTs: s.turnTs, status: so.status, attention: s.attention, tool: s.tool,
    waitingOn: so.waitingOn, waitSince: so.waitSince,
    firstTs: s.firstTs, lastTs: s.lastTs,
    tokens: tok(u), cost: u.cost, mainTokens: tok(s.usage.main), mainCost: s.usage.main.cost,
    ctx: x.ctx == null ? null : x.ctx, model: x.model || '', effort: x.effort || '', added: x.added == null ? null : x.added, removed: x.removed == null ? null : x.removed,
    git: replay ? null : gitView(s.cwd), checks: s.checks, rev: s.rev,
    src: s.src, project: pub(projectOf(s.cwd)), replayable: replay ? true : !!cfg.history && index.has(s.id),
    main: liveView(s.main, mainModel(s), x.effort), modelChanges: s.modelChanges.slice(),
    subs: subs.map((y) => Object.assign({ id: y.id, type: y.type, desc: y.desc, bg: y.bg, status: y.status, turn: y.turn || 0, tool: y.tool, startTs: y.startTs, endTs: y.endTs, lastTs: y.lastTs,
      callTs: y.callTs, returnTs: y.returnTs, tokens: tok(s.usage.subs[y.id]), cost: s.usage.subs[y.id] ? s.usage.subs[y.id].cost : 0 }, liveView(y, subModel(s, y), '')))
  };
}
function buildRepos() {
  const repos = new Map();
  const add = (cwd, label, status) => {
    const c = gitCache.get(cwd), i = c && c.info;
    if (!i) return;
    let r = repos.get(i.key);
    if (!r) { r = { key: i.key, name: i.repo, trees: new Map(), worktrees: [] }; repos.set(i.key, r); }
    if (i.worktrees.length) r.worktrees = i.worktrees;
    let t = r.trees.get(i.root);
    if (!t) { t = Object.assign({ root: i.root, who: [] }, gitView(cwd)); r.trees.set(i.root, t); }
    t.who.push({ name: label, status });
  };
  sessions.forEach((s) => {
    if (s.ended) return;
    const label = dispNames.get(s.id) || s.name;
    add(s.cwd, label, statusOf(s).status);
    Object.keys(s.subs).forEach((k) => { const x = s.subs[k]; if (x.cwd && x.cwd !== s.cwd && x.status === 'work') add(x.cwd, label + '/' + x.type, 'work'); });
  });
  return Array.from(repos.values()).map((r) => {
    const used = new Set(Array.from(r.trees.keys()).map(nk));
    return { name: r.name, trees: Array.from(r.trees.values()),
      idle: r.worktrees.filter((w) => !w.bare && !used.has(nk(w.path))).map((w) => ({ branch: w.branch || '(none)', folder: base(w.path) })) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
function snapshot() {
  const now = Date.now();
  const today = day(now);
  let totals = zero();
  dayUsage.forEach((v) => { if (v.day === today) totals = addU(totals, v.tot); });
  recent = recent.filter((t) => now - t < 60000);
  const act = new Array(60).fill(0);
  recent.forEach((t) => { const b = 59 - Math.floor((now - t) / 1000); if (b >= 0 && b < 60) act[b]++; });
  const nowMin = Math.floor(now / 60000), hour = [];
  minuteCalls.forEach((v, m) => { if (nowMin - m > 59) minuteCalls.delete(m); });
  for (let m = nowMin - 59; m <= nowMin; m++) { const v = minuteCalls.get(m); hour.push(v ? [v.calls, v.fails] : [0, 0]); }
  const list = Array.from(sessions.values());
  const counts = {};
  list.forEach((s) => { counts[s.name] = (counts[s.name] || 0) + 1; });
  dispNames = new Map(list.map((s) => [s.id, counts[s.name] > 1 ? s.name + ' #' + s.id.slice(-4) : s.name]));
  const history = Object.keys(stats).sort().reverse().slice(0, cfg.retentionDays)
    .map((d) => ({ day: d, sessions: stats[d].sessions.size, tools: stats[d].tools, agents: stats[d].agents, waitMs: stats[d].waitMs }));
  const T = dayStat(today);
  // who: every agent that edited the file, so the page can light up their cards.
  const topFiles = Object.keys(T.files).sort((a, b) => T.files[b] - T.files[a]).slice(0, 3).map((k) => {
    const who = [];
    list.forEach((s) => {
      if (Array.from(s.main.files.values()).some((f) => f.edit && tail2(f.path) === k)) who.push([s.id, 'main']);
      Object.keys(s.subs).forEach((a) => { if (Array.from(s.subs[a].files.values()).some((f) => f.edit && tail2(f.path) === k)) who.push([s.id, a]); });
    });
    return { name: k, count: T.files[k], who };
  });
  return {
    now, quietSeconds: cfg.quietSeconds, cfg: pageCfg(), alerts: allAlerts(now).map(alertView), agentTypes: cfg.agentTypes ? agentTypes('today') : null,
    sessions: list.map((s) => view(s, now)), feed: feed.slice(0, 14), totals, activity: act, activityHour: hour, history,
    limits: Object.assign({ five: limitView('five', now, 5 * 3600000), seven: limitView('seven', now, 7 * 86400000), asOf: limits ? limits.asOf : 0 },
      cfg.codex ? { codex: codexLimits ? { five: limitView('five', now, 5 * 3600000, codexLimits, codexSamples), seven: limitView('seven', now, 7 * 86400000, codexLimits, codexSamples), asOf: codexLimits.asOf } : null } : {}),
    repos: buildRepos(), collisions: collisions(now), gitMissing, gh: cfg.pullRequests ? ghStatus.state : 'off',
    permissions: cfg.permissionApproval ? permissions.map(permView) : undefined, away: cfg.awayCard ? { lastDismissed: 0 } : undefined,
    today: { tools: T.tools, fails: T.fails, asks: T.asks, askMs: T.askMs, waitMs: T.waitMs, workMs: T.workMs, longestWaitMs: T.longestWaitMs, topFiles }
  };
}
let timer = null;
function broadcast() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const msg = 'data: ' + JSON.stringify(snapshot()) + '\n\n';
    clients.forEach((res) => { try { res.write(msg); } catch (e) { clients.delete(res); } });
  }, 80);
}

// ---------- log: one JSONL file per day, kept for retentionDays ----------
function pruneLogs() {
  const cutoff = day(Date.now() - (cfg.retentionDays - 1) * 86400000);
  fs.readdirSync(LOG_DIR).forEach((f) => {
    const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f);
    if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(LOG_DIR, f)); } catch (e) { /* ignore */ } }
  });
  Object.keys(stats).forEach((d) => { if (d < cutoff) delete stats[d]; });
  Object.keys(agentDays).forEach((d) => { if (d < cutoff) delete agentDays[d]; });
  pruneIndex(); pruneLimitHist();
}
function replay() {
  loadIndex();
  pruneLogs();
  replaying = true; // notices are live-only
  fs.readdirSync(LOG_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().forEach((f) => {
    fs.readFileSync(path.join(LOG_DIR, f), 'utf8').split('\n').forEach((l) => {
      if (!l) return;
      try {
        const o = JSON.parse(l);
        if (o.internal === 'agentsummary') recordSummary(o);
        else if (o.internal === 'dismiss') applyDismiss(o.key, o.ts);
        else if (!o.internal) apply(o);
      } catch (e) { /* skip bad line */ }
    });
  });
  const now = Date.now();
  sessions.forEach((s) => {
    if (now - s.lastTs > 30 * 60000) {
      s.turnActive = false; s.pending = {}; s.attention = null;
      Object.keys(s.subs).forEach((k) => { if (s.subs[k].status === 'work') s.subs[k].status = 'done'; });
      s.state = statusOf(s).status;
      segTo(s, s.state, s.lastTs);
    }
    s.stateTs = now; s.runStart = Math.min(s.runStart, now);
    if (day(s.lastTs) === day(now)) refreshUsage(s);
    // Finished subagents that never got a summary line (restart inside the 30 s window, or logs from before this feature).
    Object.keys(s.subs).forEach((k) => { if (s.subs[k].status === 'done') watchSub(s, s.subs[k]); });
  });
  // Every session found in the log gets an index row (this also rebuilds a missing or unreadable index).
  sessions.forEach((s) => { const old = index.get(s.id); if (!old || old.last < s.lastTs || !old.files || old.state === 'active') touchIndex(s, now); });
  limitNotices();
  scanTimeAlerts(now, true);
  replaying = false;
  housekeeping();
}
function housekeeping() {
  const now = Date.now();
  sessions.forEach((s, id) => {
    if ((s.ended && now - s.lastTs > cfg.endedKeepMinutes * 60000) || now - s.lastTs > 6 * 3600000) sessions.delete(id);
  });
  sessionExtra.forEach((x, id) => { if (!sessions.has(id) && now - x.ts > 6 * 3600000) sessionExtra.delete(id); });
}
function tick() {
  const now = Date.now();
  sessions.forEach((s) => {
    account(s, now);
    if (s.state === 'wait') { const st = dayStat(day(now)); st.longestWaitMs = Math.max(st.longestWaitMs, Math.min(now - s.runStart, 86400000)); }
  });
  sessions.forEach((s) => { if ((s.turnActive || now - s.lastTs < 120000) && refreshUsage(s)) s.rev++; });
  scanTimeAlerts(now, false);
  scanSummaries(now);
  housekeeping();
  flushIndex(now);
  recordLimitHist(now);
  replays.forEach((rc, k) => { if (now - rc.used > 600000) replays.delete(k); }); // throwaway replays are dropped after 10 minutes unused
  if (day(now) !== curDay) { curDay = day(now); catchUpSummaries(); }
  broadcast();
}

// ---------- themes: discovery, install, export ----------
const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BUILTIN = new Set(['neon', 'daylight', 'high-contrast']);
const ZIP_CAP = 25 * 1024 * 1024;

function walk(dir, rel, out) {
  rel = rel || ''; out = out || [];
  let ents;
  try { ents = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) { return out; }
  ents.sort((a, b) => (a.name < b.name ? -1 : 1)).forEach((d) => {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isSymbolicLink()) return;
    if (d.isDirectory()) { if (r.split('/').length < 8) walk(dir, r, out); } else if (d.isFile()) out.push(r);
  });
  return out;
}
function themeSig(dir) {
  return walk(dir).map((r) => { try { const st = fs.statSync(path.join(dir, r)); return r + ':' + st.size + ':' + Math.floor(st.mtimeMs); } catch (e) { return r; } }).join('|');
}
let themeChecker, rulesSigSeen = '';
// The theme rules: the checker and the contract it reads. When either file changes, both are reloaded
// and every theme is checked again, so a running server never judges themes against stale rules.
function rulesSig() {
  const files = [process.env.AGENT_OPS_THEME_CHECK || path.join(ROOT, 'theme-check.js'), path.join(ROOT, 'web', 'contract.json')];
  return files.map((f) => { try { const st = fs.statSync(f); return st.size + ':' + Math.floor(st.mtimeMs); } catch (e) { return '-'; } }).join('|');
}
// theme-check.js is the one authority on whether a theme is valid. null means it is not installed.
function checkTheme(dir) {
  const sig = rulesSig();
  if (sig !== rulesSigSeen) {
    rulesSigSeen = sig; themeChecker = undefined;
    Object.keys(require.cache).forEach((k) => { if (/[\\/](theme-check\.js|contract\.json)$/.test(k)) delete require.cache[k]; });
  }
  if (!themeChecker) { try { themeChecker = require(process.env.AGENT_OPS_THEME_CHECK || './theme-check'); } catch (e) { themeChecker = null; } }
  return themeChecker && themeChecker.checkTheme ? themeChecker.checkTheme(dir) : null;
}
function readMeta(dir) {
  const j = readJson(path.join(dir, 'theme.json'), {}), c = j.colors || {};
  return { name: j.name, author: j.author, version: j.version, contract: j.contract, mode: j.mode, swatches: [c.bg, c.work, c.wait, c.done].filter(Boolean),
    hasTemplates: walk(path.join(dir, 'templates')).some((f) => /\.html$/.test(f)) };
}
const themeCache = new Map();
function themeInfo(id) {
  const dir = path.join(THEMES_DIR, id), sig = themeSig(dir) + '#' + rulesSig(), c = themeCache.get(id);
  if (c && c.sig === sig) return c.info;
  let r = null, error = '';
  try { r = checkTheme(dir); } catch (e) { error = 'theme-check failed: ' + e.message; }
  const m = Object.assign(readMeta(dir), r && r.meta);
  const info = { id, name: m.name || id, author: m.author || '', version: m.version, contract: m.contract, mode: m.mode || 'dark', builtin: BUILTIN.has(id),
    swatches: m.swatches || [], layout: !BUILTIN.has(id) && !!m.hasTemplates, tags: r ? r.tags || [] : [],
    warnings: r ? r.warnings || [] : ['theme-check.js is not installed, so this theme was not checked'], error: error || (r && !r.ok ? (r.errors && r.errors[0]) || 'Invalid theme' : '') };
  themeCache.set(id, { sig, info });
  return info;
}
function themeIds() {
  let ents = [];
  try { ents = fs.readdirSync(THEMES_DIR, { withFileTypes: true }); } catch (e) { /* no themes folder */ }
  const ids = ents.filter((d) => d.isDirectory() && ID_RE.test(d.name)).map((d) => d.name);
  return cfg.themes ? ids : ids.filter((x) => x === 'neon');
}
const listThemes = () => themeIds().map(themeInfo);

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
function keepRejected(buf, name, report) {
  const dir = path.join(THEMES_DIR, '_rejected');
  let base = String(name || 'upload').replace(/\.zip$/i, '').replace(/[^\w.-]/g, '_').slice(0, 60) || 'upload';
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(path.join(dir, base + '.zip'))) base += '-' + Date.now();
    fs.writeFileSync(path.join(dir, base + '.zip'), buf);
    fs.writeFileSync(path.join(dir, base + '.txt'), report.join('\n') + '\n');
  } catch (e) { /* the report is still returned to the caller */ }
}
// Every check runs on a staging copy; nothing reaches themes/<id>/ unless all of them pass.
function installZip(buf, o) {
  o = o || {};
  const report = [];
  const reject = (msg) => { report.push(msg); keepRejected(buf, o.name, report); return { ok: false, report }; };
  if (buf.length > ZIP_CAP) return reject('The zip is larger than 25 MB.');
  let entries;
  try { entries = readZip(buf); } catch (e) { return reject(e.message); }
  const tops = new Set(entries.map((e) => e.name.split('/')[0]));
  const rooted = entries.some((e) => e.name === 'theme.json');
  const folder = !rooted && tops.size === 1 && entries.every((e) => e.name.indexOf('/') > 0) && entries.some((e) => e.name === Array.from(tops)[0] + '/theme.json') ? Array.from(tops)[0] : '';
  if (!rooted && !folder) return reject('theme.json must be at the root of the zip or inside a single top-level folder.');
  const files = entries.map((e) => ({ rel: folder ? e.name.slice(folder.length + 1) : e.name, data: e.data }));
  let id = folder;
  if (!id) { try { id = slug(JSON.parse(files.find((f) => f.rel === 'theme.json').data.toString('utf8')).name); } catch (e) { return reject('theme.json is not valid JSON.'); } }
  if (!ID_RE.test(id)) return reject('"' + id + '" is not a valid theme id. Use lowercase letters, digits and dashes, up to 32 characters.');
  if (BUILTIN.has(id)) return reject('"' + id + '" is a built-in theme and cannot be replaced.');
  const stage = path.join(THEMES_DIR, '_staging', id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  const drop = () => { try { fs.rmSync(stage, { recursive: true, force: true }); } catch (e) { /* leave it */ } };
  try {
    files.forEach((f) => {
      const dest = path.resolve(stage, f.rel);
      if (!dest.startsWith(stage + path.sep)) throw new Error('Entry "' + f.rel + '" escapes the theme folder.');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.data);
    });
    let r;
    try { r = checkTheme(stage); } catch (e) { drop(); return reject('theme-check failed: ' + e.message); }
    if (!r) { drop(); return reject('theme-check.js is not installed, so the theme cannot be verified and was not installed.'); }
    if (!r.ok) { drop(); (r.errors || ['The theme did not pass its checks.']).forEach((x) => report.push(x)); return reject('Nothing was installed.'); }
    const version = Number((r.meta || readMeta(stage)).version);
    if (!isFinite(version)) { drop(); return reject('theme.json needs a numeric "version".'); }
    const target = path.join(THEMES_DIR, id);
    let replaced = false;
    if (fs.existsSync(target)) {
      const old = Number(readMeta(target).version) || 0;
      if (!(version > old)) {
        if (!o.force) {
          drop();
          if (o.drop) return reject('Version ' + version + ' is not newer than the installed version ' + old + '.');
          return { ok: false, needsConfirm: true, report: ['"' + id + '" v' + old + ' is installed. v' + version + ' is not newer. Confirm to replace it.'] };
        }
      }
      const bak = path.join(THEMES_DIR, '_backup', id + '-v' + old);
      fs.mkdirSync(path.dirname(bak), { recursive: true });
      fs.renameSync(target, fs.existsSync(bak) ? bak + '-' + Date.now() : bak);
      replaced = true;
      report.push('Replaced v' + old + ', kept in themes/_backup/.');
    }
    fs.renameSync(stage, target);
    fs.mkdirSync(path.join(THEMES_DIR, '_installed'), { recursive: true });
    fs.writeFileSync(path.join(THEMES_DIR, '_installed', id + '-v' + version + '.zip'), buf);
    report.unshift('Installed ' + id + ' v' + version + '.');
    (r.warnings || []).forEach((w) => report.push('Warning: ' + w));
    return { ok: true, id, version, replaced, report };
  } catch (e) {
    drop();
    return reject('Install failed: ' + e.message);
  }
}
function exportTheme(id) {
  if (!ID_RE.test(id)) return null;
  const dir = path.join(THEMES_DIR, id);
  if (!fs.existsSync(path.join(dir, 'theme.json'))) return null;
  const entries = walk(dir).filter((r) => EXTS.has(path.extname(r).slice(1).toLowerCase())).map((r) => ({ name: id + '/' + r, data: fs.readFileSync(path.join(dir, r)) }));
  return { name: id + '-v' + (Number(readMeta(dir).version) || 1) + '.zip', data: writeZip(entries) };
}

// Zips dropped into themes/ are installed once their size has stopped changing; folders are watched for the picker.
const zipSeen = new Map(), themeSigs = new Map();
let themePolled = false;
function themeEvent(id, change) {
  const msg = 'event: theme\ndata: ' + JSON.stringify({ id, change }) + '\n\n';
  clients.forEach((res) => { try { res.write(msg); } catch (e) { clients.delete(res); } });
}
function themePoll() {
  let ents;
  try { ents = fs.readdirSync(THEMES_DIR, { withFileTypes: true }); } catch (e) { return; }
  ents.filter((d) => d.isFile() && /\.zip$/i.test(d.name)).forEach((d) => {
    const f = path.join(THEMES_DIR, d.name);
    let st;
    try { st = fs.statSync(f); } catch (e) { return; }
    const prev = zipSeen.get(d.name);
    zipSeen.set(d.name, st.size);
    if (prev !== st.size || Date.now() - st.mtimeMs < 300) return; // still being copied
    zipSeen.delete(d.name);
    try {
      const r = st.size > ZIP_CAP ? null : installZip(fs.readFileSync(f), { drop: true, name: d.name });
      if (!r) keepRejected(Buffer.alloc(0), d.name, ['The zip is larger than 25 MB and was not read.']);
      fs.unlinkSync(f);
    } catch (e) { zipSeen.set(d.name, -1); }
  });
  const now = new Map();
  ents.filter((d) => d.isDirectory() && ID_RE.test(d.name)).forEach((d) => now.set(d.name, themeSig(path.join(THEMES_DIR, d.name))));
  if (themePolled) {
    now.forEach((sig, id) => { if (!themeSigs.has(id)) themeEvent(id, 'added'); else if (themeSigs.get(id) !== sig) themeEvent(id, 'changed'); });
    themeSigs.forEach((v, id) => { if (!now.has(id)) themeEvent(id, 'removed'); });
  }
  themeSigs.clear(); now.forEach((v, k) => themeSigs.set(k, v));
  themePolled = true;
}

// ---------- HTTP ----------
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', woff: 'font/woff', wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg' };
// Scripts and connections only to this server, so even a bad theme cannot send dashboard data anywhere.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
function send(res, code, type, data, extra) {
  res.writeHead(code, Object.assign({ 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra));
  res.end(data);
}
const sendJson = (res, code, obj) => send(res, code, 'application/json; charset=utf-8', JSON.stringify(obj));
function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 500, 'text/plain', 'Missing ' + path.basename(file));
    // The page gets the action token through <meta name="agent-ops-token" content="__AO_TOKEN__">; pages without the marker are served as they are.
    send(res, 200, MIME.html, data.toString('utf8').replace(/__AO_TOKEN__/g, TOKEN), { 'Content-Security-Policy': CSP });
  });
}
// Static files from one base folder. The resolved real path must stay inside it, links are followed only if they stay inside.
function serveStatic(res, base, rel, allowJs) {
  const nf = () => send(res, 404, 'text/plain', 'Not found');
  let r;
  try { r = decodeURIComponent(rel); } catch (e) { return nf(); }
  if (!r || /[\0\\]/.test(r) || r.split('/').some((x) => x === '' || x === '.' || x === '..')) return nf();
  const ext = path.extname(r).slice(1).toLowerCase();
  if (!MIME[ext] || (ext === 'js' && !allowJs)) return nf();
  let root;
  try { root = fs.realpathSync(base); } catch (e) { return nf(); }
  fs.realpath(path.resolve(root, r), (err, real) => {
    if (err || !real.startsWith(root + path.sep)) return nf();
    fs.stat(real, (e2, st) => {
      if (e2 || !st.isFile()) return nf();
      fs.readFile(real, (e3, data) => (e3 ? nf() : send(res, 200, MIME[ext], data, { 'Content-Security-Policy': CSP })));
    });
  });
}
// Browser-facing writes must come from this dashboard's own page. (/hook refuses any Origin at all.)
const okOrigin = (req) => req.headers.origin === 'http://127.0.0.1:' + cfg.port || req.headers.origin === 'http://localhost:' + cfg.port;
// State-changing requests from the page: our own origin plus the action token (compared in constant time).
function okWrite(req) {
  if (!okOrigin(req)) return false;
  const a = Buffer.from(String(req.headers['x-ao-token'] || '')), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function readRaw(req, capBytes) {
  return new Promise((resolve) => {
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > capBytes) over = true; else chunks.push(c); });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}
function readBody(req, res, capBytes, done) {
  const chunks = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size <= capBytes) chunks.push(c); });
  req.on('end', () => {
    // Always answer with an empty object so nothing is ever added to Claude's context.
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
    if (size > capBytes) return;
    try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { /* ignore malformed payloads */ }
  });
}
// One event in: slim, log, apply, then the side effects. Codex events are first mapped to Claude-shaped ones.
const E0 = (ev) => ev.hook_event_name;
function ingest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  if (raw.src === 'codex' && !cfg.codex) return;
  (raw.src === 'codex' ? mapCodex(raw) : [raw]).forEach((r) => {
    if (!cleanEvent(r)) return; // no usable session id or event name: not logged, not applied
    const ev = slim(r);
    appendLog(ev.ts, ev);
    apply(ev);
    recent.push(ev.ts);
    if (E0(ev) === 'PreToolUse' || failedOf(E0(ev), ev)) { const bl = beats.get(ev.session_id) || []; bl.push([ev.ts, E0(ev) === 'PreToolUse' ? 0 : 1]); while (bl.length && ev.ts - bl[0][0] > 600000) bl.shift(); beats.set(ev.session_id, bl); }
    if (E0(ev) === 'PreToolUse' || failedOf(E0(ev), ev)) { const m = Math.floor(ev.ts / 60000), b = minuteCalls.get(m) || { calls: 0, fails: 0 }; if (E0(ev) === 'PreToolUse') b.calls++; else b.fails++; minuteCalls.set(m, b); }
    const s = sessions.get(ev.session_id), E = ev.hook_event_name;
    if (s && /^(Stop|SubagentStop|SessionEnd)/.test(E)) refreshUsage(s);
    if (s && (E === 'Stop' || E === 'StopFailure')) summariseMain(s, ev.ts);
    if (s && E === 'SubagentStop' && s.subs[ev.agent_id]) watchSub(s, s.subs[ev.agent_id]);
    if (s && (!index.has(s.id) || /^(Stop|StopFailure|SessionEnd)$/.test(E))) touchIndex(s, ev.ts);
    releasePerms(ev);
  });
  broadcast();
}
// Code map screen (codemap.js): a repository's files with live agent activity laid over them. Built on first use.
let codeMapInst = null;
const codeMap = () => codeMapInst || (codeMapInst = require('./codemap')({ cfg, run, git, nk, normPath, projectOf, sessions: () => sessions, indexRows: () => Array.from(index.values()),
  dispName: (s) => dispNames.get(s.id) || s.name, statusOf, mainModel, subModel, LOG_DIR, EDIT_TOOLS, NO_GIT }));
const dec = (x) => { try { return decodeURIComponent(x); } catch (e) { return ''; } };
function handle(req, res) {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.writeHead(403); return res.end(); }
  const parts = req.url.split('?'), url = parts[0], q = new URLSearchParams(parts[1] || '');
  if (req.method === 'GET' && (url === '/events' || url.startsWith('/api/')) && req.headers['sec-fetch-site'] === 'cross-site') { res.writeHead(403); return res.end(); }
  if (req.method === 'POST' && url === '/hook') {
    if (req.headers.origin) { res.writeHead(403); return res.end(); }
    return readBody(req, res, 8e6, (raw) => { raw.ts = ALLOW_TS && Number.isFinite(raw.ts) ? raw.ts : Date.now(); ingest(raw); });
  }
  if (req.method === 'POST' && url === '/permission') return permissionHook(req, res);
  let m = req.method === 'POST' && /^\/api\/permission\/([\w-]{1,40})\/decide$/.exec(url);
  if (m) {
    if (!cfg.permissionApproval) return sendJson(res, 404, {});
    if (!okWrite(req)) { res.writeHead(403); return res.end(); }
    return readRaw(req, 4096).then((buf) => {
      let b = {};
      try { b = JSON.parse(buf.toString('utf8')) || {}; } catch (e) { return sendJson(res, 400, { ok: false }); }
      const r = decidePermission(m[1], b);
      sendJson(res, r.code, r.body);
    });
  }
  if (req.method === 'GET' && url === '/api/digest') {
    if (!cfg.awayCard) return sendJson(res, 404, {});
    return digest(Number(q.get('since')), Number(q.get('until'))).then((d) => sendJson(res, 200, d), () => sendJson(res, 500, {}));
  }
  if (req.method === 'GET' && url === '/api/history') return cfg.history ? sendJson(res, 200, history(q)) : sendJson(res, 404, {});
  m = req.method === 'GET' && /^\/api\/replay\/([^/]+)(?:\/(meta))?$/.exec(url);
  if (m) {
    if (!cfg.history) return sendJson(res, 404, {});
    const sid = dec(m[1]);
    if (m[2]) { const r = replayMeta(sid); return r ? sendJson(res, 200, r) : sendJson(res, 404, {}); }
    const at = q.get('at') == null ? Infinity : Number(q.get('at'));
    const r = isNaN(at) ? null : replayAt(sid, at);
    return r ? sendJson(res, 200, r) : sendJson(res, 404, {});
  }
  m = req.method === 'POST' && /^\/api\/session\/([^/]+)\/(pin|unpin)$/.exec(url);
  if (m) {
    if (!cfg.history || !cfg.pinnedSessions) return sendJson(res, 404, {});
    if (!okWrite(req)) { res.writeHead(403); return res.end(); }
    const sid = dec(m[1]);
    if (!SID_RE.test(sid)) return sendJson(res, 400, { ok: false });
    const code = pinSession(sid, m[2] === 'pin');
    return sendJson(res, code, { ok: code === 200 });
  }
  if (req.method === 'GET' && url === '/api/projects') return cfg.projects ? projectsList(q.get('range')).then((d) => sendJson(res, 200, d), () => sendJson(res, 500, {})) : sendJson(res, 404, {});
  if (req.method === 'GET' && url === '/api/projects.csv') {
    if (!cfg.projects) return sendJson(res, 404, {});
    return projectsCsv(q.get('range')).then((t) => send(res, 200, 'text/csv; charset=utf-8', t, { 'Content-Disposition': 'attachment; filename="projects.csv"' }), () => sendJson(res, 500, {}));
  }
  m = req.method === 'GET' && /^\/api\/projects\/([\w-]{1,40})$/.exec(url);
  if (m) {
    if (!cfg.projects) return sendJson(res, 404, {});
    return projectPage(m[1], q.get('range')).then((d) => (d ? sendJson(res, 200, d) : sendJson(res, 404, {})), () => sendJson(res, 500, {}));
  }
  if (req.method === 'POST' && url === '/statusline') {
    if (req.headers.origin) { res.writeHead(403); return res.end(); }
    return readBody(req, res, 1e6, (j) => {
      if (!j || typeof j !== 'object') return;
      const now = Date.now();
      if (takeLimits(j.rate_limits, now)) limitNotices();
      if (okKey(j.session_id)) {
        const x = sessionExtra.get(j.session_id) || {};
        const cw = j.context_window || {}, m = j.model || {}, c = j.cost || {};
        if (typeof cw.used_percentage === 'number') x.ctx = cw.used_percentage;
        if (m.display_name || m.id) x.model = String(m.display_name || m.id).slice(0, 40);
        if (j.effort && j.effort.level) x.effort = String(j.effort.level).slice(0, 12);
        if (typeof c.total_lines_added === 'number') x.added = c.total_lines_added;
        if (typeof c.total_lines_removed === 'number') x.removed = c.total_lines_removed;
        x.ts = now;
        sessionExtra.set(j.session_id, x);
        const s = sessions.get(j.session_id);
        if (s && x.model) observeModel(s, shortModel(x.model), now);
      }
      broadcast();
    });
  }
  if (req.method === 'GET' && url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('data: ' + JSON.stringify(snapshot()) + '\n\n');
    clients.add(res);
    req.on('close', () => { clients.delete(res); if (!clients.size) handoffAll(); }); // no dashboard left: pending prompts go back to the terminal
    return; // the stream stays open: falling through would reach the 404 at the end and, on Node 18, write it into the stream
  }
  if (url.startsWith('/api/codemap')) {
    if (cfg.codeMap === false) return sendJson(res, 404, {});
    const done = (p) => p.then((r) => sendJson(res, r.code, r.body), (e) => sendJson(res, 500, { error: String(e && e.message || e) }));
    if (req.method === 'GET' && url === '/api/codemap/repos') return sendJson(res, 200, { repos: codeMap().repos() });
    if (req.method === 'GET' && url === '/api/codemap') return done(codeMap().structure(q.get('repo') || '', q.get('rescan') === '1'));
    if (req.method === 'GET' && url === '/api/codemap/live') return done(codeMap().live(q.get('repo') || ''));
    if (req.method === 'GET' && url === '/api/codemap/file') return done(codeMap().file(q.get('repo') || '', q.get('path') || ''));
    if (req.method === 'POST' && (url === '/api/codemap/github' || url === '/api/codemap/github/remove')) {
      if (!okWrite(req)) { res.writeHead(403); return res.end(); }
      return readRaw(req, 4096).then((buf) => {
        let b = {}; try { b = JSON.parse(buf.toString('utf8')) || {}; } catch (e) { return sendJson(res, 400, { error: 'Bad request.' }); }
        if (url === '/api/codemap/github/remove') { const r = codeMap().ghRemove(String(b.id || '')); return sendJson(res, r.code, r.body); }
        done(codeMap().ghAdd(String(b.repo || '')));
      });
    }
    return sendJson(res, 404, {});
  }
  if (req.method === 'GET' && url === '/api/state') return sendJson(res, 200, snapshot());
  m = req.method === 'GET' && /^\/api\/session\/([^/]+)\/detail$/.exec(url);
  if (m) {
    const s = sessions.get(dec(m[1]));
    return s ? sendJson(res, 200, detail(s)) : sendJson(res, 404, {});
  }
  m = req.method === 'GET' && cfg.resultPanel && /^\/api\/agent\/([^/]+)\/([^/]+)$/.exec(url);
  if (m) {
    const sid = dec(m[1]), ag = dec(m[2]);
    const s = sessions.get(sid);
    if (!s) return sendJson(res, 404, { error: 'unknown session' });
    const r = agentPanel(s, ag);
    return sendJson(res, r.code, r.body);
  }
  if (req.method === 'GET' && url === '/api/agent-types') return cfg.agentTypes ? sendJson(res, 200, agentTypes(q.get('range'))) : sendJson(res, 404, {});
  if (req.method === 'POST' && url === '/api/alerts/dismiss') {
    if (!okWrite(req)) { res.writeHead(403); return res.end(); }
    return readRaw(req, 4096).then((buf) => {
      let key;
      try { key = JSON.parse(buf.toString('utf8')).key; } catch (e) { /* fall through */ }
      if (typeof key !== 'string' || key.length > 600) return sendJson(res, 400, { ok: false });
      if (!allAlerts(Date.now()).some((a) => a.key === key)) return sendJson(res, 404, { ok: false });
      const ts = Date.now();
      appendLog(ts, { internal: 'dismiss', key, ts });
      applyDismiss(key, ts);
      broadcast();
      sendJson(res, 200, { ok: true });
    });
  }
  if (req.method === 'GET' && url === '/api/themes') return sendJson(res, 200, listThemes());
  if (req.method === 'POST' && url === '/api/themes/install' && cfg.themes) {
    if (!okWrite(req)) { res.writeHead(403); return res.end(); }
    if (Number(req.headers['content-length']) > ZIP_CAP) { res.setHeader('Connection', 'close'); return sendJson(res, 413, { ok: false, report: ['The zip is larger than 25 MB.'] }); }
    return readRaw(req, ZIP_CAP).then((buf) => {
      if (!buf) return sendJson(res, 413, { ok: false, report: ['The zip is larger than 25 MB.'] });
      const r = installZip(buf, { force: q.get('force') === '1', name: q.get('name') });
      sendJson(res, r.ok ? 200 : r.needsConfirm ? 409 : 422, r);
    });
  }
  m = req.method === 'GET' && cfg.themes && /^\/api\/themes\/([^/]+)\/export$/.exec(url);
  if (m) {
    const z = exportTheme(dec(m[1]));
    return z ? send(res, 200, 'application/zip', z.data, { 'Content-Disposition': 'attachment; filename="' + z.name + '"' }) : sendJson(res, 404, {});
  }
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) return serveFile(res, path.join(ROOT, 'index.html'));
  if (req.method === 'GET' && url === '/theme-lab') return serveFile(res, path.join(ROOT, 'theme-lab.html'));
  if (req.method === 'GET' && url.startsWith('/web/')) return serveStatic(res, path.join(ROOT, 'web'), url.slice(5), true);
  m = req.method === 'GET' && /^\/themes\/([a-z0-9][a-z0-9-]{0,31})\/(.+)$/.exec(url);
  if (m && (cfg.themes || m[1] === 'neon')) return serveStatic(res, path.join(THEMES_DIR, m[1]), m[2], false);
  res.writeHead(404); res.end();
}
const server = http.createServer((req, res) => {
  try { handle(req, res); } catch (e) { try { res.writeHead(500); res.end(); } catch (x) { /* connection gone */ } }
});

function start() {
  fs.mkdirSync(THEMES_DIR, { recursive: true });
  replay();
  loadPinned();
  saveIndex();
  catchUpSummaries();
  setInterval(tick, 4000);
  setInterval(gitTick, 1500);
  setInterval(pruneLogs, 3600000);
  themePoll();
  if (cfg.themes) setInterval(themePoll, 500);
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error('Port ' + cfg.port + ' is already in use. Agent Ops may already be running, or change "port" in config.json.');
    else console.error(e.message);
    process.exit(1);
  });
  server.listen(cfg.port, cfg.host, () => {
    console.log('Agent Ops running at http://' + cfg.host + ':' + cfg.port);
    console.log('Leave this window open. Press Ctrl+C to stop.');
  });
}
if (require.main === module) start();
else module.exports = { takeLimits, limitView, samples, readGit, safeTranscript, shortModel, projectOf, summarizeDay, mapCodex, CODEX_MAP, readCodexUsage, throwaway, price, cleanEvent, slim };
