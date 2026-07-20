import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOG_DIR,
  addPendingJob,
  readState,
  removePendingJob,
  updatePreference,
  writeState,
} from './store.js';
import type { SessionInfo } from './types.js';

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function qoderBinary(): string {
  return process.env.QODERCLI_BIN || process.env.QODER_BIN || 'qodercli';
}

function backgroundPermissionMode(): string {
  return process.env.QODER_AGENT_VIEWS_PERMISSION_MODE?.trim() || 'bypass_permissions';
}

function startTmux(name: string, cwd: string, command: string): void {
  execFileSync('tmux', ['new-session', '-d', '-s', name, '-c', cwd, command], {
    stdio: 'ignore',
  });
}

export function buildBackgroundCommand(options: {
  prompt: string;
  cwd: string;
  sessionId: string;
  logPath: string;
  resume: boolean;
  binary?: string;
  permissionMode?: string;
}): string {
  const args = [
    'exec',
    shellQuote(options.binary || qoderBinary()),
    '-p',
    ...(options.resume ? ['--resume', shellQuote(options.sessionId)] : [
      '--session-id', shellQuote(options.sessionId),
    ]),
    '--cwd',
    shellQuote(options.cwd),
    ...(options.permissionMode ? ['--permission-mode', shellQuote(options.permissionMode)] : []),
    shellQuote(options.prompt),
    '>',
    shellQuote(options.logPath),
    '2>&1',
  ];
  return args.join(' ');
}

export function createBackgroundTask(prompt: string, cwd: string): void {
  const id = randomUUID();
  const tmuxName = `qoder-agent-${id.slice(0, 8)}`;
  mkdirSync(LOG_DIR, { recursive: true });
  const logPath = join(LOG_DIR, `${id}.log`);
  addPendingJob({ id, prompt, cwd, createdAt: Date.now(), tmuxName, logPath });

  try {
    startTmux(tmuxName, cwd, buildBackgroundCommand({
      prompt,
      cwd,
      sessionId: id,
      logPath,
      resume: false,
      permissionMode: backgroundPermissionMode(),
    }));
  } catch (error) {
    removePendingJob(id);
    throw error;
  }
}

export function replyInBackground(session: SessionInfo, prompt: string): void {
  const tmuxName = `qoder-agent-${session.id.slice(0, 8)}`;
  const cwd = session.workingDir || process.cwd();
  mkdirSync(LOG_DIR, { recursive: true });
  const logPath = join(LOG_DIR, `${session.id}.log`);

  for (const name of [`qoder-view-${session.id.slice(0, 12)}`, session.tmuxName]) {
    if (!name || name.startsWith('qoder-agent-')) continue;
    try {
      execFileSync('tmux', ['kill-session', '-t', name], { stdio: 'ignore' });
    } catch {}
  }

  startTmux(tmuxName, cwd, buildBackgroundCommand({
    prompt,
    cwd,
    sessionId: session.id,
    logPath,
    resume: true,
    permissionMode: backgroundPermissionMode(),
  }));
  updatePreference(session.id, current => ({ ...current, stopped: undefined }));
}

export function renameSession(sessionId: string, name: string): void {
  updatePreference(sessionId, current => ({
    ...current,
    name: name.trim() || undefined,
  }));
}

export function togglePinned(sessionId: string): void {
  const state = readState();
  const current = state.sessions[sessionId] || {};
  const highestOrder = Math.max(
    0,
    ...Object.values(state.sessions).map(value => value.order || 0),
  );
  state.sessions[sessionId] = {
    ...current,
    pinned: !current.pinned,
    order: current.pinned ? current.order : highestOrder + 1,
  };
  writeState(state);
}

export function hideSessions(sessionIds: string[]): void {
  const state = readState();
  for (const id of sessionIds) {
    state.sessions[id] = { ...state.sessions[id], hidden: true };
  }
  writeState(state);
}

export function killSession(session: SessionInfo): void {
  const names = new Set([
    session.tmuxName,
    `qoder-agent-${session.id.slice(0, 8)}`,
    `qoder-view-${session.id.slice(0, 12)}`,
    `qoder-${session.id.slice(0, 8)}`,
  ]);
  for (const name of names) {
    if (!name) continue;
    try {
      execFileSync('tmux', ['kill-session', '-t', name], { stdio: 'ignore' });
    } catch {}
  }
}

export function stopSessions(sessions: SessionInfo[]): void {
  const state = readState();
  for (const session of sessions) {
    killSession(session);
    state.sessions[session.id] = { ...state.sessions[session.id], stopped: true };
  }
  writeState(state);
}

export function reorderSessions(orderedIds: string[]): void {
  const state = readState();
  orderedIds.forEach((id, index) => {
    state.sessions[id] = { ...state.sessions[id], order: index + 1 };
  });
  writeState(state);
}
