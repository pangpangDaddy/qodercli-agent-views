# Qoder CLI Agent Views

Qoder-native terminal views for managing multiple Qoder CLI sessions.

The dashboard reads Qoder session metadata from `$QODER_HOME/projects`, groups sessions by state or folder, and uses tmux for interactive views and background tasks. Qoder transcripts remain read-only; display preferences are stored separately.

## Highlights

- Always-ready task composer: start typing anywhere, then press `Enter` twice to create a background session.
- Background replies: press `Space` on a finished session, type a follow-up, and press `Enter`.
- Safe concurrency: a working headless session cannot be resumed or replied to concurrently.
- Reliable session identity: new jobs use Qoder's `--session-id`; replies use `--resume`.
- Session controls: mouse opening, rename, pin, collapse, folder grouping, and two-step delete.
- Fast refresh: only the bounded head/tail of large transcripts is read, then unchanged files are served from an mtime/size cache.
- Compact terminal-aware rendering with correct CJK width handling.
- Qoder CLI visual language: native Q logo, activity spinner, input composer, and terminal status line.
- Content-aware session titles derived from transcript prompts and structured work-item metadata.
- High-contrast state dividers with live counts for working, awaiting-input, and completed sessions.
- Three filter scopes: Focus, Recent, and All; searches automatically include every loaded session.

## Requirements

- Qoder CLI
- Node.js 18+
- tmux

## Install

```bash
git clone https://github.com/pangpangDaddy/qodercli-agent-views.git ~/.qoder/agent-views
cd ~/.qoder/agent-views
./setup.sh
```

Or use the installer:

```bash
curl -fsSL https://raw.githubusercontent.com/pangpangDaddy/qodercli-agent-views/main/install.sh | bash
```

Then run:

```bash
qoder-agents
```

The installer creates a dedicated `~/.local/bin/qoder-agents` symlink. It does not replace or wrap the `qodercli` executable, so normal Qoder upgrades keep working.

When upgrading from v1.0, `setup.sh` also detects the old Agent Views wrapper and restores the newest Qoder-managed binary before installing the independent command.

## Keys

| Key | Action |
| --- | --- |
| Type text | Focus the composer and describe a new task |
| `Enter` twice | Confirm and create a background task |
| `Up` / `Down` | Move selection when the composer is empty |
| `Ctrl-Down` / `Ctrl-Up` | Focus the composer / session list |
| `Enter` | Open or collapse the selected row |
| `Left` | Detach from an opened tmux session and return |
| `Space` | Reply to the selected finished session |
| `Ctrl-R` | Rename the selected session locally |
| `Ctrl-T` | Pin or unpin the selected session |
| `Ctrl-S` | Toggle state/folder grouping |
| `Ctrl-E` | Cycle Focus, Recent, and All session scopes |
| `Ctrl-F` | Search sessions; `Esc` clears the search |
| `Ctrl-L` | Refresh now |
| `Ctrl-X` twice | Stop and hide the selected session or group |
| `Alt-1` … `Alt-9` | Open the corresponding visible session |
| Mouse click | Open a session, collapse a group, or expand folded rows |
| `Esc` | Clear input or quit |
| `Ctrl-C` twice | Quit while background work keeps running |
| `?` | Show shortcut help |

## Behavior

- New tasks run as `qodercli -p --session-id ...` inside tmux.
- Replies run as `qodercli -p --resume ...` inside tmux.
- Opening a completed session starts a tmux-backed interactive `qodercli --resume ...` view.
- Qoder's configured permission mode is preserved by default. Set `QODER_AGENT_VIEWS_PERMISSION_MODE` to explicitly choose the mode used by background tasks.
- Local names, pins, hidden sessions, and pending jobs live in `$QODER_HOME/agent-views/state.json`.
- Up to 50 sessions are scanned by default, with running tmux sessions taking priority over recency.
- The default Recent scope always shows working, awaiting-input, and pinned sessions, plus up to 20 completed sessions from the last 30 days (and at least the latest 10 completed sessions).

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `QODER_HOME` | Qoder configuration and session root | `~/.qoder` |
| `QODERCLI_BIN` / `QODER_BIN` | Custom Qoder CLI executable | `qodercli` |
| `QODER_AGENT_VIEWS_REFRESH_MS` | Dashboard refresh interval | `3000` |
| `QODER_AGENT_VIEWS_SPINNER_MS` | Opt-in group spinner interval in milliseconds | Disabled |
| `QODER_AGENT_VIEWS_LIMIT` | Maximum sessions scanned (running sessions first) | `50` |
| `QODER_AGENT_VIEWS_FILTER` | Initial scope: `focus`, `recent`, or `all` | `recent` |
| `QODER_AGENT_VIEWS_RECENT_DAYS` | Completed-session age window in Recent scope | `30` |
| `QODER_AGENT_VIEWS_RECENT_COMPLETED_LIMIT` | Maximum completed sessions in Recent scope | `20` |
| `QODER_AGENT_VIEWS_PERMISSION_MODE` | Background task permission override | Qoder default |
| `QODER_AGENT_VIEWS_DATA_DIR` | State and background log directory | `$QODER_HOME/agent-views` |

## Development

```bash
npm install
npm test
```
