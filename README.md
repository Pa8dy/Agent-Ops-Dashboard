# Agent Ops

A local, browser-based dashboard showing what your Claude Code agents are doing: which are working,
which main agents are waiting on subagents, which need you, what branch each session is on, and how
close you are to your account limits. It uses no tokens. Claude Code posts hook events and status line
data to a small server on this machine, and the browser page updates within a second.

New here? Follow the step-by-step guide in [`docs/HOW-TO.md`](docs/HOW-TO.md).

## Run it

1. Double-click `start.cmd` (or run `node server.js` in this folder). Needs Node.js 18 or later.
2. The dashboard opens at http://127.0.0.1:4777. Leave the server window open.
3. To see it working without Claude Code, start a **test** server on another port (`set AGENT_OPS_PORT=4790` then `node server.js`)
   and run `node simulate.js --port 4790` in a second window. It also builds two throwaway git repos in your temp folder so the
   branch panel has something to show. The simulator refuses port 4777 (your real dashboard) unless you add `--real`, so fake
   data cannot land in your real log by accident.

After updating any file, stop the server (Ctrl+C) and start it again.

## Connect Claude Code (one-off)

### 1. Hooks

Merge the contents of `hooks-snippet.json` into `%USERPROFILE%\.claude\settings.json`
(`~/.claude/settings.json` on macOS and Linux).
If that file has no `"hooks"` key, add the whole `"hooks"` block. If it already has one, add each
event entry alongside what is there. Back the file up first. New Claude Code sessions will report;
sessions that were already open need restarting.

### 2. Status line (for the 5-hour and weekly limits, and context use)

Claude Code passes your limit usage to a status line command. `statusline.js` forwards a copy to the
dashboard and prints a short line such as `5h 42%  7d 18%  ctx 31%`.

- Open `%USERPROFILE%\.claude\settings.json` and look for a `"statusLine"` key.
- **If there is none:** add the block from `statusline-snippet.json`. Replace `<path-to-agent-ops>`
  inside it with the full path to this folder.
- **If you already have one:** copy its `"command"` value into `config.json` as `"statuslineChain"`
  (create the key), then replace the `"statusLine"` block with the one from `statusline-snippet.json`.
  Your own status line keeps showing exactly as before, and the dashboard still gets its copy.

The limit figures appear after a session's first request, and refresh while Claude Code is in use.
If you see nothing, your plan may not supply these fields to the status line.

### 3. Pull requests (optional)

Install the GitHub CLI (`gh`) and run `gh auth login` once. The dashboard then shows the pull request
for each branch: number, state, checks and review status. Without `gh` everything else still works.
To turn it off, set `"pullRequests": false` in `config.json`.

## What it shows

- **Limits:** the 5-hour and weekly bars, with a marker for how much of the window has passed and a
  pace projection from your recent burn rate.
- **Agent lineage:** every subagent stays linked to the main agent that launched it until the session ends. The current turn shows as the live tree; earlier turns collapse into a rail underneath, one row per turn.
- **Per session:** branch, uncommitted changes, unpushed commits, time since last commit, stash,
  pull request, test/build/lint badges, context use.
- **Repositories & branches:** every branch in use, which agents are on it, and idle worktrees.
- **File collision:** raised when two agents or sessions edit the same file within a few minutes.
- **Today:** tool calls, failures, permission prompts and your average reply time, how long main agents
  spent waiting on subagents, and the most edited files.

## Files

- `server.js`: the server. Listens on localhost only.
- `codemap.js`: builds the Code map (file list, line counts and what loads what), loaded by the server the first time the screen opens.
- `index.html` and `web/`: the dashboard page and its scripts.
- `themes/`: one folder per theme. See `THEMES.md`, `THEME-CONTRACT.md` and `THEME-PROMPT.md` to make your own.
- `theme-lab.html`: preview a theme with sample data, at `/theme-lab`.
- `theme-check.js`: checks a theme against the contract (`node theme-check.js <theme>`).
- `zip.js`: installs and exports themes as zip files.
- `statusline.js` and `statusline-snippet.json`: the status line command and its settings block.
- `hooks-snippet.json`: the Claude Code hooks block.
- `codex-hook.js` and `codex-hooks-snippet.json`: the same for Codex.
- `config.json`: settings (see below).
- `simulate.js`: sends demo events.
- `start.cmd`: starts the server and opens the page on Windows.
- `test/`: the tests (see "Tests" below).
- `docs/`: the step-by-step guide (`HOW-TO.md`), the changelog, the build contracts and build notes.
- `art/`: design pictures used while building the dashboard.
- `.github/workflows/tests.yml`: runs the tests on GitHub for every pull request.
- `log/`: created when the server runs. One small file per day, pruned automatically. Holds tool names and targets, never prompt text or tool output.
- `limits-cache.json`: created when the server runs. The last limit reading, so it shows after a restart.

## config.json keys

`port`, `retentionDays`, `quietSeconds`, `prices`, `cacheReadFactor`, `cacheWriteFactor` as before, plus:

- `gitRefreshSeconds` (default 6): how often git is read for an active session.
- `pullRequests` (default true) and `prRefreshSeconds` (default 120).
- `collisionMinutes` (default 5): the window for the file collision warning.
- `statuslineChain` (default none): an existing status line command to keep running.
- `maxSubsPerSession` (default 60): how many subagents a session keeps on screen before the oldest finished ones drop off.
- `endedKeepMinutes` (default 10): how long a session that has ended stays on screen, with its full agent history.

## Notes

- Git is read-only (`status`, `log`, `stash list`, `worktree list`) with no network. Only `gh` talks to GitHub.
- Token and cost figures are best guesses read from the session transcript files.
- "Waiting on agents" means the main agent has called the Agent tool and it has not returned yet,
  cross-checked against subagent start and stop events. Background subagents do not count as waiting.
- Test, build and lint badges are inferred from Bash commands such as `npm test`, `npm run build` and
  `eslint`. A pass or fail comes from whether the command succeeded. If one command runs several of
  these together, all of them get the same result.
- Uncommitted time counts from when the dashboard first saw the changes, and resets when the server restarts.
- Fonts are bundled with the themes, so the page works without internet access.

## What's new in v2

Interface between server and page: `docs/build-contract.md`.

- **Timeline view** (TREE / TIMELINE switch on each session): swimlanes, tool ticks, turn lines, time range.
- **Tool trail** on every agent card, **loop and stuck alerts** (strip at the top, dismissible), **files per agent** (click the count), **model badge** on every agent (dashed = expected, solid = confirmed).
- **Notifications:** press NOTIFY in the header, then choose triggers in the settings popover. Only works while the page is open.
- **Agent types** panel (today / 7 days) and the **result drawer** (click a subagent or MAIN). Brief and result are read from your transcript on demand and never stored.
- **Themes:** THEME menu in the header, Install (.zip), Export, Theme Lab at `/theme-lab`. Included: Neon, Daylight, High Contrast, Glass, Bridge, Outpost, Fluent, Fluent Dark, Constellation (opens on the live map), Vitals (each session as a patient chart with a heartbeat line of tool calls) and Today (a calm light board of Needs you, Working and Done, with a greeting and an Up next queue of permission prompts). To make one, see `THEMES.md`, `THEME-CONTRACT.md` and `THEME-PROMPT.md`; check with `node theme-check.js <id>`.
- **Simulator:** `node simulate.js parallel|loop|background|longwait|permission|churn --port 4790` (add `--fast` for the long waits). From v3 it will not post to port 4777 unless you add `--real`.
- **Tests:** `node test/run.js` (server) and `node test/page.js` (page and themes). They use temp folders and ports.
- New `config.json` keys: `timeline`, `timelineDefault`, `toolTrail`, `toolTrailLength`, `alerts`, `filesPerAgent`, `notifications`, `notifyTurnSeconds`, `agentTypes`, `retentionDays` (now 7), `resultPanel`, `themes`, `defaultTheme`, `modelBadges`, `modelNames`.
- Fonts are bundled with each theme that needs them. Their licences are in the theme's `assets` folder.

## What's new in v3

Interface between server, page and tools: `docs/build-contract-v3.md`.
Until now the dashboard only watched. v3 can also answer a permission prompt for you, tell you what happened while you were away, keep the past, and cover Codex as well as Claude Code. Every feature can be switched off in `config.json`.

1. **Approve permission prompts.** When an agent asks to run a command or edit a file, the session card shows what it wants (the full command, or a short diff for an edit) with ALLOW, DENY and LET ME ANSWER IN THE TERMINAL. You can type a note with DENY ("use the test database") and the agent sees it. Several prompts queue up, and `A`, `D` and `T` answer the first one. Nothing is ever approved by default: if you do not answer within `permissionHoldSeconds`, or the dashboard is closed or not running, Claude Code shows its normal prompt in the terminal. Allow means "this once"; no permanent rules are added.
2. **While you were away.** When you come back after `awayMinutes` of not looking, a card lists what needs you, what finished (with test, build and lint results), what went wrong, git commits, and spend. The DIGEST button reopens it for any range. It is built from the log, so it gives the same answer after a restart.
3. **History and replay.** The HISTORY screen lists every session in the log with filters (project, source, day, failures, alerts) and a search box (name, folder, files touched). Open one to play it back on the normal tree and timeline with a scrubber (1x to 600x). A session that failed opens at its last two minutes. PIN keeps a session beyond the 7-day log. Replaying never touches the live screen, notifications or alerts.
4. **Ambient mode.** A full-screen view for a second monitor: one big tile per active session, the two limit rings, clock and spend. It stays calm until something needs you, then a permission request takes over the screen with ALLOW and DENY. Press `F` or the AMBIENT button; `Esc` leaves.
5. **Codex.** Codex CLI sessions show next to Claude Code ones (badges CC and CX), with the same cards, history and approval. See "Codex setup" below.
6. **Constellation.** A live star map of your agents. Each session is a cluster with its current subagents in orbit, lines that flow while they work, and particles for recent tool calls. Click an agent to inspect it (model, branch, context or token share, recent calls, brief, trail), with the last hour of tool calls underneath and a table of calls in flight. It works in every theme; the Constellation theme restyles the whole app in the same look and opens on the map. Switch it off with `"constellation": false`.
7. **Projects.** The PROJECTS screen shows time and cost per repository for today, 7 days, 30 days or everything kept. *Active time* counts parallel sessions once; *agent time* adds them up (two sessions working 10 minutes together are 10 minutes active and 20 minutes of agent time). It also shows your time (waiting on you), failure rate, subagent share, commits, a sparkline per row and a CSV export. Daily summaries in `log/summary/` keep the totals for `summaryDays` (400), long after the 7-day event log is pruned.

The page keeps the screen in the address (`#constellation`, `#history`, `#projects`, `#ambient`), so refresh and bookmarks work. Fake data and real data never mix: see "Simulator" below.

### Set up the permission hook (Claude Code)

`hooks-snippet.json` now has a **second** `PermissionRequest` entry that posts to `/permission` with a 60 second timeout. The first entry stays: it only logs. When you merge the snippet into `%USERPROFILE%\.claude\settings.json`, keep both entries in the same `"PermissionRequest"` list:

```json
"PermissionRequest": [
  { "hooks": [ { "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 } ] },
  { "hooks": [ { "type": "http", "url": "http://127.0.0.1:4777/permission", "timeout": 60 } ] }
]
```

If you changed the port, change it in both. Open sessions need restarting. The dashboard only holds a request while a browser has it open; with no browser open, the hook answers at once and the terminal prompt appears as usual.

### Codex setup

Codex (tested against `codex-cli 0.174.0`) runs hooks as **commands**, not web addresses, so `codex-hook.js` sits in between. It reads the event Codex gives it, adds `"src": "codex"`, and posts it to this dashboard. For a permission prompt it waits for your answer and prints it for Codex. If the dashboard is not running, it prints nothing and exits at once, so Codex never slows down or shows an error.

1. Open `codex-hooks-snippet.json`. Check the path inside points to this folder (replace `<path-to-agent-ops>` with the full path to this folder). Use forward slashes and keep the quotes, because the folder name has a space.
2. Merge the `"hooks"` block into `%USERPROFILE%\.codex\hooks.json`. The file does not exist yet on most machines: create it, with the snippet as its whole content. (Codex also accepts hooks under `[hooks]` in `config.toml`; the JSON file uses the same layout as Claude Code's `settings.json`.) Back up anything that is already there.
3. Start Codex and type `/hooks`. New hooks are untrusted until you trust them once, and Codex does not run them before that. After you trust them, new sessions report to the dashboard.
4. Codex sessions appear within a second of the first prompt. Token counts and cost are read from the Codex session file on disk (`codexTranscripts`); prices for OpenAI models are a best guess in `config.json`.

What was checked on this machine: the hook file layout (event name, then a list of `{"hooks":[{"type":"command","command":...,"timeout":...}]}`) matches what other Codex plugins here use, Codex keeps its trust list in `~/.codex/config.toml` under `[hooks.state]`, and `codex-hook.js` runs from both `cmd` and PowerShell with the spaced path quoted this way. Not checked: a live Codex session with this hook (no hook was added to your real `~/.codex`). If Codex starts commands through a shell that strips the quotes, copy the folder to a path without spaces and update the snippet.

### New config.json keys

| Key | Default | What it does |
| --- | --- | --- |
| `permissionApproval` | true | Approve and deny from the dashboard (feature 1). |
| `permissionHoldSeconds` | 20 | How long a request waits for you before the terminal prompt appears (5 to 50). |
| `awayCard` | true | The "while you were away" card and DIGEST button. |
| `awayMinutes` | 10 | How long you must be away before the card shows. |
| `history` | true | The HISTORY screen and replay. |
| `pinnedSessions` | true | PIN, which keeps sessions beyond the log retention. |
| `ambient` | true | The AMBIENT screen. |
| `constellation` | true | The CONSTELLATION screen: a live map of sessions and their subagents. |
| `userName` | "" | The first name used in greetings (Today theme). Empty uses your account name. |
| `ambientDimMinutes` | 15 | Ambient dims after this long without activity. |
| `ambientNight` | ["22:00", "07:00"] | Night hours: darkest look, no sound. |
| `codex` | true | Accept Codex events. |
| `codexTranscripts` | true | Read token counts from Codex session files in `~/.codex`. |
| `projects` | true | The PROJECTS screen and daily summaries. |
| `summaryDays` | 400 | How many days of daily summaries to keep. |
| `projectNames` | {} | Rename or merge projects, for example `{ "C:/Code/my-app-v2": "My App" }`. Two folders with the same name become one project. |

A feature set to `false` is switched off: its address answers "not found" and it disappears from the page.

### Is it safe to let a web page approve things?

Only your own dashboard page can. The server makes a random token each time it starts and puts it in its own page. Every button that changes something (allow, deny, pin) sends that token, and the server also checks the address and origin. Another web page or program on this machine does not have the token and is refused. Allow or deny is written to the log (who answered, the decision, how long it took); the command, the diff and your deny note are held in memory only and never written down.

### Simulator (v3 scenarios)

All scenarios take `--port N` (or `AGENT_OPS_PORT`) and refuse port 4777 unless you add `--real`.

- `node simulate.js approve --port 4790`: two permission requests that wait. Press ALLOW or DENY on the dashboard (or wait) and the simulator prints what came back.
- `node simulate.js away --port 4790`: a burst of activity (one session finishes, one fails, one waits on you), then it prints the digest.
- `node simulate.js codex --port 4790`: Codex-shaped events piped through `codex-hook.js`, including a permission prompt and an edit to a file a Claude session is also editing, which raises the collision warning.
- `node simulate.js projects --log-dir <folder>`: writes six sessions across two repos over two days as dated log files into a throwaway folder (it does not post anything). Start a test server on it with `AGENT_OPS_LOG_DIR=<folder>` to see the HISTORY and PROJECTS screens filled. It refuses your real `log/` folder.

### Tests

- `node test/v3-server.js`: approval safety (no answer gives no decision, a missing or wrong token is refused, a stopped server does nothing), digest and project totals unchanged after a restart, replay equals the live view at a recorded time and does not change live state, pinned sessions survive pruning, project totals add up, parallel sessions give 10 minutes active and 20 agent, privacy (planted prompt, result, diff and deny note must not appear in `log/`, `log/summary/` or `log/pinned/`), and size limits. It uses a spare port and temp folders and takes about a minute because one test waits out the 20 second hold time.
- `node test/run.js` and `node test/page.js` are unchanged.

## Code map

The **CODE MAP** screen shows a repository as a map of its files, with what your agents are doing laid over it. Tile size is lines of code. Folders are tiles you click to open; small folders open in place, so a small repository shows its files straight away. Pick the repository from the REPO list: every folder a session has worked in is there, busiest first.

Layers (switch each on or off; the choice is remembered):

- **Live heat:** files being edited in the last 5 minutes glow in the working colour; files only read show in the waiting colour.
- **Trails:** a dashed line for each agent through the files it touched in the last 10 minutes, and a marker on the file it is on now.
- **Collisions:** a file two agents edited within `collisionMinutes` is lit amber.
- **Uncommitted:** a badge with lines added and removed (or NEW) from `git status` and `git diff`.
- **7-day hotspots:** a strip along the top of each tile, thicker for files agents edited most this week (from the day logs).
- **Test cover:** a strip along the bottom: green if a test file imports the file or names it, red if none does.

Click a file for its side panel: agents on it now, blast radius (every file that loads it, directly or through others), uncommitted lines, time since its last commit, the tests that cover it and its edits over the last 7 days. With nothing clicked, the panel picks a collision, else a file being edited, else this week's busiest file. Under it, **Hotspots** lists the files agents changed most this week and whether any test covers them.

How it is built, and what it costs: nothing in tokens. The server lists files with `git ls-files` (so `.gitignore` is respected; without git it walks the folder and skips `node_modules`, `dist`, `build` and similar), counts lines, and reads `import`, `require`, HTML `script`/`link`, CSS `@import` and Python `import`/`from` lines to work out what loads what. Only files that changed since the last scan are read again. Git is read-only. The page asks for live layers every 3 seconds while the screen is open.

**GitHub repositories (optional):** press **+ GITHUB REPO** and give `owner/name`. It is read through your signed-in `gh` (nothing is cloned): the file tree, sizes, and the files changed by the last 7 days of commits. Tile size is estimated from bytes, and there are no live agent layers, because agents work on a local copy. Added repositories are kept in `log/codemap-repos.json`.

Settings in `config.json`: `codeMap` (default true; false removes the screen and its addresses), `codeMapMaxFiles` (20000; larger repositories are capped), `codeMapRescanSeconds` (30). Simulator: `node simulate.js codemap --port 4790` builds a small demo repository with two agents editing the same file. Tests: `node test/codemap.js`.

## Tests

All tests are plain Node scripts with no dependencies. Each starts its own server on a spare port with temp folders, so it never touches your real log or port 4777.

| Command | What it covers | Time |
| --- | --- | --- |
| `node test/run.js` | server: hooks, sessions, alerts, themes install and export, notices | about 30 s |
| `node test/page.js` | page view model, timeline and themes against the contract | a few seconds |
| `node test/v3-server-core.js` | v3 server: approval, digest, history, projects, Codex | about 15 s |
| `node test/v3-server.js` | v3 safety and privacy (see "Tests" under v3 above) | about a minute |
| `node test/codemap.js` | Code map scan, layers and access rules | a few seconds |
| `node test/security.js` | theme rule bypasses, malformed hook input, malicious theme installs | about 10 s |

GitHub runs all six on every pull request and every push to `main` (`.github/workflows/tests.yml`, Node 18 and 22 on Linux and Windows). Not covered by any test: how the Claude Code terminal prompt behaves while the permission hook is waiting. That still needs one run by hand on a real session, as described in `docs/build-notes.md` (v3 Phase 0, Spike 1).

## Licence

MIT. See `LICENSE`. Bundled fonts keep their own licences, which are in each theme's `assets` folder.
