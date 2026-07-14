import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSessions, nextFilterMode } from './filter.js';
import type { SessionInfo, SessionStatus } from './types.js';

const now = Date.UTC(2026, 6, 14);

function session(
  id: string,
  status: SessionStatus,
  daysAgo: number,
  isPinned = false,
): SessionInfo {
  return {
    id,
    projectDir: '',
    workingDir: '/tmp',
    title: id,
    displayName: id,
    detail: '',
    createdAt: now - daysAgo * 86_400_000,
    updatedAt: now - daysAgo * 86_400_000,
    contextUsageRatio: 0,
    totalModelCalls: 0,
    totalToolCalls: 0,
    quest: false,
    isActive: false,
    status,
    isRunning: status === 'working',
    isPending: false,
    isPinned,
    agents: [],
  };
}

test('recent scope keeps attention items, pinned sessions, and bounded completed history', () => {
  const sessions = [
    session('working', 'working', 90),
    session('awaiting', 'needs_input', 60),
    session('pinned-old', 'completed', 200, true),
    ...Array.from({ length: 25 }, (_, index) => session(`done-${index}`, 'completed', index + 1)),
  ];
  const visible = filterSessions(sessions, 'recent', {
    now,
    recentDays: 30,
    completedLimit: 20,
  });
  assert.deepEqual(visible.slice(0, 3).map(value => value.id), ['working', 'awaiting', 'pinned-old']);
  assert.equal(visible.filter(value => value.status === 'completed' && !value.isPinned).length, 20);
});

test('recent scope keeps a minimum history while focus only keeps attention items', () => {
  const sessions = [
    session('working', 'working', 90),
    ...Array.from({ length: 15 }, (_, index) => session(`done-${index}`, 'completed', 60 + index)),
  ];
  assert.equal(filterSessions(sessions, 'recent', { now }).length, 11);
  assert.deepEqual(filterSessions(sessions, 'focus').map(value => value.id), ['working']);
});

test('filter scope cycles focus, recent, and all', () => {
  assert.equal(nextFilterMode('focus'), 'recent');
  assert.equal(nextFilterMode('recent'), 'all');
  assert.equal(nextFilterMode('all'), 'focus');
});
