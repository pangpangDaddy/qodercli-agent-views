import { homedir } from 'node:os';
import { relative } from 'node:path';
import stringWidth from 'string-width';
import type { AgentInfo, SessionStatus } from './types.js';
import { QODER_GREEN } from './theme.js';

const QODER_SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export function formatElapsed(startTime: number, endTime?: number): string {
  const ms = Math.max(0, (endTime ?? Date.now()) - startTime);
  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function formatRelativeTime(timestamp: number): string {
  if (!timestamp || timestamp <= 0) return '—';
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function statusIcon(status: SessionStatus, frame = 0): string {
  if (status === 'completed') return '✓';
  if (status === 'needs_input') return '●';
  return QODER_SPINNER[frame % QODER_SPINNER.length];
}

export function statusColor(status: SessionStatus): string | undefined {
  if (status === 'needs_input') return 'yellow';
  if (status === 'working') return QODER_GREEN;
  return undefined;
}

export function statusLabel(status: SessionStatus): string {
  if (status === 'needs_input') return 'Needs input';
  if (status === 'working') return 'Working';
  return 'Completed';
}

export function getStatusIcon(status: AgentInfo['status']): string {
  if (status === 'running') return '◐';
  if (status === 'completed') return '✓';
  if (status === 'failed') return '✗';
  return '?';
}

export function cleanText(text: string): string {
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function truncate(text: string, maxWidth: number, suffix = '…'): string {
  if (maxWidth <= 0) return '';
  if (stringWidth(text) <= maxWidth) return text;
  const suffixWidth = stringWidth(suffix);
  let result = '';
  for (const character of text) {
    if (stringWidth(result + character) + suffixWidth > maxWidth) break;
    result += character;
  }
  return result + suffix;
}

export function compactPath(path: string): string {
  const home = homedir();
  if (path === home) return '~';
  if (path.startsWith(`${home}/`)) return `~/${relative(home, path)}`;
  return path;
}

export function basenameLabel(path: string): string {
  const value = compactPath(path);
  if (value === '~' || value === '/') return value;
  return value.split('/').at(-1) || value;
}

export function decodeProjectDir(slug: string): string {
  if (slug === '-') return '/';
  return slug.replace(/^-/, '/').replace(/-/g, '/');
}
