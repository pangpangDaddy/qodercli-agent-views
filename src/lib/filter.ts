import type { SessionInfo } from './types.js';

export type SessionFilterMode = 'focus' | 'recent' | 'all';

export const FILTER_MODES: SessionFilterMode[] = ['focus', 'recent', 'all'];

export function nextFilterMode(mode: SessionFilterMode): SessionFilterMode {
  return FILTER_MODES[(FILTER_MODES.indexOf(mode) + 1) % FILTER_MODES.length];
}

export function filterSessions(
  sessions: SessionInfo[],
  mode: SessionFilterMode,
  options: {
    now?: number;
    recentDays?: number;
    completedLimit?: number;
    minimumCompleted?: number;
  } = {},
): SessionInfo[] {
  if (mode === 'all') return sessions;

  const alwaysVisible = sessions.filter(session => session.isPinned || session.status !== 'completed');
  if (mode === 'focus') return alwaysVisible;

  const now = options.now ?? Date.now();
  const recentDays = options.recentDays ?? 30;
  const completedLimit = Math.max(0, Math.floor(options.completedLimit ?? 20));
  const minimumCompleted = Math.min(
    completedLimit,
    Math.max(0, Math.floor(options.minimumCompleted ?? 10)),
  );
  const cutoff = now - recentDays * 86_400_000;
  const completed = sessions
    .filter(session => !session.isPinned && session.status === 'completed')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const selectedCompleted = completed
    .filter(session => session.updatedAt >= cutoff)
    .slice(0, completedLimit);
  const selectedIds = new Set(selectedCompleted.map(session => session.id));

  for (const session of completed) {
    if (selectedCompleted.length >= minimumCompleted) break;
    if (!selectedIds.has(session.id)) {
      selectedCompleted.push(session);
      selectedIds.add(session.id);
    }
  }

  const visibleIds = new Set([
    ...alwaysVisible.map(session => session.id),
    ...selectedCompleted.map(session => session.id),
  ]);
  return sessions.filter(session => visibleIds.has(session.id));
}

export function filterModeLabel(mode: SessionFilterMode): string {
  if (mode === 'focus') return 'Focus';
  if (mode === 'recent') return 'Recent';
  return 'All';
}
