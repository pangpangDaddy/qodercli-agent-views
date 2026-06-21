import type { AgentInfo, SessionInfo, SessionStatus } from './types.js';

export function formatElapsed(startTime: number, endTime?: number): string {
  const now = Date.now();
  const start = startTime;
  const end = endTime ?? now;
  const ms = Math.max(0, end - start);

  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;

  const totalSecs = Math.floor(ms / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;

  if (mins < 60) return `${mins}m ${secs}s`;

  const hours = Math.floor(mins / 60);
  const remainingMins = mins % 60;
  return `${hours}h ${remainingMins}m`;
}

export function formatRelativeTime(timestamp: number): string {
  if (!timestamp || timestamp <= 0) return 'unknown';
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 0) return 'future';
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function getStatusIcon(status: AgentInfo['status']): string {
  switch (status) {
    case 'running':   return '◐';
    case 'completed': return '✓';
    case 'failed':    return '✗';
    default:          return '?';
  }
}

export function getSessionStatusIcon(status: SessionStatus): string {
  switch (status) {
    case 'working':      return '●';
    case 'needs_input':  return '!';
    case 'completed':    return '✓';
  }
}

export function getSessionStatusColor(status: SessionStatus): string {
  switch (status) {
    case 'working':      return 'green';
    case 'needs_input':  return 'yellow';
    case 'completed':    return 'gray';
  }
}

export function getSessionStatusLabel(status: SessionStatus): string {
  switch (status) {
    case 'working':      return 'Working';
    case 'needs_input':  return 'Needs input';
    case 'completed':    return 'Completed';
  }
}

export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 2) + '..';
}

export function decodeProjectDir(slug: string): string {
  if (slug === '-') return '/';
  let decoded = slug.replace(/^-/, '/');
  decoded = decoded.replace(/-/g, '/');
  return decoded;
}

export function countByStatus(sessions: SessionInfo[], status: SessionStatus): number {
  return sessions.filter(s => s.status === status).length;
}

export function countRunningAgents(sessions: SessionInfo[]): number {
  return sessions.reduce((sum, s) => sum + s.agents.filter(a => a.status === 'running').length, 0);
}
