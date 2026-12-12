# Making a theme

A theme is a folder in `themes/<id>/`. Drop it in and the picker offers it within 2 seconds. Anything a theme leaves out falls back to Neon.

| Layer | File | What it does |
| --- | --- | --- |
| 1. Values | `theme.json` | Colours, fonts, glow, corners, motion, sounds, glyphs |
| 2. Styles | `theme.css` | Any CSS for the classes and attributes in `THEME-CONTRACT.md` |
| 3. Structure | `templates/<part>.html` | Replace the markup of a part, or the whole layout |
| 4. Assets | `assets/` | Local fonts (.woff2), images (.svg .png .webp), sounds (.wav .mp3 .ogg) |

Folders starting with `_` are never loaded. `_rejected/` holds zips that failed the install check.

## Quick start

1. Copy `themes/daylight/` to `themes/mine/` and edit `theme.json`.
2. `node theme-check.js mine`. Fix every error and warning.
3. Open `/theme-lab?theme=mine` and check each state at desktop and narrow widths.
4. Export from the picker (or zip the folder). Install by dropping the zip on the picker or into `themes/`.

Want an agent to do it? Use `THEME-PROMPT.md`.

## theme.json

```json
{
  "name": "Mine", "author": "You", "version": 1, "contract": 1, "mode": "dark", "extends": "neon",
  "colors": { "bg": "#000", "work": "#0ff" },
  "effects": { "glow": 1, "grid": true, "corners": "cut", "radius": 0 },
  "fonts": { "display": { "family": "Antonio", "files": { "500": "assets/antonio.woff2" } } },
  "motion": { "level": "full", "speed": 1 },
  "sounds": { "notify": "assets/chirp.wav" },
  "glyphs": { "Bash": "$" },
  "templates": ["session", "agentCard"]
}
```

- **colors** become CSS variables: `modelOpus` is `--model-opus`, `bg` is `--bg`, `work` is `--work`.
- **effects** give `--glow` (0 to 1), `--grid`, `--cut` and `--radius`.
- **motion** `level` is `full` or `reduced`; `speed` is a multiplier (`--speed`). Reduced motion is also applied when the system asks for it.
- **fonts** roles are `display` and `mono`. `@font-face` rules are generated.
- **glyphs** override the one-letter tool glyph by tool name or by letter.
- **templates** lists the parts you replace, as files in `templates/`.

## Template language

- `{{name}}` inserts a value, always escaped. `{{a.b}}` reads a nested field. `{{this}}` is the current item. `false` prints nothing.
- `{{#each list}}...{{else}}...{{/each}}`
- `{{#if flag}}...{{else}}...{{/if}}` and `{{#if !flag}}`
- `{{#with obj}}...{{/with}}`
- `{{> agentCard}}` includes another part (its own template, or Neon's).
- `{{widget "trail"}}` places a built-in widget. Widgets can be restyled, not rebuilt.

Data is never inserted as raw HTML. The engine strips `<script>`, `<iframe>`, `<object>`, `<embed>`, `<base>`, `on...` attributes and `javascript:` links. `theme-check` reports them. Remote URLs are flagged too.

## v3 screens

History, replay, projects, the permission panel, the away card and the ambient screen are parts like any other (see `THEME-CONTRACT.md`, section "v3 parts"). Neon has templates for all of them, so a theme gets them for free and may only need a few CSS lines (for example `text-transform:none` on `.perm-target` so commands keep their case). Preview them in the Theme Lab with the LIVE | HISTORY | PROJECTS switch, DIGEST and AMBIENT.

## Rules the checker enforces

- No JavaScript. No remote files; everything is inside the theme folder.
- Only fields listed for a part in `THEME-CONTRACT.md`; only known widgets, partials and slots.
- Keep every widget and `data-act` hook the contract marks as required for a part.
- Text contrast at least 4.5:1 on `bg` and `panel`; state colours at least 3:1 (warning).
- Each state colour clearly different from the others (warning).
- A `contract` older or newer than the dashboard gives a warning; parts that no longer match fall back to Neon.

Themes inspired by a film, show or brand use the general look only: no logos, official typefaces or trademarked names.

## Included themes

| Id | Layers | Notes |
| --- | --- | --- |
| `neon` | all | The default. Every other theme falls back to it. |
| `daylight` | values + CSS | Light mode |
| `high-contrast` | values + CSS | Black and white, thick borders |
| `glass` | all four | Light, frosted, rounded. Replaces session, mainAgent, agentCard, lineageTurn |
| `bridge` | all four | LCARS-inspired elbow bars and pills. Replaces layout, header, session, agentCard |
| `outpost` | all four | Late-70s film console: maroon hull, CRT screens, vector line art, lit keys, targeting reticle. Replaces layout, header, kpi, session, mainAgent, agentCard, limitCard, agentTypes |
| `fluent` | layout, header, screens, kpi | Microsoft 365 style: blue suite bar with app launcher, Teams-style left rail, command bar, breadcrumbs, KPI tiles with Fluent icons, Segoe UI. Replaces layout, header, screens, kpi |
| `fluent-dark` | layout, header, screens, kpi | Fluent in dark mode: same Microsoft 365 shell with Fluent 2 dark neutrals. Shares its CSS with `fluent`; only the colour block at the end differs |
| `constellation` | layout, header, screens, constellation | Deep teal night sky with a left-hand menu. Opens on the Constellation map (`startScreen`) |
| `vitals` | layout, header, session, agentCard, limitCard, alert, kpi | Warm dark and gold patient chart: heartbeat line, pulse and context ring per session, subagents as this turn's schedule, limits as health gauges, alerts as notes on the chart. Uses the `heartbeat` widget and the vitals fields on `session` |
| `today` | layout, header, screens, session | Calm and light, built around you: greeting, the agent running now, Up next queue with Allow and Deny, weekly goal ring with spend by model, and sessions sorted into Needs you, Working and Done columns by CSS grid. Uses the today fields on `header` |
| `soft-glass` | layout, header, screens, kpi, session, limitCard, constellation | Quiet, light and rounded, built to fit one screen. Opens on the agent map (`startScreen`): sessions as white discs with their subagents linked, glass KPI cards and the selected agent beside it, and a gradient card for the agent running now. Limits and spend sit as small facts under the title; prompts waiting on you appear beside the running agent. The Live screen has a KPI strip, the full tree, and one right-hand column for limits and panels, where rail mode becomes a row of icons that open in place. Uses the today fields on `header` |

URL `?theme=<id>` overrides the saved choice for that load. Switching theme never drops the live connection or view state.
