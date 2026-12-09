# How to set up Agent Ops

This guide takes you from nothing to a working dashboard. It assumes Windows, with notes for Mac and Linux where things differ. Allow about 15 minutes.

Agent Ops is a web page that runs on your own computer and shows what your Claude Code agents are doing. It uses no tokens, and nothing leaves your machine.

## Before you start

You need two things installed:

- **Node.js, version 18 or newer.** To check, open a terminal and type `node --version`. If you get an error, install it from nodejs.org.
- **Claude Code.** The dashboard watches Claude Code, so it needs to be set up and working already.

## Step 1: Get the files

On the GitHub page, press the green **Code** button and choose **Download ZIP**. Unzip it somewhere you will remember, for example `C:\Tools\agent-ops`.

If you use git, you can clone it instead:

```
git clone https://github.com/Pa8dy/Agent-Ops-Dashboard.git
```

Make a note of the full path to the folder. You will need it in Step 5.

## Step 2: Start the dashboard

- **Windows:** double-click `start.cmd` in the folder.
- **Mac or Linux:** open a terminal in the folder and run `node server.js`, then open http://127.0.0.1:4777 in your browser.

A black window opens and your browser shows the dashboard. It will say there are no active sessions. That is normal, because Claude Code is not connected yet.

Leave the black window open. Closing it stops the dashboard.

## Step 3: Try it with pretend data (optional)

If you want to see it working before changing any settings, you can run a practice copy with made-up sessions. Your real dashboard is not touched.

Open a terminal in the folder and start a practice server:

```
set AGENT_OPS_PORT=4790
node server.js
```

In PowerShell the first line is `$env:AGENT_OPS_PORT=4790`. On Mac or Linux it is `export AGENT_OPS_PORT=4790`.

Open a second terminal in the same folder and run:

```
node simulate.js --port 4790
```

Now open http://127.0.0.1:4790. You should see pretend agents working. When you have finished looking, press Ctrl+C in both terminals.

## Step 4: Connect Claude Code

Claude Code needs to be told to report to the dashboard. You do this by adding some settings to one file.

1. Find the Claude Code settings file:
   - Windows: `%USERPROFILE%\.claude\settings.json` (paste that into the File Explorer address bar)
   - Mac or Linux: `~/.claude/settings.json`
2. **Make a copy of the file first**, so you can put it back if something goes wrong.
3. Open `hooks-snippet.json` from the Agent Ops folder. It contains one block called `"hooks"`.
4. Open `settings.json` in a text editor.
   - If it has no `"hooks"` section, copy the whole `"hooks"` block in.
   - If it already has one, add each entry from the snippet next to what is already there. Do not delete your existing entries.
5. Save the file.

If the file does not exist yet, create it and paste in the whole contents of `hooks-snippet.json`.

A tip: if you are not comfortable editing this by hand, open Claude Code in the Agent Ops folder and ask it to merge `hooks-snippet.json` into your settings file, keeping everything that is already there.

## Step 5: Show your usage limits (optional but worth it)

This step makes the dashboard show how much of your 5-hour and weekly limits you have used.

1. Open `statusline-snippet.json` from the Agent Ops folder.
2. Replace `<path-to-agent-ops>` with the full path to your folder from Step 1. Use forward slashes, for example `C:/Tools/agent-ops/statusline.js`.
3. Copy the `"statusLine"` block into the same `settings.json` file from Step 4.

If you already have a status line of your own, do not replace it yet. The README explains how to keep both (look for `statuslineChain`).

## Step 6: Restart Claude Code and check

Claude Code only reads its settings when a session starts, so close any open sessions and start a new one.

Give Claude Code something to do. Within a second or two a card for your session should appear on the dashboard. The limit bars fill in after the first request.

That's it. You're set up.

## Reading the dashboard

Each session gets a card. The colours tell you its state:

| Colour (Neon theme) | Meaning |
| --- | --- |
| Cyan | An agent is working |
| Purple | The main agent is waiting for its subagents |
| Amber | It needs you, usually a permission prompt |
| Green | Done |
| Grey | Idle or ended |

Things to try:

- **Click a subagent** to see the brief it was given and what it sent back.
- **Press TIMELINE** on a session to see where the time went.
- **Press THEME** in the header to change the look.
- **Press AMBIENT** (or the F key) for a full-screen view that suits a second monitor. Esc leaves it.
- **Press HISTORY** to look back at earlier sessions and replay them.
- **Press CONSTELLATION** for a live map: each session is a cluster, its subagents orbit it, and tool calls drift around it as particles. Click any dot to see that agent on the right. The Constellation theme opens on this map.

When an agent asks for permission, the card shows what it wants to do with ALLOW and DENY buttons. If you do not answer on the dashboard, the normal prompt appears in your terminal as usual.

## If something is not working

**The page will not load.**
The server is not running. Start it again with `start.cmd` and leave the window open.

**The page loads but no sessions appear.**
- Did you restart your Claude Code sessions after Step 4? Sessions that were already open do not report.
- Open `settings.json` and check the `"hooks"` block is there and the file is still valid. A missing comma or bracket will stop Claude Code reading it. If in doubt, restore your backup and try Step 4 again.

**The limit bars stay empty.**
- Check the path you typed in Step 5 is right and uses forward slashes.
- The figures only arrive after a session's first request.
- Some plans do not supply these figures. If so, everything else still works.

**It says another program is using the port.**
Open `config.json`, change `"port"` to another number such as 4778, and change 4777 to the same number everywhere in your `"hooks"` block. Then restart the server and your sessions.

**The page looks out of date after an update.**
Stop the server with Ctrl+C, start it again and refresh the page.

## Stopping or removing it

- **To stop:** press Ctrl+C in the black window, or close it. Claude Code carries on as normal. It does not slow down or show errors when the dashboard is off.
- **To remove:** take the `"hooks"` and `"statusLine"` blocks back out of `settings.json` (or restore your backup), then delete the folder.

## What it keeps on your computer

The dashboard writes a small log in its `log` folder so it can show history. The log holds tool names, file names and timings. It never stores your prompts, what the agent replied, or the output of commands. Logs older than 7 days are deleted automatically.

## Going further

The README covers the optional extras:

- pull request status (needs the GitHub CLI)
- Codex support
- every setting in `config.json`
- making your own theme (see `THEMES.md`)
