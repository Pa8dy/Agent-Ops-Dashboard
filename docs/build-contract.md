# Agent Ops v2: build contract (server <-> page)

Single source of truth for the interface between `server.js` and the page. Spec: `Agent Ops Feature Spec v2.md`. Art: `art/*.png`.
Plain Node 18+, no dependencies, no build step. Server binds 127.0.0.1 only.

## File ownership

| Owner | Files |
| --- | --- |
| SERVER agent | `server.js`, `zip.js`, `simulate.js`, `config.json`, `hooks-snippet.json` (only if events change), `test/*.js` (server tests) |
| PAGE agent | `index.html`, `theme-lab.html`, `web/**` (`ui.js`, `template.js`, `contract.json`, fonts), `themes/**` (neon, daylight, high-contrast, glass, bridge), `theme-check.js`, `THEMES.md`, `THEME-CONTRACT.md`, `THEME-PROMPT.md` |
| LEAD (me) | `README.md`, `docs/`, final verification |

Neither agent edits the other's files. If you need a change in the other side's file, state it in your final report.

## Static serving (SERVER)

- `GET /` and `/index.html` -> `ROOT/index.html`. `GET /theme-lab` -> `ROOT/theme-lab.html`.
- `GET /web/<path>` -> `ROOT/web/<path>`; `GET /themes/<id>/<path>` -> `ROOT/themes/<id>/<path>`. Both resolve with `path.resolve` and must stay inside their base, reject `..`, NUL, backslash tricks, folders starting with `_` under `/themes/`. Extension allow-list: json css html md svg png jpg webp woff2 woff wav mp3 ogg js (js only under `/web/`). Correct Content-Type. `Cache-Control: no-store`.
- Every HTML response carries: `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` plus `X-Content-Type-Options: nosniff`. So the pages use NO inline `<script>`; all JS is in `/web/*.js`. Inline `style=""` attributes are allowed.
- Existing host check (Host header must be 127.0.0.1/localhost) applies to everything.
- Origin rule: `/hook` and `/statusline` refuse any request with an Origin header (unchanged). Browser-facing POSTs (`/api/alerts/dismiss`, `/api/themes/install`) require `Origin` to be exactly `http://127.0.0.1:<port>` or `http://localhost:<port>`, else 403.

## Config (server `cfg` defaults; all in `config.json`)

`timeline:true, timelineDefault:"tree", toolTrail:true, toolTrailLength:8, alerts:{repeatFail:3,repeatCall:5,churn:6,windowMinutes:10,waitAlertMinutes:10,askAlertMinutes:2} (or false), filesPerAgent:true, notifications:true, notifyTurnSeconds:60, agentTypes:true, retentionDays:7, resultPanel:true, themes:true, defaultTheme:"neon", modelBadges:true, modelNames:{}`.
`quietSeconds` stays (45). Snapshot exposes `cfg` (see below) so the page can hide disabled features.

## Snapshot (SSE `data:` default event, and `GET /api/state`)

Existing fields unchanged, plus:

```
cfg: { timeline, timelineDefault, toolTrail, toolTrailLength, alerts:boolean, filesPerAgent, notifications, notifyTurnSeconds, agentTypes, resultPanel, themes, defaultTheme, modelBadges, quietSeconds }
alerts: [ Alert ]            // active, not dismissed, newest first
```

`Alert = { key, sid, agent:"main"|<agentId>, who:<display name e.g. "test-runner" or "main">, rule:"looping"|"repeating"|"churn"|"quiet"|"stuck"|"longwait"|"unanswered", label:"LOOPING: npm test failed 3 times", ts, since }`
`label` is the full human text from the spec table (e.g. `QUIET for 1m 10s` is recomputed each snapshot for time based rules).

Per session view gains: `rev` (int, increments on every applied event for that session), `main: AgentLive` and each sub in `subs` becomes `{...existing, ...AgentLive, callTs, returnTs}`.

```
AgentLive = {
  trail: [ {id, ts, tool, text, state:"running"|"ok"|"failed"|"unknown", dur:ms|null} ]   // last cfg.toolTrailLength, oldest first (newest on the right)
  files: { read:int, edited:int, searched:int }
  model: "Opus"|"Sonnet"|"Haiku"|<Capitalised first token>|"",  modelFull: "claude-opus-4-7"|"",
  modelSource: "confirmed"|"expected"|"inherited"|"",
  effort: "high"|""                      // main only; subs ""
}
```
`text` is the existing `summary()` string ("Bash · npm test"). Trail glyph letter is chosen by the PAGE from `tool` (spec table).
Main: existing `model`/`effort` fields stay for compatibility, `main.model` etc. carry the short name. Main `modelChanges: [{ts, from, to}]` (short names, last 20) is on the session view.
`turnStarts`: not in snapshot (detail only).
Snapshot size budget: 10 sessions < 100 KB.

## Detail endpoint (SERVER)

`GET /api/session/:id/detail` -> 404 `{}` if unknown. Never contains prompt/output text.

```
{ id, rev, now,
  turnStarts: [ {turn:1, ts} ... ],
  segments: [ {state:"work"|"wait"|"ask"|"idle"|"ended", start, end:0|ts} ],   // main lane, cap 500, end 0 = still open
  modelChanges: [ {ts, from, to} ],
  main: { trail:[<=50 entries as above], files:[ {path, rel, read, edit, search, last} ], model fields },
  subs: { <agentId>: { id,type,desc,bg,status,turn,startTs,endTs,callTs,returnTs, trail:[<=50], files:[...], model fields, tokens, cost } } }
```
`rel` is `tail2(path)`; `path` is the full path (needed for file highlight matching); files sorted edited first then by `last` desc.

## Alerts (SERVER)

Rules and thresholds exactly as spec feature 3. Event-driven rules (looping, repeating, churn) evaluate inside `apply()` so `replay()` reproduces them; clearing (same tool+target succeeds, new turn / `UserPromptSubmit`, dismiss) also happens in `apply()`. Time-based rules (quiet, stuck, longwait, unanswered) evaluate in `tick()` (every 4 s) and are re-derived, not logged. Alert key = `sid|agent|rule|target`. Dismiss: `POST /api/alerts/dismiss` body `{key}` -> 200 `{ok:true}`; recorded in the day log as `{internal:"dismiss", key, ts}`, replay honours it. When an alert clears, its dismissal clears too. Each newly raised alert also adds a feed line and a notice (kind `alert`). `alerts:false` disables everything.

## Notices (notifications, SERVER -> page)

SSE named event: `event: notice`, `id: <int>`, `data: {id, ts, kind:"ask"|"done"|"fail"|"alert"|"limit"|"subdone", sid, name, title, body}`. ids strictly increasing across restarts (`Date.now()*1000 + counter`). Not replayed to new connections (only live). Sources: ask = PermissionRequest or permission Notification; done = Stop when turn longer than `notifyTurnSeconds`; fail = StopFailure; alert = new alert; limit = 5h or weekly crossing 80 then 95 (once each per window); subdone = SubagentStop. Server always emits; the page applies the user's switches. Replay never emits notices.

## Theme events and APIs (SERVER)

- `event: theme` (SSE), `data: {id, change:"added"|"changed"|"removed"}` when a theme folder changes. Watch `themes/` with `fs.watch` (recursive on Windows) plus a 2 s poll fallback comparing mtimes; debounce.
- `GET /api/themes` -> `[ {id, name, author, version, contract, mode, builtin:boolean, swatches:[bg,work,wait,done], layout:boolean (has templates/layout.html or replaces any template), tags:["low-contrast","contract-mismatch"], warnings:[string], error:string|"" } ]`. Built-ins: neon, daylight, high-contrast. Uses `require('./theme-check').checkTheme(dir)` (PAGE agent owns it) -> `{ok, errors:[string], warnings:[string], tags:[string], meta:{name,author,version,contract,mode,swatches,hasTemplates}}`; cache by folder mtime. Folders starting with `_` and non-directories are ignored. A theme that fails the check is listed with `error` set and is not applied by the page.
- `POST /api/themes/install?force=1`: body = raw zip bytes (`Content-Type: application/zip`, cap 25 MB). Exact-origin check. All rules from spec "Installing and sharing themes as zip files": layout, path checks, file type allow-list, size limits (20 MB unpacked, 500 files, 5 MB/file), `checkTheme` on a staging folder BEFORE anything lands in `themes/<id>/`; id must match `^[a-z0-9][a-z0-9-]{0,31}$`. `theme.json` has no `id` key: the folder name is the id. For zips, id = the single top-level folder name if there is one, else the slug of `theme.json` `name`. Pass -> move zip to `themes/_installed/`, unpack to `themes/<id>/`. Fail -> zip to `themes/_rejected/<name>.zip` + `<name>.txt` report, nothing unpacked. Existing id: higher `version` replaces (old folder moved to `themes/_backup/<id>-v<old>/`); same or lower is rejected with `{needsConfirm:true}` unless `force=1`. Response always JSON: `{ok:boolean, id?, version?, replaced?:boolean, needsConfirm?:boolean, report:[string]}`; never 5xx for bad input. A `.zip` dropped in `themes/` is processed by the same function within 2 s (poll). Built-in themes (neon, daylight, high-contrast) cannot be replaced by install.
- `GET /api/themes/:id/export` -> `application/zip`, `Content-Disposition: attachment; filename="<id>-v<version>.zip"`, zip has a single top-level folder `<id>/`. Round trip (export then install on a clean tree) yields identical files.
- `zip.js` exports `readZip(buffer, limits) -> [{name, data}]` (throws Error with a clear message on traversal, links, bad types, zip bombs, encrypted, unsupported compression; stored + deflate only; validates CRCs and declared sizes against actual) and `writeZip([{name,data}]) -> Buffer`. Deterministic output (fixed timestamps).

## Transcript-backed endpoints (SERVER)

- All transcript reads go through ONE function `safeTranscript(p)` that realpath-resolves and requires the file be inside `<home>/.claude/` (`process.env.AGENT_OPS_CLAUDE_DIR` may override the base for tests) and end `.jsonl`. Anything else -> refused. `refreshUsage` path derivation also uses it.
- `GET /api/agent/:session/:agent` (`:agent` = `main` or an agent id) -> `{state:"running"|"done"|"unknown", type, desc, turn, startTs, endTs, tokens, cost, model fields, brief:string|null, result:string|null, truncated:boolean, notes:[string]}` or `{error:"..."}` with 4xx/403 for refused paths. Brief = prompt passed to the Agent tool (first user message in the subagent transcript); result = last assistant text message; for main: no brief, result = latest assistant text in the current turn. Text capped 20 000 chars. Defensive parsing; missing -> null + a note. `Cache-Control: no-store`. Never logged, never in snapshot.
- Model per agent: `readUsage` additionally keeps the latest `message.model` per transcript. Sources/priority per spec feature 9. `slim()` additionally keeps `tool_input.model`. Agent definition lookup: `.claude/agents/<type>.md` in session cwd then `<home>/.claude/agents/`, parse only the `model:` front-matter value, cache by mtime.

## Agent types (SERVER)

Summary lines in the day log: `{internal:"agentsummary", ts, day(start day), sid, agent:"main"|id, type, model, start, end, in,out,cr,cw, cost, tools, fails}` written 30 s after a subagent transcript stops growing (post SubagentStop), and at Stop for main (per turn: deltas since last summary). `apply()` ignores `internal` lines, `replay()` loads summaries into `agentDays[day]`. A subagent finishing after midnight counts on its start day. `GET /api/agent-types?range=today|week` -> `{range, rows:[{type, model, runs, avgMs, totalMs, tokens, cost, failRate, share}], total:{cost,tokens}, note}` sorted by cost desc; `main` row type `"main"`. Rows are per (type, model) pair. Also include the same under snapshot key `agentTypes` for range today only, to keep the panel live: `{rows,total}`.

## Simulator

`node simulate.js [scenario]`: default = existing demo; scenarios `parallel, loop, background, longwait, permission, churn` per spec; `loop` must raise LOOPING on the 3rd failure then clear on success. `simulate.js` may accept `--fast` to shorten waits (longwait must not really wait 10 min: with `--fast` it posts events with a `ts` override honoured only when `process.env.AGENT_OPS_ALLOW_TS=1` is set on the server for tests).

## Page (PAGE agent) responsibilities summary

Renderer rebuilt around view models + templates + slots + stable class names (`data-state`, `data-kind`, CSS vars `--progress`, `--age`); Neon templates in `themes/neon/templates/*.html`, `theme.json`, `theme.css`; bundled fonts in `themes/neon/assets/` (try to fetch woff2 from jsdelivr @fontsource; if offline, fall back to system fonts and say so). Features 1, 2, 3, 4, 5, 6, 7, 8, 9 UI per spec and `art/`. Page settings in localStorage with try/catch. Theme application never drops the SSE connection or view state. Theme Lab at `theme-lab.html`. Everything respects `prefers-reduced-motion`.

## Testing hooks

Server tests: `node test/run.js` (plain `assert`, no framework) covering zip rejections, `safeTranscript` refusal, alert rules, trail pairing, privacy (no prompt text in log), replay equality. Page: `node test/page.js` covering template engine (escape, each, if, partials, script stripping) and theme-check, owned by PAGE agent in `test/page.js`.
