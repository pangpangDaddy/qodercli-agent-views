import React from 'react';
import { render } from 'ink';
import { App } from './App.js';
import { readFileSync, unlinkSync, existsSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const RESUME_FILE = '/tmp/qoder-agent-views-resume';

if (!process.stdin.isTTY) {
  console.error('Error: qodercli agent-views requires an interactive terminal (TTY).');
  console.error('Please run it directly in your terminal, not through a pipe.');
  process.exit(1);
}

function tmuxName(sessionId: string): string {
  return `qoder-${sessionId.slice(0, 8)}`;
}

function attachSession(sessionId: string, cmd: string): void {
  const name = tmuxName(sessionId);

  // Check if tmux session already exists
  let exists = false;
  try {
    execSync(`tmux has-session -t ${name} 2>/dev/null`, { stdio: 'ignore' });
    exists = true;
  } catch {}

  if (!exists) {
    // Create new detached tmux session with qodercli running inside
    const escapedCmd = cmd.replace(/'/g, "'\\''");
    execSync(`tmux new-session -d -s ${name} '${escapedCmd}'`, { stdio: 'ignore' });
  }

  // Bind Left arrow to detach for easy return to dashboard
  try { execSync('tmux bind-key -n Left detach-client', { stdio: 'ignore' }); } catch {}

  // Attach to the session
  try {
    execSync(`tmux attach -t ${name}`, { stdio: 'inherit' });
  } catch {}

  // Unbind Left after detach
  try { execSync('tmux unbind-key -n Left 2>/dev/null', { stdio: 'ignore' }); } catch {}
}

async function main() {
  while (true) {
    if (existsSync(RESUME_FILE)) {
      unlinkSync(RESUME_FILE);
    }

    const instance = render(React.createElement(App));
    await instance.waitUntilExit();

    if (existsSync(RESUME_FILE)) {
      const data = readFileSync(RESUME_FILE, 'utf8').trim();
      unlinkSync(RESUME_FILE);
      // Format: <sessionId>|<cmd>
      const sepIdx = data.indexOf('|');
      if (sepIdx > 0) {
        const sessionId = data.slice(0, sepIdx);
        const cmd = data.slice(sepIdx + 1);
        attachSession(sessionId, cmd);
        // Clear terminal for clean dashboard re-render
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
      }
    } else {
      break;
    }
  }
}

main();
