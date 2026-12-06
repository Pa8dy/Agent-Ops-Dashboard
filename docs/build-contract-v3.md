# Agent Ops v3: build contract (server <-> page <-> tools)

Spec: `docs/Agent-Ops-Feature-Spec-v3.md`. The v2 contract (`docs/build-contract.md`) still applies; this file lists only what v3 adds or changes. If the two disagree, this file wins. Plain Node 18+, no dependencies, no build step, server bound to 127.0.0.1. Originals are backed up in `backup-2026-12-05-pre-v3/`.

## File ownership (nobody edits another owner's files; ask in your final report)

| Owner | Files |
| --- | --- |
| SERVER | `server.js`, `lib/*.js` (new, plain CommonJS, optional), `config.json`, `hooks-snippet.json`, `spike/*` (Phase 0 probe), `docs/build-notes.md` (Phase 0 section only) |
| PAGE | `index.html`, `web/**`, `themes/**`, `theme-check.js`, `THEME-CONTRACT.md`, `THEMES.md`, `THEME-PROMPT.md`, `web/theme-prompt.md` |
| TOOLS | `codex-hook.js`, `codex-hooks-snippet.json`, `simulate.js`, `test/v3-*.js` (new files only; do not edit `test/run.js` or `test/page.js`), `README.md` |
| LEAD | `docs/CHANGELOG.md`, `docs/build-contract-v3.md`, final verification |

Tests must use a spare port and the env overrides `server.js` already has (`AGENT_OPS_PORT`, `AGENT_OPS_LOG_DIR`, `AGENT_OPS_THEMES_DIR`, `AGENT_OPS_CLAUDE_DIR`, `AGENT_OPS_ALLOW_TS`). New env overrides (SERVER adds): `AGENT_OPS_CODEX_DIR` (default `~/.codex`, the only other folder transcripts may be read from), `AGENT_OPS_NO_GIT=1` (skip git reads in tests). Never write fake data into the real `log/`.

## Decisions made while reading the code

1. **Source field is `src`, not `source`.** `slim()` already keeps `source` (Claude Code's SessionStart value `startup`/`resume`). v3 adds `src: "claude" | "codex"` to events, sessions, index rows and views. Missing `src` means `"claude"`. `slim()` keeps `src` only if it is one of those two strings.
2. **Action token.** Created with `crypto.randomBytes(16).toString('hex')` at start-up. `index.html` is served with the literal `__AO_TOKEN__` replaced, inside `<meta name="agent-ops-token" content="...">`. The page sends it as header `X-AO-Token` on every state-changing request. A state-changing request needs: valid Host, `okOrigin()`, and a matching token (compare with `crypto.timingSafeEqual`), else 403. The token is never in the snapshot, the log or a URL.
3. **Replay uses global swapping, not a rewrite of `apply()`.** Replay runs synchronously: save `sessions, feed, stats, fileTouch, gitWake` (make them `let`), swap in empty ones, set `replaying = true`, run events through `apply()`, restore. `notice()` is already silent when `replaying`. `apply()` must not touch anything else global that replay could pollute (check `dismissedAt`, `dayUsage`, `trackers`, `sessionExtra`: leave them alone, they are not written by `apply()`).
4. **`/permission` never logs the event itself for Claude Code** (the existing `/hook` entry does). For `src:"codex"` it also runs the normal `/hook` ingest, because the forwarder only posts once.
5. **Hold time.** `permissionHoldSeconds` default 20, clamped 5..50. The Claude hook entry's own `timeout` is 60.

## Config (server defaults, also `config.json`, also in `pageCfg()`)

`permissionApproval:true, permissionHoldSeconds:20, awayCard:true, awayMinutes:10, history:true, pinnedSessions:true, ambient:true, ambientDimMinutes:15, ambientNight:["22:00","07:00"], codex:true, codexTranscripts:true, projects:true, summaryDays:400, projectNames:{}`. Add the codex OpenAI models to `prices` (`gpt-5`, `o3`, `o4-mini`, `gpt-4.1`, `codex` families; best guess). `pageCfg()` exposes all booleans plus `permissionHoldSeconds, awayMinutes, ambientDimMinutes, ambientNight`. A feature set to false: its endpoint answers 404 and its snapshot field is absent.

## Shared foundations

**Project key.** `projectOf(cwd)`: git top-level via `readGit()` (worktrees map to the main repo: use `common` dir's parent), else the folder. `key` = normalised path (`nk()`); `name` = `projectNames[<folder as written, either slash style, case-insensitive>]` else the folder's base name; two folders given the same name merge (merge key = lowercase name). `id` = first 10 hex of sha1(key) for URLs. Cached per cwd. Session views and snapshot sessions gain `project: { id, name }`.

**Session index** `log/index.json`: `{ "v": 1, "sessions": { "<sid>": { id, src, name, cwd, project:{id,name,key}, first, last, turns, agents, state: "active"|"finished"|"failed"|"ended", failed:bool, alerts:int, cost, tokens, tools, fails, days:["YYYY-MM-DD"], pinned:bool } } }`. Updated when a session ends, goes quiet (no event for `quietSeconds*4`) or on `Stop`; rebuilt from the log (throwaway replay) if missing or unreadable. Atomic write (temp file then rename). `state`: `failed` if the last turn ended in `StopFailure` or had tool failures at the end; `ended` after `SessionEnd`; `finished` otherwise.

**Daily summaries** `log/summary/<YYYY-MM-DD>.json`, kept `summaryDays`:
```
{ "v":1, "day":"2026-12-05",
  "projects": { "<projectId>": { "name", "key", "activeMs", "agentMs", "yourMs", "sessions", "turns", "cost", "tokens", "tools", "fails", "subCost", "commits", "bySrc": {"claude":{cost,tokens,sessions},"codex":{...}}, "byType": {"<agentType>":{runs,cost,tokens,ms}}, "files": {"<tail2>":n}, "sessionIds":["..."] } },
  "sessions": { "<sid>": { "project":"<projectId>", "src", "name", "turns", "cost", "tokens", "tools", "fails", "activeMs", "agentMs", "yourMs" } } }
```
Definitions (clipped to the day): **active** = union of intervals where any session of the project has main state `work` or `wait`, or any subagent ran; **agent** = sum over sessions of main `work` time plus each subagent's run time (so two parallel sessions for 10 min = 10 active, 20 agent); **your** = time in state `ask`. Written at day rollover, on restart for every log day without a summary (except today), and kept current for today in memory (never written until the day ends). Today's numbers come from live state, same shape, via the same function. Commits from `git log --since/--until` (read-only), stored in the summary.

## Snapshot additions (SSE `/events` and `/api/state`)

```
sessions[i].src, sessions[i].project: {id,name}, sessions[i].replayable: true   // replayable when the session is in the index
permissions: [ { id, sid, agent, who, src, tool, target, cwd, diff, ts, expiresAt, state, since } ]
away:   { lastDismissed: <ms|0> }                                               // see /api/digest
cfg.*   // new keys above
```
`permissions` holds pending requests and, for 6 seconds after resolution, the resolved ones. `state`: `pending` | `allowed` | `denied` | `terminal` (handed to terminal on timeout or by button) | `answered` (answered in the terminal first). `target` is the full command (cap 4000 chars) or file path. `diff` is `null` or `{ kind:"edit"|"write"|"multiedit", file, old, new }` with `old`/`new` capped at 2000 chars each (for `write`, only `new`, `old` is `""`). `who` is `"main"` or the subagent type, `agent` is `"main"` or the agent id (from the event's `agent_id`). Order = arrival order across sessions. Permission data (command, diff) lives in memory only and is never logged.

The live snapshot must stay under 100 KB with 10 live sessions.

## Endpoints (all JSON unless noted; GETs need no token; all non-GET need token + origin)

### Permission (feature 1)
- `POST /permission` (the hook; refuses any `Origin`). Body is the hook JSON. Holds the response. Answers `200` with:
  - allow: `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`
  - deny: same with `"decision":{"behavior":"deny","message":"<note or 'Denied from the Agent Ops dashboard'>"}`
  - anything else (timeout, "terminal" button, client closed, feature off, no dashboard connected, unknown shape): `{}`.
  If no browser is connected to `/events`, answer `{}` at once (do not hold). If the hook's socket closes first, mark `answered`. If a `PostToolUse`/`PostToolUseFailure`/`Stop`/`UserPromptSubmit`/`SessionEnd` for the same session arrives while pending, mark `answered` and release with `{}`.
- `POST /api/permission/<id>/decide` body `{ "decision": "allow"|"deny"|"terminal", "note": "<optional, max 300 chars>" }`. `200 {ok:true}`, `404` if gone, `409` if already resolved.
- Log line on resolution: `{ internal:"permission", ts, id, sid, tool, target:<short summary target as in targetOf()>, by:"dashboard"|"terminal"|"timeout", decision:"allow"|"deny"|"none", ms }`. No note, no diff, no full command. `replay()` ignores it for state (it is only read by the digest and history).
- Notice kind `ask` body gains tool and target; notice gets `permId` when a permission request caused it.

### Digest (feature 2)
`GET /api/digest?since=<ms>&until=<ms optional>` returns:
```
{ since, until, quiet: bool,
  needsYou: [ { sid, name, project, src, since, what, permId|null } ],               // oldest first, live state
  finished: [ { sid, name, project, src, turns, ms, cost, tokens, ended:bool, replayable:bool, checks:{test:"pass"|"fail"|null, build:..., lint:...} } ],
  problems: [ { kind:"failed"|"looping"|"repeating"|"churn"|"stuck"|"quiet"|"collision"|"limit", sid, name, text, ts } ],
  git:      { commits: [ { project, count, subjects:[ "<=3 subjects" ] } ], prs: [ { project, number, title, state } ] },
  spend:    { cost, tokens, five: { from, to }|null, seven: { from, to }|null } }
```
Built from the log, the index and live state, so it is identical after a restart. Limit movement: server records a limit reading every 5 min into `log/limits-history.jsonl` (pct only; pruned with the log) and reads from it. `git.prs` shows PRs currently known for the projects touched in range (shortcut: no PR history; document it). `quiet` is true when all lists are empty. `since` older than the log's start is clamped. Dismissal is a page concern: the page stores `lastDismissed` in `localStorage` and never re-requests a range it dismissed.

### History and replay (feature 3)
- `GET /api/history?project=<id>&src=claude|codex&day=YYYY-MM-DD&flag=failures|alerts&q=<text>&limit=200` returns `{ sessions:[ <index row + pinned> ], projects:[{id,name}], days:[...] }`, newest first. `q` matches name, folder and the file paths the session touched (server keeps `files` in the index row as up to 200 normalised tails; add `files` only server-side, do not return it).
- `GET /api/replay/<sid>/meta` returns `{ id, name, src, project, first, last, blackBox: <ts to open at>, markers: [ { ts, kind:"turn"|"fail"|"alert"|"prompt", label } ], pinned }`. `blackBox` = `last - 120000` if state failed, else `first`.
- `GET /api/replay/<sid>?at=<ms>` returns `{ at, session: <same shape as snapshot sessions[i]>, detail: <same shape as /api/session/<id>/detail>, perms: [ <permission rows as of `at`, state always resolved> ] }`. State is the session rebuilt from its events with `ts <= at`. Server keeps a snapshot every 200 events, drops replay sessions after 10 minutes unused, and never broadcasts, notifies or touches live state. Under 200 ms for any `at`.
- `GET /api/replay/<sid>/agent/<agentId>?at=<ms>` and `GET /api/replay/<sid>/files?...` are NOT needed: the drawer and file lists keep calling `/api/agent/<sid>/<agent>` which must fall back to the indexed transcript path when the live session is gone (read via `safeTranscript`).
- `POST /api/session/<sid>/pin` and `.../unpin`: copy the session's events (all log lines with that `session_id`, plus its `agentsummary` and `permission` lines) into `log/pinned/<sid>.jsonl`; unpin deletes it. `replay()` at start also replays `log/pinned/*.jsonl` for sessions not already present in the day logs (pinned sessions stay in history after pruning). Pinned sessions are shown with `pinned:true`.
- A session that is replay-only (not live) is never added to the live `sessions` map.

### Projects (feature 6)
- `GET /api/projects?range=today|7|30|all` returns
```
{ range, from, to, rows: [ { id, name, key, activeMs, agentMs, yourMs, sessions, turns, cost, tokens, tools, failRate, subShare, commits, spark: [ { day, cost, activeMs } ], bySrc } ], total: {...same numbers} }
```
- `GET /api/projects/<id>?range=` returns `{ id, name, key, range, days:[ {day,cost,activeMs,agentMs} ], byType:[ {type,runs,cost,tokens,ms} ], bySrc:{...}, files:[ {name,count} (top 15) ], sessions:[ {id,name,src,first,last,cost,turns,state,replayable} ] }`.
- `GET /api/projects.csv?range=` returns `text/csv` with a header row and one row per project (columns in table order; durations in minutes with one decimal; cost to 4 decimals). Formula injection: prefix cells starting with `= + - @` with `'`.
- Ranges use `summary/<day>.json` for past days and live state for today. `all` = every summary kept.

## Codex (feature 5)

- Events arrive at `/hook` (or `/permission`) with `src:"codex"` added by `codex-hook.js`. Codex fields are close to Claude Code's (`session_id, transcript_path, cwd, hook_event_name, model, turn_id, tool_name, tool_input, tool_use_id`).
- **One mapping table** in `server.js`: `CODEX_MAP = { events: { <codexEvent>: <claudeEvent> }, tools: { <codexTool>: { as: "<Claude tool name>", input: (ti) => <Claude-shaped tool_input> } } }`. Shell/exec tools map to `Bash` (`command` string; join argv arrays), patch/apply_patch maps to `Edit` with `file_path` taken from the first file in the patch (one synthetic event per file if there are several), unknown tools keep their own name. Unknown events are logged as-is and ignored by `apply()`. The mapping runs in `slim()` input handling for `src:"codex"` so the log stores Claude-shaped events (replay then needs no mapping). The implementer must look at the real Codex install on this machine (`codex --version`, `~/.codex`, docs at https://learn.chatgpt.com/docs/hooks) and record what was found in `docs/build-notes.md`.
- Transcript: `safeTranscript()` also accepts `.jsonl` inside `AGENT_OPS_CODEX_DIR` (default `~/.codex`) when `codexTranscripts` is on. A separate `readCodexUsage(file)` parses token counts and model from the Codex rollout format (inspect real files for the field names; only counts and model ids are read, never message text) and returns the same `{in,out,cr,cw,cost,model}` shape. Rate-limit readings, if present, go to `codexLimits` and show as `limits.codex = { five, seven }` in the snapshot (same shape as `limits.five`), else `limits.codex` is `null`.
- `src:"codex"` sessions and Claude sessions share `fileTouch`, so a Claude and a Codex session editing the same file raise the collision warning.
- Model badges: `shortModel()` must also name OpenAI families (e.g. `GPT-5`, `o3`, `Codex`).

## Page (PAGE owns; all new parts get Neon templates, other themes inherit)

- Header switch **LIVE | HISTORY | PROJECTS** and an **AMBIENT** button and a **DIGEST** button. Screen kept in `location.hash` (`#live` default, `#history`, `#projects`, `#ambient`, plus `#history/<sid>` for a replay and `#projects/<id>` for a project page). Refresh and bookmark must work.
- New theme parts (add to `web/contract.json`, `theme-check.js` and `THEME-CONTRACT.md`; all five built-in themes plus `outpost` must still pass `node theme-check.js` and the LIVE screen in Neon must look unchanged): `screens` (header switch), `permission` (panel on the session card, queue badge), `awayCard`, `history`, `historyRow`, `replay`, `projects`, `projectRow`, `projectPage`, `ambient`, `ambientTile`. Slot names are the PAGE agent's call; document them in `THEME-CONTRACT.md`.
- Permission panel: tool, full command or path, folder, diff for edits, ALLOW / DENY / LET ME ANSWER IN THE TERMINAL, deny-note box, countdown bar from `expiresAt`, grey "answered in terminal" then removed after ~6 s. Header queue count. Keys on the first pending request: `A` allow, `D` deny, `T` terminal (ignored while typing in an input). All decisions are POSTed with `X-AO-Token`.
- Away detection in the page (visible + mouse/keyboard activity timestamp in `localStorage`, `awayMinutes`). On return, `GET /api/digest?since=<lastSeen>`. Card stays until dismissed; DIGEST button reopens with a range menu (since this morning, last hour, since last dismissed). Quiet result: fading "All quiet while you were away" line only.
- History screen, replay view with scrubber (1x/10x/60x/600x, jump to next turn / failure / prompt, markers, black box start), PIN button, OPEN REPLAY link on ended sessions on LIVE. Replay reuses the existing session card, tree and timeline renderers by feeding them `/api/replay` output through the same view-model code; a replay must never touch live state, notifications or alert counts.
- Projects screen: range switch, table, sparklines, project page, CSV link (`/api/projects.csv`).
- Ambient: full-screen tiles, rings, clock, spend, escalation levels 1-3, request takeover with ALLOW / DENY, optional sound (off at night), drift and dimming, `F` to open, `Esc` to leave, Fullscreen API when allowed. Runs on the same SSE snapshot; no timers that leak (8 hours under 200 MB). Reduced motion: no pulses, no drift, colour changes only.
- Source badge `CC` / `CX` on cards, a source filter in history and projects, OpenAI model badges.
- Any text from transcripts (permission diff, command) is inserted as text, never as HTML.
- CSP is unchanged: no inline scripts.

## Tools (TOOLS owns)

- `codex-hook.js`: reads one hook event from stdin (JSON), adds `src:"codex"`, POSTs to `http://127.0.0.1:<port>/hook` (port from `config.json`, default 4777) with a 2 s limit. For `PermissionRequest` it POSTs to `/permission` (limit = `permissionHoldSeconds + 5`, max 55 s) and prints the response body to stdout only if it contains `hookSpecificOutput`; otherwise prints nothing. Server down, bad JSON, timeout: exit 0 quietly with no output. Never throws, never blocks longer than the limits. No dependencies, no Origin header.
- `codex-hooks-snippet.json`: the `hooks` block for `~/.codex/hooks.json` using `command` hooks that run `node "<path>/codex-hook.js"`, covering SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, SubagentStart, SubagentStop, Stop, SessionEnd. README gains Codex setup including trusting hooks with `/hooks`. `hooks-snippet.json` (SERVER owns it) gains the second `PermissionRequest` entry (`url .../permission`, `timeout 60`).
- `simulate.js` gains scenarios `approve`, `away`, `codex`, `projects` (see spec). All use `AGENT_OPS_PORT`/`--port`, refuse to run against port 4777 unless `--real` is passed, and `projects` writes only into a log dir given by `--log-dir` (it generates dated JSONL there and does not post).
- New tests `test/v3-server.js` (approval safety: no answer = `{}`, no/wrong token = 403, server stopped = nothing; digest identical after restart; history/replay equals live at a recorded timestamp; replay does not change `/api/state` or alert counts; pin survives pruning; project totals = sum of sessions; privacy search for planted prompt text, result text and deny note in `log/`, `log/summary/`, `log/pinned/` finds nothing; size check) and `test/v3-page.js` if the PAGE's output can be tested without a browser.
