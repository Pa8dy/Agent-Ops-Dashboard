# Building Agent Ops v2: working notes for a blog post

Written 5 Dec 2026 from the build session. Facts below come from the session itself. Where something was not verified, it says so.

## The one-line version

Agent Ops is a small local dashboard that shows what your Claude Code agents are doing. In one session, from a written spec and five design mock-ups, Claude built version 2: nine new features, a theme system with five themes, a Theme Lab, and test suites. It uses no dependencies, no build step and no tokens.

## What Agent Ops is

- A Node server (about 1,500 lines after v2) and a browser page. Claude Code hooks post events to the server on `127.0.0.1`; the page updates over server-sent events.
- Shows which agents are working, which main agents are waiting on subagents, which need you, git branch state, and account limits.
- Ground rules from the spec: zero tokens (no model calls), local only, no prompt or tool output in the log, no new dependencies, every feature switchable in `config.json`, reduced-motion respected.

## The inputs

1. **A feature spec** (`Agent Ops Feature Spec v2.md`): nine features, shared foundations, six build phases, and a "done when" list for each feature.
2. **Five design images** in `art/`: the main dashboard, the timeline view, the subagent result drawer, the theme picker with Theme Lab, and two structural theme concepts (Glass and Bridge).
3. **The existing code**: a working v1 of about 70 KB across `server.js` and `index.html`.
4. One instruction: "read the spec, look in the art folder for design, build it."

## The nine features

| # | Feature | What it does |
| --- | --- | --- |
| 1 | Timeline view | Swimlanes per agent: main lane coloured by state, a bar per subagent, tool ticks, turn lines, a time-range selector |
| 2 | Tool trail | The last 8 tool calls on every agent card as small glyphs (R, E, W, B...), failures in red |
| 3 | Loop and stuck alerts | Seven rules (looping, repeating, churn, quiet, stuck, long wait, unanswered), an alerts strip, dismissible |
| 4 | Files per agent | "4 read · 2 edited" on each card, a popover listing files, hover a file to highlight the agents that touched it |
| 5 | Browser notifications | Opt-in desktop notifications for needs-you, turn finished or failed, alerts and limit warnings, with no repeats on refresh |
| 6 | Cost by agent type | A table of runs, time, tokens, estimated cost and fail rate per agent type, today or 7 days |
| 7 | Subagent result drawer | Click a subagent to see the brief it was given and the result it returned, read from the transcript on demand and never stored |
| 8 | Themes | A theme is a folder: colours, CSS, replaceable HTML templates and assets. Zip install and export, a Theme Lab, a checker, and a prompt so another agent can make themes |
| 9 | Model on every agent | A model badge per agent, dashed when expected and solid once the transcript confirms it |

## How the work was organised

The task was too large and too interconnected to do in one pass, so the approach was:

- **An assurance level was chosen up front** (standard, with extra negative tests on the three security-sensitive pieces: the zip installer, the transcript path check, and the theme sanitiser).
- **One contract file first.** Before any code, a single `docs/build-contract.md` defined the interface between server and page: the snapshot shape, the detail and agent endpoints, alert and notice formats, file ownership, the CSP, and the origin rules.
- **Two builders in parallel**, each owning separate files. One built the server, the zip reader and the simulator. The other built the page, the template engine, the themes and the checker. Neither edited the other's files.
- **Verification by the lead**, who did not take either report on trust: re-ran the tests, looked at the running page, and compared it with the art.

Why this worked: the contract made the split clean. The server agent finished first and the page agent could then test against the real server.

## Design decisions worth writing about

- **Themes with no JavaScript.** A theme can restyle the page and replace its markup, but cannot run code. The template engine strips `<script>`, `on...` attributes and `javascript:` links, and a Content Security Policy only allows scripts from the dashboard itself. So a downloaded theme cannot send your data anywhere.
- **One template engine, two places.** The same ~150-line engine runs in the browser and in the Node theme checker, so a theme is validated by the exact code that will render it.
- **Zip handling without a package.** Node has no zip reader, so the project includes a small one built on `zlib`. It rejects `..`, absolute paths, symlinks, disallowed file types, encrypted entries, duplicate and case-colliding names, bad CRCs and zip bombs. Output is deterministic, so exporting and re-installing a theme gives identical files.
- **Prompt text never touches the log.** The result drawer reads transcripts on demand, in memory, behind a single `safeTranscript()` function that only allows `.jsonl` files inside your `.claude` folder.
- **Alerts survive restarts without being logged as alerts.** Event-driven rules run inside the same `apply()` that `replay()` uses, so the picture rebuilds from the log. Dismissals are logged; time-based alerts are re-derived.
- **Re-rendering without losing your place.** The page patches slots instead of rebuilding everything, and animations are phase-locked to the clock so they don't jump.

## Results (what was actually run)

- Server tests: 93 of 93 passing, repeated four times in a row after a flaky-test fix.
- Page and theme tests: 27 of 27. All five themes pass the theme checker.
- Server-agent checks: six simulator scenarios, a restart-equality check, a privacy grep of the log, a snapshot of 72.7 KB with 10 busy sessions (budget 100 KB), and zip attacks all refused (traversal, absolute path, symlink, a `.js` file, oversized, bad CRC, a script tag in a template).
- A crafted transcript path outside `.claude` returned 403.
- In a browser: the Neon dashboard, timeline, result drawer and Glass Theme Lab were compared with the art by eye. The loop scenario raised LOOPING on the third failure and cleared on success.

## Honest limits (good for a blog post, not a victory lap)

- The redraw time was 16.6 ms live and 25 ms on the heavy sample, against a 16 ms target.
- Daylight, High Contrast, narrow width, zip install from the picker, and notification sound/favicon/tab-title were not exercised in a browser.
- The result drawer has not been tried with a real transcript; the simulator has none.
- A Windows symlink test could not be run on the machine used.
- The art comparison was by eye, not a pixel diff, and the spec's "Neon before and after matches by screenshot" check was not done.
- The Spec Kit tool was not installed and was not used.

## Things that went wrong (the useful part)

- **A flaky test.** Two time-based alert tests asserted before the server's 4-second tick had run, so they failed about one run in three. The fix was to wait one tick, not to loosen the assertion.
- **Out-of-order logging.** The old code appended to the log asynchronously, which could reorder lines and break trail replay. It now writes synchronously.
- **Fake data in the real log.** Two simulator runs were pointed at the user's live dashboard by mistake, because the test port was not set. 80 fake lines went into the real daily log. They were removed (with a backup kept) and the mistake was reported straight away. Lesson now in the README: the simulator posts to the port in `config.json` unless `AGENT_OPS_PORT` is set.
- **A leftover test server** from the page agent was found still running and was stopped.

## Follow-up fixes after the first build

Feedback from using it, each fixed in a few minutes:

1. **The result drawer flickered every second.** Its text includes live timers, so it was rebuilt every second and replayed its slide-in each time. Fix: animate only on first open, and keep the scroll position.
2. **An idle dashboard still looked busy.** The packet animation and ticking "running" timers continued on quiet agents. Fix: motion and ticking timers only for agents that are genuinely active; quiet agents show a fixed "quiet since" time. On the server, a finished turn now closes its foreground subagents.
3. **The live feed pushed other panels off-screen.** It moved out of the sidebar into a FEED button in the header, then, on request, became a flyout from the right edge like the result drawer.

## Numbers to quote carefully

- Server tests 93, page tests 27, themes 5, features 9. Snapshot 72.7 KB at 10 sessions. These are from real runs.
- Token and duration figures for the two builders exist in the session but are not summarised here; do not quote a total cost or time without checking.

## Suggested angles

- "A spec, five pictures and a contract file: how I split a big build between two agents."
- "Letting people theme a dashboard without letting a theme run code."
- "What the verification step caught that the builders did not."
- "The mistake I made while testing, and how I fixed it."

## Where things are

- Spec: `Agent Ops Feature Spec v2.md`; art: `art/`
- Server/page interface: `docs/build-contract.md`
- Theme docs: `THEMES.md`, `THEME-CONTRACT.md`, `THEME-PROMPT.md`
- Tests: `node test/run.js` (server), `node test/page.js` (page and themes)
- Pre-build backup: `backup-2026-12-05-pre-v2/`

## v3 Phase 0: spikes (SERVER builder)

### Spike 1: does the terminal prompt show while a PermissionRequest hook is waiting?

**Result: to be verified by the user.** I cannot run an interactive Claude Code session, so nothing here is a finding. The probe is `spike/permission-probe.js`.

Steps (Windows, about 5 minutes):

1. In a terminal: `node spike/permission-probe.js 25 none 4778` (hold 25 s, then answer `{}`). It logs a timestamp when the request arrives and when it answers. It never logs the command.
2. Add this to the `hooks` of a throwaway project's `.claude/settings.local.json` (not your global settings), so only that project is affected:
   `"PermissionRequest": [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4778/permission", "timeout": 60 }] }]`
3. In that project start `claude` and ask for something that needs approval, for example "run `git status`" with Bash not pre-approved.
4. Watch the terminal for the 25 seconds and write down:
   - **A.** Does the normal Allow/Deny prompt appear immediately, while the probe is still holding? Or only after the probe answers?
   - **B.** If it appears at once, answer it in the terminal before the 25 s end. Does the probe log "client closed the connection" (hook cancelled) or keep holding?
   - **C.** After the probe answers `{}` (mode `none`), does the prompt show normally (if it had not shown before)?
5. Repeat with `node spike/permission-probe.js 5 allow` and `... 5 deny` to confirm the answers are honoured, and once with the probe stopped (connection refused) to confirm Claude Code then behaves as normal.
6. Decision rule: prompt only after the hook returns means keep `permissionHoldSeconds` at 20 or lower; prompt shows together with the hook means it can be raised towards 50.

Server side, already built for either outcome: the hold is `permissionHoldSeconds` (5 to 50, default 20), a closed hook connection marks the request "answered in terminal", and any later tool event for that agent releases it with `{}`.

### Spike 2: Codex on this machine (checked, not assumed)

- `codex --version` gives `codex-cli 0.174.0`. `~/.codex` has `config.toml`, `sessions/<year>/<month>/<day>/rollout-*.jsonl`, `archived_sessions`, `session_index.jsonl`, several `.sqlite` files. There is no `~/.codex/hooks.json` yet. `config.toml` already holds a `[hooks.state]` table with `trusted_hash` entries for plugin hooks, which shows hooks are trusted per hook by hash.
- Not run: a real Codex session with a Node command hook on Windows. **To be verified by the user:** install `codex-hooks-snippet.json`, trust it with `/hooks`, run one prompt, and check that the card appears.

Hook documentation (https://learn.chatgpt.com/docs/hooks, fetched):

- Events: `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`, `PostCompact`, `UserPromptSubmit`, `SubagentStop`, `Stop`, `PreModelRequest`, `PostModelRequest`, `SessionStart`, `SubagentStart`, `SessionEnd`, `Interrupt`. There is no `StopFailure`, `PostToolUseFailure` or `Notification`.
- Common stdin fields: `session_id`, `transcript_path` (string or null), `cwd`, `hook_event_name`, `model`. `turn_id` on turn events, `permission_mode` on most.
- Per event: `SessionStart.source` (startup, resume, clear, compact, fork); `SessionEnd.reason`; `SubagentStart/Stop` add `agent_id`, `agent_type` (stop also `agent_transcript_path`, `last_assistant_message`); `PreToolUse/PostToolUse` add `tool_name`, `tool_use_id`, `tool_input` (post adds `tool_response`); `PermissionRequest` adds `tool_name`, `tool_input` (with `description`); `UserPromptSubmit.prompt` (the server never keeps it); `PostModelRequest` adds `status`, `error`, `token_usage`.
- Tool names: the shell tool reports as `Bash` with `tool_input.command` (string); `apply_patch` reports `tool_name: "apply_patch"` with the patch text in `tool_input.command`; MCP tools are `mcp__server__tool`. Matchers for `apply_patch` may be `Edit` or `Write`.
- PermissionRequest output is the same JSON as Claude Code's. `updatedInput`, `updatedPermissions` and `interrupt` fail closed. If no hook decides, the normal prompt shows. Any deny wins.
- Config: `~/.codex/hooks.json` (or `$CODEX_HOME`), project `.codex/hooks.json`, or `[hooks]` in `config.toml`. Command hooks `{type:"command", command, timeout, commandWindows?}`; `matcher` is a regex. Default timeout 600 s (SessionEnd and Interrupt: 1 s, max 3). Hooks must be trusted once by hash with `/hooks`; `--dangerously-bypass-hook-trust` skips it.

Rollout file format (field names only, from the local files; no message text was read or stored). Each line is `{timestamp, ordinal, type, payload, metadata?}`:

- `session_meta`: payload has `id`, `session_id`, `timestamp`, `cwd`, `cli_version`, `originator`, `source`, `model_provider`.
- `turn_context`: payload has `turn_id`, `cwd`, `model`, `approval_policy`, `effort`, `collaboration_mode`.
- `event_msg` with `payload.type`: `task_started` (`turn_id`, `started_at`), `task_complete` (`turn_id`, `duration_ms`), `token_count`, `thread_settings_applied`, `item_completed`.
- `event_msg/token_count`: `payload.info.total_token_usage` and `last_token_usage`, each `{input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens, total_tokens}`, plus `info.model_context_window`. **Totals are cumulative**, so the server keeps the latest one.
- `event_msg/token_count.payload.rate_limits`: `{limit_id, primary:{used_percent, window_minutes, resets_at}, secondary:{...}, credits, plan_type, rate_limit_reached_type}`. Seen values: `primary.window_minutes` 300 (5 hour) and `secondary.window_minutes` 10080 (weekly); `resets_at` is in seconds. So Codex limits are available; the server shows them as `limits.codex`.
- `token_usage_record` (per response: `usage`, `turn_token_usage`, `thread_token_usage`) and `response_item` (types `message`, `function_call`, `custom_tool_call`, `*_output`, `reasoning`) exist too; they are not read.
- Tool names seen in rollouts: `exec` (custom tool, string input) and `wait`. Hook payloads use `Bash` / `apply_patch` per the docs, so `CODEX_MAP` knows both sets.

### What the server does with it

- `CODEX_MAP` in `server.js` is the single table. Shell names map to `Bash`, `apply_patch` to one `Edit` per file in the patch, `Interrupt` to `Stop`, model/compaction events are dropped, anything else keeps its own name.
- `safeTranscript()` also accepts `.jsonl` inside `AGENT_OPS_CODEX_DIR` (default `~/.codex`) when `codex` and `codexTranscripts` are on. `readCodexUsage()` reads only `turn_context.model`, the latest `total_token_usage` and `rate_limits`.
- Not verified against a live session: the exact `tool_input` of a real `apply_patch` permission request, and whether `transcript_path` is filled for Codex hooks.
