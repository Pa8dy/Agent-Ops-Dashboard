# Agent Ops changelog

All changes made on 5 December 2026, oldest first. Times are approximate (UK time) and come from file timestamps.
Where a change was made by a separate Claude session, it is described from the files and backups it left.

## 1. Subagents stay on screen until the session ends (about 08:20)

Problem: finished subagents vanished as soon as you sent the next prompt, so the link between the main
agent and its subagents was lost.

- `server.js`: a new prompt no longer deletes finished subagents. Each session counts its turns, and each
  subagent records the turn that launched it.
- `server.js`: a session keeps up to 60 subagents (`maxSubsPerSession`); after that the oldest finished ones drop off.
- `server.js`: an ended session stays on screen for 10 minutes instead of 2 (`endedKeepMinutes`).
- `index.html`: the current turn's subagents show in the live tree as before. Earlier turns collapse into an
  "Earlier this session" rail under the main agent, one row per turn, with tokens, cost and a chip per subagent.
  A background subagent still running from an earlier turn stays in the live tree.
- `index.html`: each session header shows its turn number.
- `README.md`: documented the lineage rail and the two new settings.
- Backup of the original files: `backup-2026-12-05/`.

## 2. Feature spec v2 (08:35 to 09:45)

Written as a Claude Doc, "Agent Ops: Feature Spec v2". A copy is in this folder as `Agent Ops Feature Spec v2.md`.

- Nine features: timeline view, tool trail on each card, loop and stuck alerts, files per agent, browser
  notifications, cost by agent type, subagent result panel, themes, and model badges on every agent.
- Themes can change structure as well as style: design values (`theme.json`), styles (`theme.css`),
  templates that replace parts of the page, and local assets. No JavaScript in themes.
- Themes install from a folder or a `.zip`, export as a `.zip`, and are checked by `theme-check.js` and the Theme Lab.
- `THEME-PROMPT.md`: a ready-to-paste brief for anyone's agent to build a compliant theme.
- Decisions recorded: log kept for 7 days, notification sound off by default, the result panel shows each
  subagent's brief and result (read from disk on demand, never stored).

## 3. Design mockups (09:45 to 09:54)

A Claude design canvas, "Agent Ops v2 Designs", with five artboards: the dashboard, the timeline view,
the result drawer, the theme picker with install and Theme Lab, and two structural theme concepts (Glass and Bridge).
PNG exports are in `art/` and `Agent Ops v2 Designs-png.zip`.

## 4. Version 2 build (about 09:57 to 10:26, separate session)

Backup of the files it replaced: `backup-2026-12-05-pre-v2/`.

Features added, as described in the spec:

- Timeline view with a TREE / TIMELINE switch on each session (`web/timeline.js`).
- Tool trail on every agent card, loop and stuck alerts with a dismissible strip, files per agent, and model
  badges (dashed = expected, solid = confirmed).
- Browser notifications with per-trigger settings and per-session mute.
- Agent types panel (today and 7 days) and the result drawer for subagents and the main agent.
- Themes: header menu, install from `.zip`, export, and Theme Lab at `/theme-lab`. Built-in themes: Neon,
  Daylight, High Contrast, Glass and Bridge.
- The page was rebuilt around view models and templates: `index.html` is now a small loader, and the page
  logic lives in `web/` (`ui.js`, `vm.js`, `template.js`, `timeline.js`, `boot.js`, `contract.json`, plus
  `lab.js`, `lab.css` and `sample.js` for the Theme Lab).
- Neon's fonts are bundled locally, so the page no longer needs Google Fonts for Neon.

New files:

- `THEMES.md`, `THEME-CONTRACT.md`, `THEME-PROMPT.md`, `web/theme-prompt.md`: theme guide, rules and agent prompt.
- `theme-check.js`: checks a theme (`node theme-check.js <id>`).
- `theme-lab.html`: the Theme Lab page.
- `zip.js`: zip reading and writing for theme install and export, with no extra packages.
- `themes/neon`, `themes/daylight`, `themes/high-contrast`, `themes/glass`, `themes/bridge`.
- `docs/build-contract.md`: the interface between the server and the page.
- `test/run.js` (server tests), `test/page.js` (page and theme tests), `test/stub-theme-check.js`.

Changed files:

- `server.js`: tool trails, file sets, state segments, alerts, notices, agent summaries in the log,
  detail and agent endpoints, theme discovery, install and export, and model detection.
- `simulate.js`: named scenarios: `parallel`, `loop`, `background`, `longwait`, `permission`, `churn` (add `--fast` for the long waits).
- `config.json`: new keys `timeline`, `timelineDefault`, `toolTrail`, `toolTrailLength`, `alerts`,
  `filesPerAgent`, `notifications`, `notifyTurnSeconds`, `agentTypes`, `resultPanel`, `themes`,
  `defaultTheme`, `modelBadges`, `modelNames`; `retentionDays` raised from 5 to 7.
- `README.md`: "What's new in v2" section.

## 5. Sidebar: collapsible cards and rail mode (about 11:48 to 11:55, separate session)

Based on the design in `art/4 · Combined sticky collapsible cards + rail mode@1x.png`.
Backup of the files it replaced: `backup-2026-12-05-pre-sidebar/`.

- The sidebar is now sticky, with a PANELS header, COLLAPSE ALL / EXPAND ALL and a RAIL button.
- Agent types, Today, Most edited files and Activity each sit in a collapsible card, or as icons with
  fly-outs in rail mode.
- New theme part `sideCard` (`themes/neon/templates/sideCard.html`), registered in `themes/neon/theme.json`.
- `web/contract.json` and `THEME-CONTRACT.md`: added the `sideCard` part and its fields, `sideicon` and
  `sidebody` widgets, `showActivity` / `showToday` / `showHistory` on `statsPanel`, and `history` /
  `hasHistory` on `agentTypes` (a 7-day history under the 7 DAYS view).
- `web/ui.js`, `web/vm.js`, `themes/neon/theme.css`, `themes/neon/templates/agentTypes.html` and
  `statsPanel.html` updated to match.

## 6. PANELS header lined up with the agent graph header (12:03)

- `themes/neon/theme.css`: the AGENT GRAPH header row and the PANELS header row now share a height of 34px,
  so PANELS, its buttons, AGENT GRAPH and the colour legend sit on one line. The sidebar buttons are 4px
  shorter, and the first sidebar panel now starts level with the first session card.
- Other themes take this layout from Neon, so they get the fix too.
- Backup: `backup-2026-12-05-pre-sidebar/neon-theme.css.pre-align`.

## 7. Server reloads theme rules when they change (12:06)

Problem: after step 6 the theme picker showed Neon as REJECTED. The running server had loaded the theme
rules (`web/contract.json`) at start-up, before step 5 added `hasHistory` to them, and never reloaded them.
Neon itself was valid; `theme-check` passes it.

- `server.js`: the server now notices when `theme-check.js` or `web/contract.json` changes, reloads both,
  and checks every theme again. Tested by breaking and restoring the rules file on a running copy of the server.
- Backup: `backup-2026-12-05-pre-sidebar/server.js.pre-contract-reload`.
- **Needs one restart** (Ctrl+C, then `start.cmd`) to take effect.

## 8. Outpost theme (about 12:40)

A new theme in `themes/outpost/`, built from the "Outpost theme" designs on the design canvas. It takes the
look of late-70s film console props: maroon hull panels with engraved cream plates and indicator lights,
recessed CRT screens with scanlines and phosphor glow, white vector line art, cream and red push keys,
and a targeting reticle for the main agent. No logos, characters, ships or film alphabets.

- `theme.json`: colours, glow, rounded screens, fonts and sounds.
- `theme.css`: hull, screens, keys, reticle, corner-bracket agent readouts, radar limit rings, wireframe
  agent-type tiles, dot-grid timeline, drawer and popovers.
- `templates/`: layout, header, kpi, session, mainAgent, agentCard, limitCard and agentTypes. Everything else
  comes from Neon, restyled.
- `assets/`: Michroma and Share Tech Mono fonts (SIL Open Font License, full text in `FONT-LICENSES.md`),
  four agent-type tile icons, the perspective floor, and two console sounds (`chirp.wav`, `alarm.wav`).
- Passes `theme-check` with no errors or warnings, and was checked in the Theme Lab: tree view, timeline view,
  sidebar cards and the result drawer.
- `THEMES.md`: added Outpost to the included themes table.
- Note: copying files from Claude onto this PC adds a content-provenance tag to SVG and WAV files, which
  `theme-check` rejects as a remote address. The SVGs and WAVs were written directly on this PC instead.

## Loose ends

- `README.md`: the "Files" section still lists only the original files, and the Notes section still says the
  page loads fonts from Google Fonts. Both are out of date since step 4.
- `web/_probe.exe` (1 byte) and `web/_probe.js` (2 bytes) are temporary files that `test/run.js` creates to
  check which files the server will serve. They were left behind after a test run and can be deleted.
- `Claude outputs/preview-test.html` is a static preview from step 1 and can be deleted.
- Backup folders: `backup-2026-12-05/` (before step 1), `backup-2026-12-05-pre-v2/` (before step 4),
  `backup-2026-12-05-pre-sidebar/` (before step 5, plus the step 6 and 7 backups).

## v3 build (5 December 2026)

Spec: `docs/Agent-Ops-Feature-Spec-v3.md`. Contract: `docs/build-contract-v3.md`. Originals: `backup-2026-12-05-pre-v3/`.

- Six features: approve permission prompts, "while you were away" card, history and replay, ambient mode, Codex support, time and cost per project.
- Foundations: `src` field (not `source`, which Claude Code already uses), project key, `log/index.json`, daily summaries, action token, header screens.
- Every state-changing endpoint (decide, pin, dismiss, theme install) now needs the action token. `test/run.js` sends it.
- New tests: `test/v3-server-core.js`, `test/v3-server.js`. Phase 0 (real terminal behaviour of the approval hook) still has to be run by hand: see `docs/build-notes.md`.

## Code map (11 December 2026)

Originals: `backup-2026-12-11-pre-codemap/`.

- New screen, CODE MAP: a treemap of a repository's files with live heat, agent trails, collisions, uncommitted changes, 7-day hotspots and test cover, plus a side panel (agents, blast radius, uncommitted lines, last commit, covering tests, 7-day edits) and a hotspots list.
- `codemap.js` (new, server side): local scan with `git ls-files`, line counts, import graph, test cover, git changes, 7-day edits from the day logs, live activity from the in-memory sessions, and read-only GitHub repositories through `gh`.
- `server.js`: routes `/api/codemap`, `/api/codemap/repos`, `/api/codemap/live`, `/api/codemap/file`, and token-protected `POST /api/codemap/github` and `/api/codemap/github/remove`. New config keys `codeMap`, `codeMapMaxFiles`, `codeMapRescanSeconds`.
- `web/codemap.js` (new): screen controller and view model. Wired into `web/v3.js` (screen, routing, clicks), `web/vm3.js` (header tab), `web/ui.js` (part list), `index.html`.
- `themes/neon/templates/codemap.html` (new) and a code map section in `themes/neon/theme.css`, so every theme gets the screen. `web/contract.json` and `THEME-CONTRACT.md` describe the new part.
- Fluent, Fluent Dark and Constellation: a code map icon in the left menu; Fluent themes also get a "Code map" page title.
- `simulate.js`: new `codemap` scenario. `test/codemap.js`: new tests (9).

## Security review fixes (12 December 2026)

- Hooks: one Codex permission request with an object or number as `session_id` stopped the whole server (an error inside the async `/permission` handler). `/permission` now answers `{}` on any bad input instead.
- Hooks: an `agent_id` or `tool_use_id` named like an `Object.prototype` key (`__proto__`, `constructor`, ...) was used as an object key and could write onto `Object.prototype`. Hook fields that must be strings are now dropped when they are not, and such ids are refused. This runs for live events and for log replay (`cleanEvent` in `server.js`), and bad fields no longer reach the day logs.
- Theme rules (`web/template.js`, used by `theme-check.js` and the page): the regex checks missed an `on...` attribute after a quoted `>`, entity-encoded `javascript:`, remote URLs with an IP address, backslash or no slashes, and `<meta http-equiv="refresh">`, which navigates (and can carry dashboard data in its URL) even when the page's CSP blocks scripts. A tag scanner now reads tags the way the browser does and checks decoded values. Themes may no longer use `<meta>`, `<link>`, `<form>`, frames or `<noscript>`, and `{{...}}` must sit inside a quoted attribute value. `sanitize()` removes or neutralises the same things in the page. Every built-in theme still passes, and none of their templates change.
- `web/ui.js`: the files popover finds its anchor with an escaped selector, so an odd session id cannot break rendering.
- New tests: `test/security.js` (55).
