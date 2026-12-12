# Theme contract, version 1

Rules for themes are in `THEMES.md`. This file lists what a theme can rely on. Put `"contract": 1` in `theme.json`. The version goes up whenever a part below changes in a way that breaks older themes; older themes keep working and fall back to Neon for any part that no longer matches, and the picker warns.

## Slots

Placed in a `layout` template as `<div data-slot="name"></div>`. A theme may move, resize or leave out slots. `sessions` is required.

- `header`
- `limits`
- `alerts`
- `kpis`
- `sessions`
- `repos`
- `sidebar`
- `agentTypes`
- `files`
- `feed`
- `stats`
- `footer`

(`sidebar` shows Agent types, Today, Most edited files and Activity as collapsible cards, each drawn with the `sideCard` part, or as an icon rail with fly-outs when the person switches to rail mode. A layout that places `agentTypes`, `files` or `stats` separately gets those panels in full where it puts them. While rail mode is on, the page root carries `data-side="rail"` (otherwise `data-side="cards"`) so a theme can resize the column.)

## States

`data-state` on any element is one of: `work`, `wait`, `ask`, `done`, `idle`, `ended`, `fail`. Colours are CSS variables `--work`, `--wait`, `--ask`, `--done`, `--idle`, `--ended`, `--fail`. Other attributes: `data-kind` (`session`, `main`, `subagent`, ask or note kinds), `data-hl`, `data-bg` (background agent), `data-quiet`, `data-alerting`, `data-model` (`opus`, `sonnet`, `haiku`, `other`), `data-tip` (tooltip text), `data-rule`.

## CSS variables

Colours: `--bg`, `--panel`, `--card`, `--line`, `--line2`, `--text`, `--hi`, `--dim`, `--mid`, `--track`, `--work`, `--wait`, `--ask`, `--done`, `--idle`, `--ended`, `--fail`, `--model-opus`, `--model-sonnet`, `--model-haiku`, `--model-other`.
Effects: `--glow`, `--grid`, `--cut`, `--radius`. Motion: `--speed`, and `data-motion="reduced"` on `<html>`. Fonts: `--font-display`, `--font-mono`. Per element: `--c` (the element's state colour).

## Widgets

Built-in pieces a template places with `{{widget "name"}}`. A theme can restyle them but not rebuild them.

| Widget | Allowed in |
| --- | --- |
| `trail` | `mainAgent`, `agentCard` |
| `files` | `mainAgent`, `agentCard` |
| `modelbadge` | `agentCard`, `drawer` |
| `alertbadge` | `mainAgent`, `agentCard` |
| `flow` | `session`, `agentCard` |
| `rings` | `mainAgent` |
| `viewswitch` | `session` |
| `bell` | `session` |
| `tags` | `session` |
| `timeline` | `session` |
| `controls` | `header` |
| `limitbar` | `limitCard` |
| `activity` | `statsPanel` |
| `brief` | `drawer` |
| `result` | `drawer` |
| `sideicon` | `sideCard` |
| `sidebody` | `sideCard` |

## Parts

Each part's template receives the fields listed under its schema. Nested lists are iterated with `{{#each}}`. "Keep" widgets must stay in the template, and "hooks" must stay as attributes, or the page loses live information or clicks. `theme-check` enforces both.

| Part | Schema | Partials it may include | Keep widgets | Required hooks |
| --- | --- | --- | --- | --- |
| `layout` | `layout` | - | - | - |
| `header` | `header` | - | `controls` | - |
| `kpi` | `kpi` | - | - | - |
| `alert` | `alert` | - | - | `data-act="jump"`, `data-act="dismiss"` |
| `session` | `session` | `mainAgent`, `agentCard`, `lineageTurn` | `viewswitch`, `tags`, `timeline` | - |
| `mainAgent` | `agent` | - | `rings` | - |
| `agentCard` | `agent` | - | `trail`, `modelbadge` | `data-act="drawer"`, `data-sid`, `data-who` |
| `lineageTurn` | `lineageTurn` | - | - | `data-act="drawer"` |
| `limitCard` | `limitCard` | - | `limitbar` | - |
| `repoPanel` | `repoPanel` | - | - | - |
| `feedItem` | `feedItem` | - | - | - |
| `statsPanel` | `statsPanel` | - | `activity` | - |
| `filesPanel` | `filesPanel` | - | - | `data-file` |
| `agentTypes` | `agentTypes` | - | - | `data-act="atrange"` |
| `drawer` | `drawer` | - | `brief`, `result` | `data-act="close-drawer"` |
| `sideCard` | `sideCard` | - | `sideicon`, `sidebody` | `data-act="side-toggle"`, `data-panel` |

`layout` must keep every slot it wants shown (`keepSlots`).

## View-model fields

### `layout`
`title`, `themeName`, `sessionCount`

### `header`
`title`, `subtitle`, `linked`, `linkLabel`, `linkState`, `host`, `clock`, `observer`, `notes` (list of `note`), `hasNotes`, `five`, `fiveState`, `hasFive`, `seven`, `sevenState`, `hasSeven`, `notifyLabel`, `themeName`

### `note`
`text`, `tip`

### `kpi`
`label`, `value`, `sub`, `state`

### `alert`
`key`, `sid`, `agent`, `session`, `who`, `rule`, `tag`, `label`, `ago`

### `trailItem`
`id`, `glyph`, `state`, `isNew`, `tip`

### `alertRef`
`label`, `rule`, `who`

### `tag`
`text`, `kind`, `href`, `hasHref`

### `agent`
`key`, `sid`, `agent`, `kind`, `id`, `name`, `desc`, `hasDesc`, `state`, `label`, `line`, `hasLine`, `timing`, `tokens`, `cost`, `model`, `modelFull`, `modelSource`, `modelFamily`, `modelLabel`, `hasModel`, `modelExpected`, `effort`, `trail` (list of `trailItem`), `hasTrail`, `filesRead`, `filesEdited`, `filesLabel`, `hasFiles`, `alerts` (list of `alertRef`), `hasAlert`, `alertLabel`, `hl`, `working`, `quiet`, `bg`, `justDone`, `flowDir`, `turn`, `waitingOn`, `startClock`, `tookLabel`

### `chip`
`sid`, `agent`, `type`, `desc`, `took`, `bg`, `model`, `modelFamily`, `modelFull`, `hasModel`, `glyphs`, `hasGlyphs`, `tip`

### `lineageTurn`
`turn`, `turnLabel`, `tokens`, `cost`, `total`, `chips` (list of `chip`)

### `lineage`
`has`, `label`, `turns` (list of `lineageTurn`), `hasMore`, `moreLabel`

### `session`
`id`, `sid`, `name`, `nameUpper`, `cwd`, `state`, `label`, `line`, `turn`, `hasTurn`, `elapsed`, `tokens`, `cost`, `tags` (list of `tag`), `hasTags`, `main` (list of `agent`), `subs` (list of `agent`), `hasSubs`, `anyWork`, `returning`, `trunkState`, `flowDir`, `older` (list of `lineageTurn`), `lineage` (list of `lineage`), `hasOlder`, `alerts` (list of `alertRef`), `hasAlerts`, `viewMode`, `viewTimeline`, `viewTree`, `canTimeline`, `muted`, `canNotify`, `collision`

### `limitCard`
`title`, `empty`, `has`, `pct`, `pctText`, `state`, `resets`, `note`, `noteState`, `elapsedPct`, `hasTick`

### `repoPanel`
`has`, `repos` (list of `repo`)

### `repo`
`name`, `count`, `trees` (list of `tree`), `idle` (list of `idleWt`), `hasIdle`

### `tree`
`tags` (list of `tag`), `who` (list of `who`)

### `who`
`name`, `state`

### `idleWt`
`branch`, `folder`

### `feedItem`
`clock`, `who`, `kind`, `text`

### `statsPanel`
`rows` (list of `row`), `activityBars`, `splits`, `history` (list of `hist`), `hasHistory`, `showActivity`, `showToday`, `showHistory` (the sidebar cards render this part once per section, with only one of the three set)

### `row`
`label`, `value`

### `hist`
`day`, `sessions`, `tools`, `agents`, `waiting`

### `filesPanel`
`rows` (list of `frow`), `has`, `hint`

### `frow`
`name`, `count`, `hl`, `agents`

### `agentTypes`
`range`, `isToday`, `isWeek`, `has`, `loading`, `rows` (list of `atrow`), `note`, `hasNote`, `totalCost`, `history` (list of `hist`, shown under 7 DAYS), `hasHistory`

### `sideCard`
`key` (`types`, `today`, `files` or `activity`), `title`, `summary`, `hasSummary`, `badge`, `hasBadge`, `badgeState`, `dot`, `dotState`, `open`

### `atrow`
`type`, `model`, `modelFamily`, `runs`, `avg`, `total`, `tokens`, `cost`, `barPct`, `failRate`, `share`, `detail`

### `drawer`
`open`, `sid`, `agent`, `session`, `turnLabel`, `name`, `state`, `label`, `desc`, `hasDesc`, `model`, `modelFamily`, `modelFull`, `modelLabel`, `hasModel`, `modelExpected`, `stats` (list of `row`), `isMain`, `running`, `hasBrief`, `briefTitle`, `resultTitle`, `loading`, `error`, `notes` (list of `scalar`), `hasNotes`, `briefHtml`, `hasBriefText`, `resultHtml`, `hasResultText`, `truncated`, `activityTitle`, `trail` (list of `dtrail`), `hasTrail`, `files` (list of `dfile`), `hasFiles`, `footnote`

### `dtrail`
`glyph`, `state`, `clock`, `text`, `dur`

### `dfile`
`rel`, `edited`, `label`

### `scalar`
The item itself, as `{{this}}`.


## v3 parts (added to contract 1, nothing existing changed)

No new slots: the header switch comes with the `controls` widget (`screens` part), and the other screens are drawn into the `sessions` slot (the away card goes in `alerts`, or at the top of `sessions` if a layout has no `alerts` slot). The page root carries `data-screen` (`live`, `history`, `projects`). Themes that replace `mainAgent` or `agentCard` should include `{{#each perms}}{{> permission}}{{/each}}`; if they do not, the page adds the panels under the session card itself.

| Part | Schema | Partials | Keep widgets | Required hooks |
| --- | --- | --- | --- | --- |
| `screens` | `screens` | - | - | `data-act="digest"`, `data-act="ambient"` |
| `permission` | `permission` | - | - | `data-act="perm-allow"`, `perm-deny`, `perm-term`, `data-perm` |
| `awayCard` | `awayCard` | - | - | `data-act="away-dismiss"` |
| `history` | `history` | `historyRow` | - | `data-act="hist-filter"`, `hist-q` |
| `historyRow` | `historyRow` | - | - | `data-sid` |
| `replay` | `replay` | - | `scrubber`, `replaycard` | `data-act="rp-pin"` |
| `projects` | `projects` | `projectRow` | - | `data-act="proj-range"`, `proj-src` |
| `projectRow` | `projectRow` | - | `spark` | - |
| `projectPage` | `projectPage` | - | `bars` | `data-act="proj-range"` |
| `ambient` | `ambient` | `ambientTile` | `ring` | `data-act="ambient-exit"`, `perm-allow`, `perm-deny` |
| `ambientTile` | `ambientTile` | - | - | `data-sid` |
| `constellation` | `constellation` | - | - | `data-act="cons-sel"` with `data-sid` and `data-agent` |
| `codemap` | `codemap` | - | - | `data-act="cm-sel"`, `cm-dir`, `cm-layer` (with `data-v`), and `cm-repo` on the repository `<select>` |

New widgets: `scrubber`, `replaycard` (`replay`), `spark` (`projectRow`), `bars` (`projectPage`), `ring` (`ambient`). Text boxes that must keep focus when redrawn carry `data-keep="<unique name>"`. New fields on `agent`: `perms` (list of `permission`), `hasPerms`. New fields on `session`: `src`, `srcLabel`, `hasSrc`, `project`, `hasProject`, `replayHref`, `hasReplay`.

Vitals fields on `session` (any theme can use them): `pulse` (tool calls in the last minute) and `pulseLabel`, `beatState` (`work`, `wait`, `ask`, `fail` or `idle`) and `beatLabel` ("Steady", "Irregular · 2 failures in 2 min", "Resting · quiet 4m"), `hasBeat`, `ctxPct`, `hasCtx`, `ctxDash` (stroke-dasharray for a circle of radius 26), `ctxState`, `turnDone`, `turnTotal`, `turnLabel`, and `notes` (`vnote`: `text`, `rule`, `who`), the session's alerts written as sentences, with `hasNotes`. Today fields on `header` (any theme can use them): `hello` ("Good evening, David"), `userName`, `summary` ("3 agents working, 1 needs you."), `now` (list of at most one `todayNow`: `sid`, `agent`, `name`, `session`, `isSub`, `line`, `forLabel`, `model`, `calls`) with `hasNow`, `queue` (`todayQ`: `id`, `sid`, `session`, `who`, `tool`, `target`, `ago`; buttons with `data-act="perm-allow"` or `perm-deny` and `data-id`) with `hasQueue` and `queueCount`, `spendModels` (`todayModel`: `family`, `model`, `cost`, `pct`) with `hasSpend` and `spendTotal`, `weekPct`, `weekText`, `weekState`, `weekResets`, `hasWeek`, `fiveText`, `hasFiveLimit`, `workingCount`, `askCount`. A session template that shows permission prompts elsewhere can mark them with `data-perm="{{id}}"` so the page does not add them to the card again.

The `heartbeat` widget (allowed in `session`) draws the last ten minutes of tool calls as an ECG-style SVG line (`svg.hb` with `data-state`; parts `.hb-grid`, `.hb-line`, `.hb-glow`, `.hb-fail`, `.hb-sweep`).

Fields (the full lists are in `web/contract.json`):
- `screens`: `items` (`screenItem`: `key`, `label`, `href`, `active`), `hasDigest`, `hasAmbient`, `hasPerms`, `permCount`, `permLabel`
- `permission`: `id`, `sid`, `agent`, `who`, `session`, `src`, `srcLabel`, `tool`, `target`, `cwd`, `hasCwd`, `hasDiff`, `diffKind`, `diffFile`, `diffLines` (`diffLine`: `sign`, `kind`, `text`), `diffMore`, `hasMore`, `pending`, `state`, `tone`, `stateLabel`, `answered`, `leftLabel`, `pct`, `note`, `error`, `hasError`, `isFirst`, `queueLabel`, `hasQueue`, `flash`
- `awayCard`: `quiet`, `quietText`, `headline`, `range`, `needs` / `finished` / `problems` / `commits` (lists of `awayRow`) with `hasNeeds`, `hasFinished`, `hasProblems`, `hasGit`, `spend`, `hasSpend`, `limitMoves`, `hasLimits`, `loading`, `error`
- `history`: `countLabel`, `has`, `loading`, `error`, `q`, `projects` / `days` / `srcItems` / `flagItems` (lists of `opt`: `value`, `label`, `selected`), `rows` (`historyRow`)
- `replay`: `nameUpper`, `project`, `srcLabel`, `cwd`, `loading`, `error`, `pinned`, `canPin`, `live`, `liveHref`, `backHref`, plus data the widgets read (`first`, `last`, `markers`, `playing`, `speedItems`, `hasBlackBox`, `totalLabel`)
- `projects` / `projectRow` / `projectPage`: see `web/contract.json`
- `ambient`: `clock`, `date`, `spend`, `level` (1 to 3), `levelLabel`, `tiles` / `strip` (`ambientTile`), `rings` (`ambientRing`), `takeover` (list of `permission`, at most one), `hasTakeover`, `queueLabel`, `soundLabel`, `night`. The page sets `data-level`, `data-night` and `data-dim` on the `.ambient` wrapper; reduced motion removes pulses and drift.
- `constellation`: `kpis` (`consKpi`), `clusters` (`consCluster`, one per live session), `nodes` (`consNode`, the subagents of the current turn), `lines` (`consLine`: an SVG path `d` in a 1000 x 440 box, and a `state`), `dots` (`consDot`, particles), `callout` and `sel` (lists of at most one: the selected agent and the inspector), `strip` (`consBar`, tool calls per minute for the last hour), `ticks`, `rows` (`consRow`, calls in flight), `summary`, `hasSessions`, `hasSel`, `hasStrip`, `hasRows`, `rowCount`. Positions are percentages of the map, so the map element must be `position:relative` with the SVG filling it. Clicking anything with `data-act="cons-sel"` selects that agent.
- `codemap`: `repos` (`cmRepo`), `crumbs` (`cmCrumb`), `layers` (`cmLayer`), `kpis` (`cmKpi`), `tiles` (`cmTile`: `x`, `y`, `w`, `h` are percentages of the map, plus `heat` (`edit`, `read` or empty), `collision`, `mod`, `hot` (0 to 4), `cover` (`yes`, `no`, `test` or empty)), `dots` (`cmDot`, one per agent: `pos` is a ready `left:..`/`right:..` declaration and `y` a percentage), `trails` (`cmTrail`: an SVG path in a 100 x 100 box), `sel` (a list of at most one: the inspector, with `agents`, `stats`, `blast`, `tests` and `spark`), `hot` (`cmHot`), `legend`, and the flags and labels listed in `web/contract.json`. The map element must be `position:relative` with the SVG filling it. Tiles with `data-act="cm-dir"` open a folder, `cm-sel` selects a file, `cm-layer` toggles a layer. The GitHub box uses `cm-gh`, `cm-gh-text` (with `data-keep`) and `cm-gh-add`.

## Click hooks

Elements with these attributes are wired by the page: `data-act="drawer"` (open the result panel; needs `data-sid` and `data-agent`), `jump`, `dismiss`, `close-drawer`, `atrange` (`data-v` is `today` or `week`), `view`, `mute`. `data-file` on a row lights up the agents that touched that file.

## theme.json keys

Top level: `name`, `author`, `version`, `contract`, `mode`, `extends`, `description`, `startScreen`, `colors`, `effects`, `fonts`, `motion`, `sounds`, `glyphs`, `templates`. `colors`: as above. `effects`: `glow`, `grid`, `corners`, `radius`. `motion`: `level`, `speed`. Font roles: `display`, `mono`. Sound keys: `notify`, `alert`. `startScreen` (`live`, `constellation`, `codemap`, `history` or `projects`) is the screen the page opens on when this theme is chosen and the address names no screen.
