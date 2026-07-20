import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import { writeFileSync } from 'node:fs';
import stringWidth from 'string-width';
import { SessionCard } from './components/SessionCard.js';
import { useAutoRefresh } from './hooks/useAutoRefresh.js';
import {
  createBackgroundTask,
  hideSessions,
  killSession,
  renameSession,
  reorderSessions,
  replyInBackground,
  stopSessions,
  togglePinned,
} from './lib/actions.js';
import {
  FILTER_MODES,
  filterSessions,
  nextFilterMode,
  type SessionFilterMode,
} from './lib/filter.js';
import {
  compactPath,
  formatRelativeTime,
  padToWidth,
  truncate,
  wrapText,
} from './lib/format.js';
import { selectedViewIndex, sessionLineBudget } from './lib/layout.js';
import { parseMouseInput } from './lib/mouse.js';
import { ACTION_FILE } from './lib/runtime.js';
import { scanDashboard } from './lib/scanner.js';
import {
  APP_VERSION,
  CLAUDE_ATTENTION,
  CLAUDE_FAILED,
  CLAUDE_GRAY,
  CLAUDE_LOGO,
  CLAUDE_SELECTION_BG,
  CLAUDE_WHITE,
} from './lib/theme.js';
import type { DashboardInfo, GroupMode, SessionInfo, SessionStatus } from './lib/types.js';

const GROUP_MODES: GroupMode[] = ['folder', 'state'];

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const REFRESH_MS = positiveNumber(process.env.QODER_AGENT_VIEWS_REFRESH_MS, 3000);
const RECENT_DAYS = positiveNumber(process.env.QODER_AGENT_VIEWS_RECENT_DAYS, 30);
const RECENT_COMPLETED_LIMIT = Math.floor(positiveNumber(
  process.env.QODER_AGENT_VIEWS_RECENT_COMPLETED_LIMIT,
  20,
));
const configuredFilter = process.env.QODER_AGENT_VIEWS_FILTER as SessionFilterMode | undefined;
const DEFAULT_FILTER_MODE = configuredFilter && FILTER_MODES.includes(configuredFilter)
  ? configuredFilter
  : 'recent';
const LIST_MOUSE_START_ROW = 4;

const STATE_BUCKETS: Array<{ key: string; label: string; statuses: SessionStatus[] }> = [
  { key: 'needs_input', label: 'Needs input', statuses: ['needs_input'] },
  { key: 'working', label: 'Working', statuses: ['working'] },
  { key: 'completed', label: 'Completed', statuses: ['stopped', 'failed', 'completed'] },
];

interface HeaderItem {
  kind: 'header';
  key: string;
  label: string;
  sessions: SessionInfo[];
  collapsed: boolean;
}

interface SessionItem {
  kind: 'session';
  key: string;
  session: SessionInfo;
}

interface FoldItem {
  kind: 'fold';
  key: string;
  groupKey: string;
  hidden: number;
}

type ViewItem = HeaderItem | SessionItem | FoldItem;
type InputMode = 'composer' | 'reply' | 'rename' | 'search';

function isCtrlKey(input: string, key: any, letter: string): boolean {
  const code = String.fromCharCode(letter.charCodeAt(0) - 96);
  return (key.ctrl && input === letter) || input === code;
}

function sortByManualOrder(values: SessionInfo[]): SessionInfo[] {
  return values
    .map((session, index) => ({ session, index }))
    .sort((a, b) => {
      const aOrdered = a.session.pinOrder !== undefined ? 1 : 0;
      const bOrdered = b.session.pinOrder !== undefined ? 1 : 0;
      return aOrdered - bOrdered
        || (a.session.pinOrder || 0) - (b.session.pinOrder || 0)
        || a.index - b.index;
    })
    .map(value => value.session);
}

function createGroups(
  sessions: SessionInfo[],
  mode: GroupMode,
): Array<{ key: string; label: string; sessions: SessionInfo[] }> {
  const groups: Array<{ key: string; label: string; sessions: SessionInfo[] }> = [];
  const pinned = sortByManualOrder(sessions.filter(session => session.isPinned));
  const regular = sessions.filter(session => !session.isPinned);

  if (pinned.length > 0) groups.push({ key: 'pinned', label: 'Pinned', sessions: pinned });

  if (mode === 'state') {
    for (const bucket of STATE_BUCKETS) {
      const values = sortByManualOrder(
        regular.filter(session => bucket.statuses.includes(session.status)),
      );
      if (values.length > 0) groups.push({ key: bucket.key, label: bucket.label, sessions: values });
    }
    return groups;
  }

  const byFolder = new Map<string, SessionInfo[]>();
  for (const session of regular) {
    const values = byFolder.get(session.workingDir) || [];
    values.push(session);
    byFolder.set(session.workingDir, values);
  }
  for (const [folder, values] of [...byFolder.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    groups.push({ key: `folder:${folder}`, label: compactPath(folder), sessions: sortByManualOrder(values) });
  }
  return groups;
}

function buildItems(
  groups: ReturnType<typeof createGroups>,
  collapsed: Set<string>,
  expanded: Set<string>,
  lineBudget: number,
): ViewItem[] {
  const items: ViewItem[] = [];
  const openGroups = groups.filter(group => !collapsed.has(group.key));
  const headerLines = groups.reduce((lines, _group, index) => lines + 1 + (index > 0 ? 1 : 0), 0);
  const rowBudget = Math.max(0, lineBudget - headerLines);
  const rowSlots = new Map<string, number>();

  if (openGroups.length > 0) {
    const base = Math.floor(rowBudget / openGroups.length);
    let extra = rowBudget % openGroups.length;
    let carry = 0;
    for (const group of openGroups) {
      const slots = base + (extra > 0 ? 1 : 0) + carry;
      const used = group.sessions.length > slots && !expanded.has(group.key)
        ? slots
        : Math.min(group.sessions.length, slots);
      rowSlots.set(group.key, slots);
      carry = Math.max(0, slots - used);
      if (extra > 0) extra -= 1;
    }
  }

  let usedLines = 0;
  const addItem = (item: ViewItem, lines: number): boolean => {
    if (usedLines + lines > lineBudget) return false;
    items.push(item);
    usedLines += lines;
    return true;
  };

  groups.forEach((group, groupIndex) => {
    const isCollapsed = collapsed.has(group.key);
    if (!addItem({
      kind: 'header',
      key: `header:${group.key}`,
      label: group.label,
      sessions: group.sessions,
      collapsed: isCollapsed,
    }, 1 + (groupIndex > 0 ? 1 : 0)) || isCollapsed) return;

    const slots = rowSlots.get(group.key) || 0;
    const limit = expanded.has(group.key)
      ? group.sessions.length
      : group.sessions.length > slots
        ? Math.max(0, slots - 1)
        : slots;
    let visible = 0;
    for (const session of group.sessions.slice(0, limit)) {
      if (!addItem({ kind: 'session', key: session.id, session }, 1)) break;
      visible += 1;
    }
    if (slots > 0 && group.sessions.length > visible) {
      addItem({
        kind: 'fold',
        key: `fold:${group.key}`,
        groupKey: group.key,
        hidden: group.sessions.length - visible,
      }, 1);
    }
  });
  return items;
}

function itemAtMouseRow(items: ViewItem[], row: number): ViewItem | undefined {
  let currentRow = LIST_MOUSE_START_ROW;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item.kind === 'header' && index > 0) currentRow += 1;
    if (row === currentRow) return item;
    currentRow += 1;
  }
  return undefined;
}

function Header({
  dashboard,
  sessions,
  width,
}: {
  dashboard: DashboardInfo;
  sessions: SessionInfo[];
  width: number;
}): React.ReactElement {
  const awaiting = sessions.filter(session => session.status === 'needs_input').length;
  const working = sessions.filter(session => session.status === 'working').length;
  const completed = sessions.filter(session =>
    session.status === 'completed' || session.status === 'failed' || session.status === 'stopped').length;
  const contextWidth = Math.max(8, width - 11);
  return (
    <Box flexDirection="column" height={3} marginBottom={1}>
      <Text>
        <Text color={CLAUDE_LOGO}>▐▛███▜▌</Text>
        {'   '}
        <Text bold>Qoder Agent Views</Text>
        <Text color={CLAUDE_GRAY}>{` v${APP_VERSION}`}</Text>
      </Text>
      <Text>
        <Text color={CLAUDE_LOGO}>▝▜</Text>
        <Text color={CLAUDE_LOGO} backgroundColor="black">█████</Text>
        <Text color={CLAUDE_LOGO}>▛▘</Text>
        {'  '}
        <Text color={CLAUDE_GRAY}>
          {truncate(`${dashboard.model} · ${compactPath(dashboard.cwd)}`, contextWidth)}
        </Text>
      </Text>
      <Text>
        <Text color={CLAUDE_LOGO}>  ▘▘ ▝▝</Text>
        {'   '}
        <Text color={CLAUDE_GRAY}>
          {`${awaiting} awaiting input · ${working} working · ${completed} completed`}
        </Text>
      </Text>
    </Box>
  );
}

function HelpGrid(): React.ReactElement {
  const rows = [
    ['shift+↑↓ to reorder', 'ctrl+r to rename', 'ctrl+s to switch views'],
    ['ctrl+j for newline', '@ to mention', 'ctrl+t to pin to top'],
    ['alt+1-9 to open', 'esc to quit', '? to close'],
  ];
  const columns = [23, 19, 0];
  return (
    <Box flexDirection="column">
      {rows.map(row => (
        <Text key={row[0]} color={CLAUDE_GRAY}>
          {'  '}
          {row.map((cell, index) => padToWidth(cell, columns[index])).join('')}
        </Text>
      ))}
    </Box>
  );
}

function ReplyPeek({
  session,
  value,
  width,
}: {
  session: SessionInfo;
  value: string;
  width: number;
}): React.ReactElement {
  const innerWidth = Math.max(8, width - 4);
  const preview = session.lastMessagePreview || session.detail || '';
  const lines = wrapText(preview, innerWidth, 3);
  return (
    <Box borderStyle="round" borderColor={CLAUDE_GRAY} flexDirection="column" paddingX={1}>
      {lines.map(line => <Text key={line} color={CLAUDE_GRAY}>{line}</Text>)}
      <Text color={CLAUDE_ATTENTION}>{`  waiting ${formatRelativeTime(session.updatedAt)}`}</Text>
      <Text> </Text>
      <Text>
        <Text color={CLAUDE_GRAY}>❯ </Text>
        {value ? <Text>{value}</Text> : null}
        <Text inverse> </Text>
      </Text>
    </Box>
  );
}

function ComposerInput({
  value,
  mode,
}: {
  value: string;
  mode: InputMode;
}): React.ReactElement {
  const placeholder = mode === 'search'
    ? 'search sessions'
    : mode === 'rename'
      ? 'rename the selected session above'
      : 'describe a task for a new session';
  if (!value) {
    return (
      <Text>
        <Text color={CLAUDE_GRAY}>❯ </Text>
        <Text inverse>{placeholder[0]}</Text>
        <Text color={CLAUDE_GRAY}>{placeholder.slice(1)}</Text>
      </Text>
    );
  }
  const lines = value.split('\n');
  return (
    <Box flexDirection="column">
      {lines.map((line, index) => (
        <Text key={index}>
          {index === 0 ? '❯ ' : '  '}
          {line}
          {index === lines.length - 1 ? <Text inverse> </Text> : null}
        </Text>
      ))}
    </Box>
  );
}

function EmptyState({
  searchQuery,
  hasSessions,
  filterMode,
  width,
}: {
  searchQuery: string;
  hasSessions: boolean;
  filterMode: SessionFilterMode;
  width: number;
}): React.ReactElement {
  if (searchQuery) {
    return (
      <Text color={CLAUDE_GRAY}>
        {`  No sessions match "${truncate(searchQuery, 40)}". Press ctrl+f, then esc to clear.`}
      </Text>
    );
  }
  if (hasSessions && filterMode === 'focus') {
    return <Text color={CLAUDE_GRAY}>{'  No sessions need attention. Press ctrl+e for recent.'}</Text>;
  }
  const lines = wrapText(
    'A different way to work with Qoder: hand off a bigger task than you would chat through, and Qoder organizes it in the sections above so you know when it needs you.',
    Math.max(20, width - 3),
    4,
  );
  return (
    <Box flexDirection="column" paddingLeft={2}>
      {lines.map(line => <Text key={line} color={CLAUDE_GRAY}>{line}</Text>)}
    </Box>
  );
}

export function App(): React.ReactElement {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const width = stdout?.columns && stdout.columns > 0 ? stdout.columns : 80;
  const termHeight = stdout?.rows && stdout.rows > 0 ? stdout.rows : 24;
  const [dashboard, setDashboard] = useState<DashboardInfo>({
    sessions: [],
    model: 'default model',
    cliVersion: '',
    cwd: process.cwd(),
    permissionLabel: 'default',
  });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [groupMode, setGroupMode] = useState<GroupMode>('folder');
  const [filterMode, setFilterMode] = useState<SessionFilterMode>(DEFAULT_FILTER_MODE);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [inputMode, setInputMode] = useState<InputMode>('composer');
  const [inputText, setInputText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [helpMode, setHelpMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteArmed, setDeleteArmed] = useState<{ key: string; at: number } | null>(null);
  const [exitArmedAt, setExitArmedAt] = useState<number | null>(null);
  const { trigger, refresh } = useAutoRefresh(REFRESH_MS);

  useEffect(() => {
    let cancelled = false;
    scanDashboard().then(result => {
      if (!cancelled) setDashboard(result);
    }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { cancelled = true; };
  }, [trigger]);

  useEffect(() => {
    if (inputMode === 'search') setSearchQuery(inputText);
  }, [inputMode, inputText]);

  const scopedSessions = useMemo(() => filterSessions(dashboard.sessions, filterMode, {
    recentDays: RECENT_DAYS,
    completedLimit: RECENT_COMPLETED_LIMIT,
  }), [dashboard.sessions, filterMode]);
  const visibleSessions = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    if (!query) return scopedSessions;
    return dashboard.sessions.filter(session => [
      session.displayName,
      session.title,
      session.detail,
      session.workingDir,
    ].some(value => value.toLocaleLowerCase().includes(query)));
  }, [dashboard.sessions, scopedSessions, searchQuery]);
  const groups = useMemo(() => createGroups(visibleSessions, groupMode), [visibleSessions, groupMode]);
  const composerHeight = inputMode === 'reply'
    ? 8
    : Math.max(1, inputText.split('\n').length);
  const hintsHeight = helpMode ? 3 : 1;
  const fixedLines = 4 + 1 + composerHeight + 1 + hintsHeight + (error ? 1 : 0);
  const items = useMemo(
    () => buildItems(groups, collapsed, expanded, sessionLineBudget(termHeight, fixedLines)),
    [groups, collapsed, expanded, termHeight, fixedLines],
  );
  const selectedIndex = selectedViewIndex(items, selectedKey);
  const selectedItem = items[selectedIndex];
  const selectedSession = selectedItem?.kind === 'session' ? selectedItem.session : undefined;

  useEffect(() => {
    if (!stdout?.isTTY) return;
    stdout.write('\u001B[?1000h\u001B[?1006h');
    return () => { stdout.write('\u001B[?1000l\u001B[?1006l'); };
  }, [stdout]);

  useLayoutEffect(() => {
    stdout?.write('\u001B[2J\u001B[H');
  }, [stdout]);

  useEffect(() => {
    if (items.length === 0) {
      setSelectedKey(null);
    } else if (!selectedKey || !items.some(item => item.key === selectedKey)) {
      setSelectedKey((items.find(item => item.kind === 'session') || items[0]).key);
    }
  }, [items, selectedKey]);

  useEffect(() => {
    if (!deleteArmed) return;
    const timer = setTimeout(() => setDeleteArmed(null), 5000);
    return () => clearTimeout(timer);
  }, [deleteArmed]);

  useEffect(() => {
    if (!exitArmedAt) return;
    const timer = setTimeout(() => setExitArmedAt(null), 2000);
    return () => clearTimeout(timer);
  }, [exitArmedAt]);

  const requestAttach = useCallback((session: SessionInfo) => {
    if (session.isPending && !session.isRunning) {
      setError('This background task did not create a Qoder session; inspect its log or delete the row.');
      return;
    }
    if (!session.tmuxName && (session.isPending || session.status === 'working')) {
      setError('This Qoder session is still working; wait for it to finish before opening or replying.');
      return;
    }
    writeFileSync(ACTION_FILE, JSON.stringify({
      type: 'attach',
      id: session.id,
      cwd: session.workingDir,
      tmuxName: session.tmuxName,
    }), { mode: 0o600 });
    exit();
  }, [exit]);

  const handleDelete = useCallback((item: ViewItem) => {
    const sessions = item.kind === 'session'
      ? [item.session]
      : item.kind === 'header'
        ? item.sessions
        : [];
    if (!deleteArmed || deleteArmed.key !== item.key || Date.now() - deleteArmed.at > 5000) {
      const running = sessions.filter(session =>
        session.isRunning || session.status === 'working');
      if (running.length > 0) {
        stopSessions(running);
        refresh();
      }
      setDeleteArmed({ key: item.key, at: Date.now() });
      return;
    }
    for (const session of sessions) killSession(session);
    hideSessions(sessions.map(session => session.id));
    setDeleteArmed(null);
    refresh();
  }, [deleteArmed, refresh]);

  const activateItem = useCallback((item: ViewItem) => {
    setSelectedKey(item.key);
    if (item.kind === 'header') {
      const groupKey = item.key.slice(7);
      setCollapsed(value => {
        const next = new Set(value);
        if (next.has(groupKey)) next.delete(groupKey);
        else next.add(groupKey);
        return next;
      });
    } else if (item.kind === 'fold') {
      setExpanded(value => new Set(value).add(item.groupKey));
    } else {
      requestAttach(item.session);
    }
  }, [requestAttach]);

  const handleInput = useCallback((input: string, key: any) => {
    setError(null);
    const mouseInput = parseMouseInput(input);
    if (mouseInput.recognized) {
      if (mouseInput.click && inputMode === 'composer' && !helpMode && !inputText) {
        const clicked = itemAtMouseRow(items, mouseInput.click.y);
        if (clicked) activateItem(clicked);
      }
      return;
    }

    if (isCtrlKey(input, key, 'c')) {
      if (exitArmedAt && Date.now() - exitArmedAt < 2000) exit();
      else setExitArmedAt(Date.now());
      return;
    }
    if (helpMode) {
      if (input === '?' || key.escape) setHelpMode(false);
      return;
    }

    if (inputMode === 'search') {
      if (key.escape) {
        setSearchQuery('');
        setInputMode('composer');
        setInputText('');
      } else if (key.return) {
        setInputMode('composer');
        setInputText('');
      } else if (key.backspace || key.delete) {
        setInputText(value => value.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setInputText(value => value + input);
      }
      return;
    }

    if (inputMode === 'rename') {
      if (key.escape) {
        setInputMode('composer');
        setInputText('');
      } else if (key.return) {
        if (selectedSession && inputText.trim()) renameSession(selectedSession.id, inputText);
        setInputMode('composer');
        setInputText('');
        refresh();
      } else if (key.backspace || key.delete) {
        setInputText(value => value.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setInputText(value => value + input);
      }
      return;
    }

    if (inputMode === 'reply') {
      if (isCtrlKey(input, key, 'x') && selectedItem) {
        handleDelete(selectedItem);
      } else if (key.escape || (input === ' ' && !inputText)) {
        setInputMode('composer');
        setInputText('');
      } else if (key.return) {
        if (!selectedSession) return;
        if (selectedSession.isRunning || selectedSession.status === 'working') {
          setError('This Qoder session is still working; wait for it to finish before replying.');
          return;
        }
        if (!inputText.trim()) {
          requestAttach(selectedSession);
          return;
        }
        try {
          replyInBackground(selectedSession, inputText.trim());
          setInputMode('composer');
          setInputText('');
          refresh();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      } else if (key.backspace || key.delete) {
        setInputText(value => value.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setInputText(value => value + input);
      }
      return;
    }

    if (key.escape) {
      if (inputText) setInputText('');
      else if (searchQuery) setSearchQuery('');
      else exit();
      return;
    }
    if (isCtrlKey(input, key, 'l')) {
      refresh();
      return;
    }
    if (isCtrlKey(input, key, 'f') && !inputText) {
      setInputMode('search');
      setInputText(searchQuery);
      return;
    }
    if (isCtrlKey(input, key, 'e') && !inputText) {
      setFilterMode(value => nextFilterMode(value));
      setSelectedKey(null);
      return;
    }
    if (isCtrlKey(input, key, 's')) {
      setGroupMode(value => GROUP_MODES[(GROUP_MODES.indexOf(value) + 1) % GROUP_MODES.length]);
      setSelectedKey(null);
      return;
    }
    if (input === '?' && !inputText) {
      setHelpMode(true);
      return;
    }
    if (isCtrlKey(input, key, 'r') && selectedSession) {
      setInputMode('rename');
      setInputText('');
      return;
    }
    if (isCtrlKey(input, key, 't') && selectedSession) {
      togglePinned(selectedSession.id);
      refresh();
      return;
    }
    if (isCtrlKey(input, key, 'x') && selectedItem) {
      handleDelete(selectedItem);
      return;
    }
    if (key.shift && (key.upArrow || key.downArrow) && !inputText && selectedSession) {
      const group = groups.find(candidate =>
        candidate.sessions.some(session => session.id === selectedSession.id));
      if (group) {
        const ids = group.sessions.map(session => session.id);
        const index = ids.indexOf(selectedSession.id);
        const target = index + (key.upArrow ? -1 : 1);
        if (target >= 0 && target < ids.length) {
          [ids[index], ids[target]] = [ids[target], ids[index]];
          reorderSessions(ids);
          refresh();
        }
      }
      return;
    }
    if (key.meta && /^[1-9]$/.test(input)) {
      const target = items.filter((item): item is SessionItem => item.kind === 'session')[Number(input) - 1];
      if (target) requestAttach(target.session);
      return;
    }
    if (!inputText && (key.upArrow || key.downArrow)) {
      const delta = key.upArrow ? -1 : 1;
      const next = Math.max(0, Math.min(items.length - 1, selectedIndex + delta));
      setSelectedKey(items[next]?.key || null);
      return;
    }
    if (input === ' ' && !inputText && selectedSession) {
      if (selectedSession.isRunning || selectedSession.status === 'working') {
        setError('This Qoder session is still working; wait for it to finish before replying.');
        return;
      }
      setInputMode('reply');
      setInputText('');
      return;
    }
    if (isCtrlKey(input, key, 'j')) {
      setInputText(value => `${value}\n`);
      return;
    }
    if (key.return) {
      if (inputText.trim()) {
        try {
          createBackgroundTask(inputText.trim(), process.cwd());
          setInputText('');
          refresh();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
        return;
      }
      if (selectedItem) activateItem(selectedItem);
      return;
    }
    if (key.backspace || key.delete) {
      setInputText(value => value.slice(0, -1));
      return;
    }
    if (input && !key.ctrl && !key.meta) {
      setInputText(value => value + input);
    }
  }, [
    activateItem,
    deleteArmed,
    exit,
    exitArmedAt,
    groups,
    handleDelete,
    helpMode,
    inputMode,
    inputText,
    items,
    refresh,
    requestAttach,
    searchQuery,
    selectedIndex,
    selectedItem,
    selectedSession,
  ]);

  useInput(handleInput);

  const maxName = Math.max(18, ...dashboard.sessions.map(session => stringWidth(session.displayName) + 2));
  const labelWidth = Math.min(Math.floor(width * 0.45), maxName);
  const armedKey = deleteArmed?.key;
  const headerIndices = items
    .map((item, index) => (item.kind === 'header' ? index : -1))
    .filter(index => index >= 0);
  const activeHeaderIndex = Math.max(-1, ...headerIndices.filter(index => index <= selectedIndex));
  const attachable = Boolean(selectedSession?.tmuxName);
  const hints = exitArmedAt
    ? `ctrl+c again to exit${dashboard.sessions.some(session => session.status === 'working') ? ' · sessions keep running' : ''}`
    : deleteArmed
      ? 'ctrl+x to confirm'
      : inputMode === 'rename'
        ? 'enter to save · esc to cancel'
        : inputMode === 'reply'
          ? inputText ? 'enter to send · esc to close' : 'enter to open · space to close · ctrl+x to delete'
          : inputMode === 'search'
            ? 'enter to apply · esc to clear search'
            : inputText
              ? 'enter to create · esc to clear'
              : selectedItem?.kind === 'header'
                ? `enter to ${selectedItem.collapsed ? 'expand' : 'collapse'} · ? for shortcuts`
                : selectedItem?.kind === 'fold'
                  ? 'enter to show all · ? for shortcuts'
                  : selectedSession
                    ? selectedSession.status === 'working'
                      ? attachable
                        ? 'enter to open · ctrl+x to stop · ? for shortcuts'
                        : 'ctrl+x to stop · ? for shortcuts'
                      : selectedSession.status === 'failed'
                        ? 'space to reply · ctrl+x to delete · ? for shortcuts'
                        : selectedSession.status === 'needs_input'
                          ? 'enter to open · space to reply · ctrl+x to delete · ? for shortcuts'
                          : 'enter to resume · space to reply · ctrl+x to delete · ? for shortcuts'
                    : '? for shortcuts';
  const divider = '─'.repeat(Math.max(1, width));

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Header dashboard={dashboard} sessions={dashboard.sessions} width={width} />
      <Box flexDirection="column" flexGrow={1}>
        {items.length === 0 ? (
          <EmptyState
            searchQuery={searchQuery.trim()}
            hasSessions={dashboard.sessions.length > 0}
            filterMode={filterMode}
            width={width}
          />
        ) : items.map((item, index) => {
          const selected = index === selectedIndex;
          if (item.kind === 'header') {
            return (
              <Box key={item.key} marginTop={index > 0 ? 1 : 0}>
                <Text bold={index === activeHeaderIndex} color={CLAUDE_GRAY}>{item.label}</Text>
              </Box>
            );
          }
          if (item.kind === 'fold') {
            return (
              <Text
                key={item.key}
                color={selected ? CLAUDE_WHITE : CLAUDE_GRAY}
                backgroundColor={selected ? CLAUDE_SELECTION_BG : undefined}
              >
                {padToWidth(`… ${item.hidden} more`, width)}
              </Text>
            );
          }
          return (
            <SessionCard
              key={item.key}
              session={item.session}
              isSelected={selected}
              labelWidth={labelWidth}
              width={width}
              showStatus={groupMode === 'folder'}
              renameDraft={inputMode === 'rename' && selected ? inputText : undefined}
              deleteArmed={armedKey === item.key}
            />
          );
        })}
      </Box>
      {error ? <Text color={CLAUDE_FAILED}>{`  ${truncate(error, Math.max(8, width - 2))}`}</Text> : null}
      <Text dimColor>{divider}</Text>
      {inputMode === 'reply' && selectedSession ? (
        <ReplyPeek session={selectedSession} value={inputText} width={width} />
      ) : (
        <ComposerInput value={inputText} mode={inputMode} />
      )}
      <Text dimColor>{divider}</Text>
      {helpMode ? (
        <HelpGrid />
      ) : (
        <Text color={CLAUDE_GRAY}>{`  ${truncate(hints, Math.max(4, width - 2))}`}</Text>
      )}
    </Box>
  );
}
