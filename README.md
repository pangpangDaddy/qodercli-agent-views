# Qoder CLI Agent Views

Qoder-native terminal views for managing multiple Qoder CLI sessions.

The dashboard reads Qoder session metadata from `$QODER_HOME/projects`, groups sessions by state or folder, and uses tmux for interactive views and background tasks. Qoder transcripts remain read-only; display preferences are stored separately.

## Highlights

- Fleet-view interface modeled on `claude agents`: directory and state views, full-row selection, status glyphs, and contextual hints.
- Always-ready task composer: start typing anywhere, then press `Enter` once to create a background session.
- Background replies: press `Space` on a finished session to peek at its last message, type a follow-up, and press `Enter`.
- Safe concurrency: a working headless session cannot be resumed or replied to concurrently.
- Reliable session identity: new jobs use Qoder's `--session-id`; replies use `--resume`.
- Session controls: mouse opening, inline rename, pin, manual reorder, collapse, folder grouping, and two-step stop/delete.
- Fast refresh: only the bounded head/tail of large transcripts is read, then unchanged files are served from an mtime/size cache.
- Compact terminal-aware rendering with correct CJK width handling.
- Content-aware session titles derived from transcript prompts and structured work-item metadata.
- Live counts for awaiting-input, working, and completed sessions, with stopped and failed states.
- Three filter scopes: Focus, Recent, and All; searches automatically include every loaded session.

## Requirements

- Qoder CLI
- Node.js 18+
- tmux

## Install

```bash
git clone git@gitlab.alibaba-inc.com:dashscope/qodercli-agent-views.git ~/.qoder/agent-views
cd ~/.qoder/agent-views
./setup.sh
```

Or use the installer:

```bash
curl -fsSL https://gitlab.alibaba-inc.com/dashscope/qodercli-agent-views/raw/main/install.sh | bash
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
| Type text | Describe a new task in the composer |
| `Enter` | Create the task immediately, or open the selected row |
| `Up` / `Down` | Move selection when the composer is empty |
| `Shift-Up` / `Shift-Down` | Reorder the selected session within its section |
| `Ctrl-J` | Insert a newline in the composer |
| `Left` | Detach from an opened tmux session and return |
| `Space` | Peek at the selected finished session and reply |
| `Ctrl-R` | Rename the selected session inline (starts empty) |
| `Ctrl-T` | Pin or unpin the selected session |
| `Ctrl-S` | Switch directory/state views |
| `Ctrl-E` | Cycle Focus, Recent, and All session scopes |
| `Ctrl-F` | Search sessions; `Esc` clears the search |
| `Ctrl-L` | Refresh now |
| `Ctrl-X` | Stop the selected session; press again to delete it |
| `Alt-1` … `Alt-9` | Open the corresponding visible session |
| Mouse click | Open a session, collapse a group, or expand folded rows |
| `Esc` | Clear input or quit |
| `Ctrl-C` twice | Quit while background work keeps running |
| `?` | Show or close the shortcut grid |

## Behavior

- Sessions are grouped by state (Needs input / Working / Completed) by default, with the latest activity right-aligned on each row; `Ctrl-S` switches to folder grouping.
- New tasks run as `qodercli -p --session-id ...` inside tmux.
- Replies run as `qodercli -p --resume ...` inside tmux.
- Background tasks run in YOLO mode (`--permission-mode bypass_permissions`) by default so unattended work never blocks on permission prompts. Set `QODER_AGENT_VIEWS_PERMISSION_MODE` to choose another mode.
- Sessions with a live tmux can be opened while they are still working to watch progress; press `Left` to detach back to the dashboard.
- Opening a completed session starts a tmux-backed interactive `qodercli --resume ...` view.
- Local names, pins, hidden sessions, and pending jobs live in `$QODER_HOME/agent-views/state.json`.
- Up to 50 sessions are scanned by default, with running tmux sessions taking priority over recency.
- The default Recent scope always shows working, awaiting-input, and pinned sessions, plus up to 20 completed sessions from the last 30 days (and at least the latest 10 completed sessions).

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `QODER_HOME` | Qoder configuration and session root | `~/.qoder` |
| `QODERCLI_BIN` / `QODER_BIN` | Custom Qoder CLI executable | `qodercli` |
| `QODER_AGENT_VIEWS_REFRESH_MS` | Dashboard refresh interval | `3000` |
| `QODER_AGENT_VIEWS_LIMIT` | Maximum sessions scanned (running sessions first) | `50` |
| `QODER_AGENT_VIEWS_FILTER` | Initial scope: `focus`, `recent`, or `all` | `recent` |
| `QODER_AGENT_VIEWS_RECENT_DAYS` | Completed-session age window in Recent scope | `30` |
| `QODER_AGENT_VIEWS_RECENT_COMPLETED_LIMIT` | Maximum completed sessions in Recent scope | `20` |
| `QODER_AGENT_VIEWS_PERMISSION_MODE` | Background task permission override | `bypass_permissions` (YOLO) |
| `QODER_AGENT_VIEWS_DATA_DIR` | State and background log directory | `$QODER_HOME/agent-views` |

## Development

```bash
npm install
npm test
```
