# Theme prompt

Paste this into Claude Code or another coding agent, with the Agent Ops folder open. Fill in the three lines under the brief first. The same text is in `web/theme-prompt.md`, which the Theme Lab shows under **Make your own**.

```text
You are creating a theme for Agent Ops, a local dashboard that shows Claude Code agent activity.

Theme brief: <describe the style, for example "Apple-style: light, frosted glass, soft shadows, calm motion" or "LCARS-inspired: black background, orange and lilac elbow bars, pill-shaped readouts">
Theme id: <short-lowercase-id>
Author: <your name>

Before you start:
1. Read THEMES.md and THEME-CONTRACT.md in the Agent Ops folder. They are the rules. Do not change any file outside themes/<id>/.
2. Note the contract version in THEME-CONTRACT.md and put it in theme.json as "contract".

Build the theme in themes/<id>/:
- theme.json is required. Set name, author, version (start at 1), contract, mode (light or dark) and "extends": "neon". Add colours, effects, fonts, motion, sounds and glyphs as the brief needs.
- theme.css is optional. Style only the class names, data-state attributes and CSS variables listed in the contract.
- templates/*.html are optional. Only replace parts listed in the contract, only use the fields listed for each part, and use the template syntax in THEMES.md ({{name}}, {{#each}}, {{#if}}, {{> part}}, {{widget "..."}}). Keep every built-in widget the original part used, so no live information is lost.
- assets/ is for local fonts (.woff2), images (.svg, .png, .webp) and sounds (.wav, .mp3, .ogg).

Rules you must follow:
- No JavaScript anywhere: no <script> tags, no on... attributes, no javascript: links.
- No remote files: every font, image and sound must be inside the theme folder.
- Every state must stay clearly different: working, waiting on agents, needs you, done, idle, ended, failed.
- Text must reach 4.5:1 contrast against its background; state colours at least 3:1.
- Respect reduced motion: animations must stop or calm down when "motion" is "reduced" or the system asks for reduced motion.
- If the style is inspired by a film, show or brand, use the general look only. No logos, official typefaces or trademarked names in the theme.

Check your work:
1. Run: node theme-check.js <id>. Fix every error and warning.
2. Start the server if it is not running (node server.js), open http://127.0.0.1:4777/theme-lab?theme=<id>, and check every state at desktop and narrow widths. Take screenshots if you can, and fix anything unreadable, overlapping or clipped.
3. Open the main dashboard with ?theme=<id> and confirm live sessions still show the tree, timeline, alerts, tool trail and result panel.

When it passes, export it from the theme picker (or zip the themes/<id>/ folder) and report the file name, what the theme changes, and any parts you chose not to replace.
```
