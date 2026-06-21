# Qoder CLI Agent Views

A multi-session dashboard for Qoder CLI, inspired by Claude Code's agent view. Manage multiple qodercli sessions with background execution via tmux.

## Features

- **Session dashboard** — view all qodercli sessions grouped by status (Working / Needs input / Completed)
- **Background sessions** — sessions run in tmux, keep running after detach
- **Active-only filter** — shows only recent sessions (7 days) by default
- **Quick preview** — press Space to preview a session's last message
- **Search/filter** — press `/` to search, `f` to cycle filter modes
- **Ctrl+X close** — stop background process and remove from list

## Install

```bash
cd ~/.qoder/agent-views
npm install
npm run build
bash setup.sh
```

## Usage

```bash
qodercli agent-views          # launch dashboard
```

| Key | Action |
|-----|--------|
| ↑↓ | Navigate sessions |
| → / Enter | Attach to session (create or re-attach tmux) |
| ← | Detach — return to dashboard (session keeps running) |
| Space | Toggle quick preview |
| Ctrl+X | Close session (stops background + removes) |
| / | Search / filter |
| f | Cycle filter (all/working/needs_input/completed) |
| a | Toggle show all / active only |
| Ctrl+S | Toggle sort by status/folder |
| r | Manual refresh |
| ? | Show help |
| q | Quit |

## Architecture

- **Ink + React** — TUI framework
- **tmux** — background session management
- **Scanner** — reads `~/.qoder/projects/` for session metadata and subagent tasks
- **Status detection** — reads transcript JSONL last message role to determine session state

## Status Icons

- `▶` + `BG` — running in background (tmux)
- `!` — needs input (assistant last replied)
- `●` — working (active)
- `✓` — completed
