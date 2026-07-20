import { homedir } from 'node:os';
import { relative } from 'node:path';
import stringWidth from 'string-width';
import type { SessionStatus } from './types.js';
import {
  CLAUDE_ATTENTION,
  CLAUDE_DONE,
  CLAUDE_FAILED,
  CLAUDE_GRAY,
  CLAUDE_WHITE,
} from './theme.js';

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

export function statusIcon(status: SessionStatus): string {
  if (status === 'needs_input' || status === 'working') return '✻';
  return '∙';
}

export function statusColor(status: SessionStatus): string {
  if (status === 'needs_input') return CLAUDE_ATTENTION;
  if (status === 'working') return CLAUDE_WHITE;
  if (status === 'failed') return CLAUDE_FAILED;
  if (status === 'stopped') return CLAUDE_GRAY;
  return CLAUDE_DONE;
}

export function statusLabel(status: SessionStatus): string {
  if (status === 'needs_input') return 'Needs input';
  if (status === 'working') return 'Working';
  if (status === 'failed') return 'Failed';
  if (status === 'stopped') return 'Stopped';
  return 'Done';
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

export function padToWidth(text: string, width: number): string {
  if (width <= 0) return text;
  const clipped = truncate(text, width);
  const padding = Math.max(0, width - stringWidth(clipped));
  return clipped + ' '.repeat(padding);
}

export function wrapText(text: string, width: number, maxLines: number): string[] {
  const limit = Math.max(1, width);
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (stringWidth(candidate) <= limit) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    while (stringWidth(current) > limit) {
      let head = '';
      for (const character of current) {
        if (stringWidth(head + character) > limit) break;
        head += character;
      }
      lines.push(head);
      current = current.slice(head.length);
    }
    if (lines.length > maxLines) break;
  }
  if (current && lines.length <= maxLines) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = truncate(kept[maxLines - 1], limit);
    return kept;
  }
  return lines.length > 0 ? lines : [''];
}
