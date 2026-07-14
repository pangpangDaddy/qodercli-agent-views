import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentViewsState, PendingJob, SessionPreference } from './types.js';

const QODER_HOME = process.env.QODER_HOME || join(homedir(), '.qoder');
export const DATA_DIR = process.env.QODER_AGENT_VIEWS_DATA_DIR || join(QODER_HOME, 'agent-views');
export const STATE_FILE = process.env.QODER_AGENT_VIEWS_STATE || join(DATA_DIR, 'state.json');
export const LOG_DIR = join(DATA_DIR, 'logs');

const EMPTY_STATE: AgentViewsState = {
  version: 1,
  sessions: {},
  pendingJobs: [],
};

export function readState(): AgentViewsState {
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Partial<AgentViewsState>;
    return {
      version: 1,
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      pendingJobs: Array.isArray(parsed.pendingJobs) ? parsed.pendingJobs : [],
    };
  } catch {
    return { ...EMPTY_STATE, sessions: {}, pendingJobs: [] };
  }
}

export function writeState(state: AgentViewsState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  const temporary = `${STATE_FILE}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, STATE_FILE);
}

export function updatePreference(
  sessionId: string,
  update: (current: SessionPreference) => SessionPreference,
): void {
  const state = readState();
  state.sessions[sessionId] = update(state.sessions[sessionId] || {});
  writeState(state);
}

export function addPendingJob(job: PendingJob): void {
  const state = readState();
  state.pendingJobs = [...state.pendingJobs.filter(value => value.id !== job.id), job];
  writeState(state);
}

export function removePendingJob(jobId: string): void {
  const state = readState();
  state.pendingJobs = state.pendingJobs.filter(job => job.id !== jobId);
  writeState(state);
}
