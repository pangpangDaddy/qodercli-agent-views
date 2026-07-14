import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Box, Text, useApp, useInput, useStdout } from 'ink';
import { writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import stringWidth from 'string-width';
import { SessionCard } from './components/SessionCard.js';
import { useAutoRefresh } from './hooks/useAutoRefresh.js';
import {
  createBackgroundTask,
  hideSessions,
  killSession,
  renameSession,
  replyInBackground,
  togglePinned,
} from './lib/actions.js';
import { confirmSubmission } from './lib/confirmation.js';
import {
  FILTER_MODES,
  filterModeLabel,
  filterSessions,
  nextFilterMode,
  type SessionFilterMode,
} from './lib/filter.js';
import { compactPath, statusIcon, statusLabel, truncate } from './lib/format.js';
import { selectedViewIndex, sessionLineBudget } from './lib/layout.js';
import { parseMouseInput } from './lib/mouse.js';
import { ACTION_FILE } from './lib/runtime.js';
import { scanDashboard } from './lib/scanner.js';
import {
  QODER_GREEN,
  QODER_LOGO,
  QODER_MUTED,
  QODER_PINK,
  QODER_SURFACE,
} from './lib/theme.js';
import type { DashboardInfo, GroupMode, SessionInfo, SessionStatus } from './lib/types.js';

const STATUS_ORDER: SessionStatus[] = ['needs_input', 'working', 'completed'];
const GROUP_MODES: GroupMode[] = ['state', 'folder'];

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
const requestedSpinnerMs = Number(process.env.QODER_AGENT_VIEWS_SPINNER_MS);
const SPINNER_MS = Number.isFinite(requestedSpinnerMs) && requestedSpinnerMs > 0
  ? requestedSpinnerMs
  : 0;
const HEADER_HEIGHT = QODER_LOGO.length;
const LIST_MOUSE_START_ROW = HEADER_HEIGHT + 2;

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

function createGroups(
  sessions: SessionInfo[],
  mode: GroupMode,
): Array<{ key: string; label: string; sessions: SessionInfo[] }> {
  const groups: Array<{ key: string; label: string; sessions: SessionInfo[] }> = [];
  const pinned = sessions
    .filter(session => session.isPinned)
    .sort((a, b) => (a.pinOrder || 0) - (b.pinOrder || 0) || b.updatedAt - a.updatedAt);
  const regular = sessions.filter(session => !session.isPinned);

  if (pinned.length > 0) groups.push({ key: 'pinned', label: 'Pinned', sessions: pinned });

  if (mode === 'state') {
    for (const status of STATUS_ORDER) {
      const values = regular.filter(session => session.status === status);
      if (values.length > 0) groups.push({ key: status, label: statusLabel(status), sessions: values });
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
    groups.push({ key: `folder:${folder}`, label: compactPath(folder), sessions: values });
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

function itemAtMouseRow(
  items: ViewItem[],
  row: number,
  selectedIndex: number,
  deleteArmed: { key: string; at: number } | null,
): ViewItem | undefined {
  let currentRow = LIST_MOUSE_START_ROW;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item.kind === 'header' && index > 0) currentRow += 1;
    if (row === currentRow) return item;
    currentRow += 1;
    if (item.kind === 'header' && index === selectedIndex && deleteArmed?.key === item.key) {
      currentRow += 1;
    }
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
  const completed = sessions.filter(session => session.status === 'completed').length;
  const version = dashboard.cliVersion ? `v${dashboard.cliVersion.replace(/^v/, '')}` : '';
  const hasLogo = width >= 64;
  const contentWidth = Math.max(20, width - (hasLogo ? 16 : 2));
  const scope = sessions.length === dashboard.sessions.length
    ? `${sessions.length} total`
    : `${sessions.length} shown of ${dashboard.sessions.length}`;
  const status = `${scope} · ${awaiting} awaiting input · ${working} working · ${completed} completed`;

  return (
    <Box gap={3} height={HEADER_HEIGHT} marginBottom={1}>
      {hasLogo ? (
        <Box flexDirection="column" width={12}>
          {QODER_LOGO.map(line => (
            <Text key={line} color={QODER_GREEN}>{line}</Text>
          ))}
        </Box>
      ) : null}
      <Box flexDirection="column" width={contentWidth}>
        <Text> </Text>
        <Text> </Text>
        <Text>
          <Text bold>Qoder Agent Views</Text>
          {hasLogo && version ? <Text dimColor>{` · Qoder CLI ${version}`}</Text> : null}
        </Text>
        <Text> </Text>
        <Text><Text bold>Sessions</Text><Text dimColor>{`  ${truncate(status, Math.max(8, contentWidth - 10))}`}</Text></Text>
      </Box>
    </Box>
  );
}

function GroupHeader({
  item,
  selected,
  frame,
  width,
}: {
  item: HeaderItem;
  selected: boolean;
  frame: number;
  width: number;
}): React.ReactElement {
  const groupKey = item.key.slice(7);
  const status = STATUS_ORDER.find(value => value === groupKey);
  const accent = status === 'needs_input'
    ? 'yellow'
    : status === 'working'
      ? QODER_GREEN
      : QODER_MUTED;
  const icon = status
    ? status === 'working' && SPINNER_MS === 0 ? '●' : statusIcon(status, frame)
    : groupKey === 'pinned'
      ? '◆'
      : '▣';
  const label = status
    ? item.label
    : truncate(item.label, Math.max(12, Math.floor(width * 0.6)));
  const lead = `${selected ? '› ' : '  '}${item.collapsed ? '▸' : '▾'} ${icon} ${label}  ${item.sessions.length}  `;
  const divider = '─'.repeat(Math.max(6, Math.min(32, width - stringWidth(lead) - 2)));

  return (
    <Text bold color={accent}>
      {lead}<Text dimColor>{divider}</Text>
    </Text>
  );
}

function ShortcutHelp({ selected }: { selected?: SessionInfo }): React.ReactElement {
  return (
    <Box paddingX={2} flexDirection="row" gap={4}>
      <Box flexDirection="column">
        <Text dimColor>ctrl+r to rename</Text>
        <Text dimColor>ctrl+s state/folder</Text>
        <Text dimColor>ctrl+e filter scope</Text>
        <Text dimColor>{selected?.isPinned ? 'ctrl+t to unpin' : 'ctrl+t to pin to top'}</Text>
        <Text dimColor>ctrl+l to refresh</Text>
        <Text dimColor>ctrl+f to search</Text>
      </Box>
      <Box flexDirection="column">
        <Text dimColor>space to reply</Text>
        <Text dimColor>alt+1-9 to open</Text>
        <Text dimColor>ctrl+↓ focus input</Text>
        <Text dimColor>ctrl+↑ focus list</Text>
        <Text dimColor>enter twice to create</Text>
        <Text dimColor>esc to quit</Text>
      </Box>
    </Box>
  );
}

function DashboardFooter({
  action,
  dashboard,
  filterMode,
  groupMode,
  sessions,
  searching,
  width,
}: {
  action: string;
  dashboard: DashboardInfo;
  filterMode: SessionFilterMode;
  groupMode: GroupMode;
  sessions: SessionInfo[];
  searching: boolean;
  width: number;
}): React.ReactElement {
  const showShortcut = width >= 44;
  const cleanAction = action
    .replace(/ · \? shortcuts$/, '')
    .replace(/^\? shortcuts$/, '') || '↑/↓ to navigate';
  const actionWidth = Math.max(10, width - (showShortcut ? 20 : 2));
  const scopeLabel = searching
    ? `Search ${sessions.length}/${dashboard.sessions.length}`
    : `${filterModeLabel(filterMode)} ${sessions.length}/${dashboard.sessions.length}`;
  const nextView = groupMode === 'state' ? 'Folder' : 'State';
  const nextScope = filterModeLabel(nextFilterMode(filterMode));
  const metadata = searching
    ? `${scopeLabel}  ·  includes all loaded sessions  ·  ${dashboard.model}  ·  ${dashboard.permissionLabel}`
    : `${scopeLabel}  ·  Ctrl+E to ${nextScope}  ·  Ctrl+S to ${nextView} View  ·  ${dashboard.model}  ·  ${dashboard.permissionLabel}`;

  return (
    <Box flexDirection="column">
      <Box paddingX={1} height={1}>
        <Text dimColor>{truncate(cleanAction, actionWidth)}</Text>
        <Box flexGrow={1} />
        {showShortcut ? <Text dimColor>? for shortcuts</Text> : null}
      </Box>
      <Text dimColor>{'─'.repeat(Math.max(1, width - 1))}</Text>
      <Box paddingX={1} height={1}>
        <Text dimColor>{truncate(metadata, Math.max(10, width - 3))}</Text>
      </Box>
    </Box>
  );
}

function Composer({
  value,
  mode,
  selected,
  error,
  focused,
  confirming,
  width,
}: {
  value: string;
  mode: InputMode;
  selected?: SessionInfo;
  error: string | null;
  focused: boolean;
  confirming: boolean;
  width: number;
}): React.ReactElement {
  const placeholder = mode === 'reply'
    ? 'Reply to this session'
    : mode === 'search'
      ? 'Search sessions'
      : 'Type a task or @path/to/file';
  const accent = confirming ? 'yellow' : QODER_PINK;
  const bar = Math.max(1, width - 1);
  const inputWidth = Math.max(8, width - 7);
  const display = mode === 'rename'
    ? 'rename above'
    : value
      ? truncate(value, inputWidth)
      : placeholder;
  const cursor = '█';
  const cursorColor = focused ? 'white' : QODER_MUTED;
  const occupied = 3 + stringWidth(display) + 1 + (value || mode === 'rename' ? 0 : 1);
  const fill = ' '.repeat(Math.max(0, bar - occupied));
  return (
    <Box flexDirection="column" flexShrink={0}>
      {mode === 'reply' && selected?.lastMessagePreview ? (
        <Text dimColor>  ↳ {truncate(selected.lastMessagePreview.replace(/\n/g, ' '), inputWidth)}</Text>
      ) : null}
      {error ? <Text color="red">  {truncate(error, Math.max(10, width - 4))}</Text> : null}
      <Text backgroundColor={QODER_SURFACE}>{' '.repeat(bar)}</Text>
      <Text backgroundColor={QODER_SURFACE}>
        {' '}<Text color={accent}>{'> '}</Text>
        {value || mode === 'rename' ? (
          <><Text dimColor={mode === 'rename'}>{display}</Text><Text color={cursorColor}>{cursor}</Text></>
        ) : (
          <><Text color={cursorColor}>{cursor}</Text>{' '}<Text dimColor>{display}</Text></>
        )}
        {fill}
      </Text>
      <Text backgroundColor={QODER_SURFACE}>{' '.repeat(bar)}</Text>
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
  const [groupMode, setGroupMode] = useState<GroupMode>('state');
  const [filterMode, setFilterMode] = useState<SessionFilterMode>(DEFAULT_FILTER_MODE);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [inputMode, setInputMode] = useState<InputMode>('composer');
  const [inputText, setInputText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerFocused, setComposerFocused] = useState(false);
  const [createArmedText, setCreateArmedText] = useState<string | null>(null);
  const [helpMode, setHelpMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteArmed, setDeleteArmed] = useState<{ key: string; at: number } | null>(null);
  const [exitArmedAt, setExitArmedAt] = useState<number | null>(null);
  const [frame, setFrame] = useState(0);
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
    if (SPINNER_MS === 0 || !dashboard.sessions.some(session => session.status === 'working')) return;
    const timer = setInterval(() => setFrame(value => value + 1), SPINNER_MS);
    return () => clearInterval(timer);
  }, [dashboard.sessions]);

  useEffect(() => {
    if (createArmedText && (inputMode !== 'composer' || createArmedText !== inputText.trim())) {
      setCreateArmedText(null);
    }
  }, [createArmedText, inputMode, inputText]);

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
  const fixedLines = 14
    + (inputMode === 'reply' ? 1 : 0)
    + (helpMode ? 3 : 0)
    + (error ? 1 : 0)
    + (deleteArmed?.key.startsWith('header:') ? 1 : 0);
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
    const interactiveTmux = session.tmuxName && !session.tmuxName.startsWith('qoder-agent-');
    if (session.isPending) {
      setError(session.isRunning
        ? 'This Qoder session is still starting; wait for it to finish before opening.'
        : 'This background task did not create a Qoder session; inspect its log or delete the row.');
      return;
    }
    if (session.status === 'working' && !interactiveTmux) {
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
    if (!deleteArmed || deleteArmed.key !== item.key || Date.now() - deleteArmed.at > 5000) {
      setDeleteArmed({ key: item.key, at: Date.now() });
      return;
    }
    const sessions = item.kind === 'session' ? [item.session] : item.kind === 'header' ? item.sessions : [];
    for (const session of sessions) killSession(session);
    hideSessions(sessions.map(session => session.id));
    setDeleteArmed(null);
    refresh();
  }, [deleteArmed, refresh]);

  const activateItem = useCallback((item: ViewItem) => {
    setComposerFocused(false);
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
        const clicked = itemAtMouseRow(items, mouseInput.click.y, selectedIndex, deleteArmed);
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
        setComposerFocused(false);
      } else if (key.return) {
        setInputMode('composer');
        setInputText('');
        setComposerFocused(false);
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
        if (selectedSession) renameSession(selectedSession.id, inputText);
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
        setComposerFocused(false);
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
          setComposerFocused(false);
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
      if (createArmedText) setCreateArmedText(null);
      else if (inputText) setInputText('');
      else if (searchQuery) setSearchQuery('');
      else exit();
      return;
    }
    if (key.ctrl && key.downArrow) {
      setComposerFocused(true);
      return;
    }
    if (key.ctrl && key.upArrow) {
      setComposerFocused(false);
      return;
    }
    if (isCtrlKey(input, key, 'l')) {
      refresh();
      return;
    }
    if (isCtrlKey(input, key, 'f') && !inputText) {
      setInputMode('search');
      setInputText(searchQuery);
      setComposerFocused(true);
      return;
    }
    if (isCtrlKey(input, key, 'e') && !inputText) {
      setFilterMode(value => nextFilterMode(value));
      setComposerFocused(false);
      setSelectedKey(null);
      return;
    }
    if (isCtrlKey(input, key, 's')) {
      setGroupMode(value => GROUP_MODES[(GROUP_MODES.indexOf(value) + 1) % GROUP_MODES.length]);
      setComposerFocused(false);
      setSelectedKey(null);
      return;
    }
    if (input === '?' && !inputText) {
      setHelpMode(true);
      return;
    }
    if (isCtrlKey(input, key, 'r') && selectedSession) {
      setInputMode('rename');
      setInputText(selectedSession.displayName);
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
    if (key.meta && /^[1-9]$/.test(input)) {
      const target = items.filter((item): item is SessionItem => item.kind === 'session')[Number(input) - 1];
      if (target) requestAttach(target.session);
      return;
    }
    if (!inputText && (key.upArrow || key.downArrow)) {
      setComposerFocused(false);
      const delta = key.upArrow ? -1 : 1;
      const next = Math.max(0, Math.min(items.length - 1, selectedIndex + delta));
      setSelectedKey(items[next]?.key || null);
      return;
    }
    if (input === ' ' && !inputText && composerFocused) return;
    if (input === ' ' && !inputText && selectedSession) {
      if (selectedSession.isRunning || selectedSession.status === 'working') {
        setError('This Qoder session is still working; wait for it to finish before replying.');
        return;
      }
      setInputMode('reply');
      setInputText('');
      setComposerFocused(true);
      return;
    }
    if (key.return) {
      if (inputText.trim()) {
        const confirmation = confirmSubmission(inputText, createArmedText);
        if (!confirmation.confirmed) {
          setCreateArmedText(confirmation.armedPrompt);
          return;
        }
        try {
          createBackgroundTask(inputText.trim(), process.cwd());
          setInputText('');
          setCreateArmedText(null);
          setComposerFocused(false);
          refresh();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
        return;
      }
      if (!composerFocused && selectedItem) activateItem(selectedItem);
      return;
    }
    if (key.backspace || key.delete) {
      setComposerFocused(true);
      setInputText(value => value.slice(0, -1));
      return;
    }
    if (input && !key.ctrl && !key.meta) {
      setComposerFocused(true);
      setInputText(value => value + input);
    }
  }, [
    activateItem,
    composerFocused,
    createArmedText,
    deleteArmed,
    exit,
    exitArmedAt,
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

  const maxName = Math.max(18, ...dashboard.sessions.map(session => stringWidth(session.displayName) + 4));
  const labelWidth = Math.min(Math.floor(width * 0.52), maxName);
  const detailWidth = Math.max(8, width - labelWidth - 7);
  const armedKey = deleteArmed?.key;
  const headerDeleteArmed = !composerFocused && selectedItem?.kind === 'header' && armedKey === selectedItem.key;
  const footerAction = exitArmedAt
    ? `Press Ctrl-C again to exit${dashboard.sessions.some(session => session.status !== 'completed') ? ' · sessions keep running' : ''}`
    : deleteArmed
      ? 'ctrl+x to confirm'
      : inputMode === 'rename'
        ? 'enter to save · esc to cancel'
        : inputMode === 'reply'
          ? inputText ? 'enter to send · esc to close' : 'enter to open · space to close · ctrl+x to delete'
          : inputMode === 'search'
            ? 'enter to apply · esc to clear search'
          : inputText
            ? createArmedText === inputText.trim() ? 'enter again to create · esc to edit' : 'enter to confirm · esc to clear'
            : composerFocused
              ? 'input focused · ctrl+↑ to list · ? shortcuts'
              : selectedItem?.kind === 'header'
                ? `enter to ${selectedItem.collapsed ? 'expand' : 'collapse'} · ? shortcuts`
                : selectedItem?.kind === 'fold'
                  ? 'enter to show all · ? shortcuts'
                  : selectedSession
                    ? selectedSession.status === 'working' && (!selectedSession.tmuxName || selectedSession.tmuxName.startsWith('qoder-agent-'))
                      ? 'session is working · wait to open or reply · ? shortcuts'
                      : 'enter to open · space to reply · ? shortcuts'
                    : '? shortcuts';
  const shellUser = process.env.USER || process.env.LOGNAME || 'user';
  const shellHost = hostname();
  const shellPathWidth = Math.max(4, width - stringWidth(`[${shellUser}@${shellHost} ]`) - 2);
  const shellPath = truncate(dashboard.cwd, shellPathWidth);

  return (
    <Box flexDirection="column" flexGrow={1} paddingTop={1}>
      <Header dashboard={dashboard} sessions={visibleSessions} width={width} />
      <Box flexDirection="column" flexGrow={1}>
        {items.length === 0 ? (
          <Box paddingLeft={1}>
            <Text dimColor>
              {searchQuery
                ? `No sessions match "${truncate(searchQuery, 40)}". Press Ctrl-F, then Esc to clear.`
                : dashboard.sessions.length > 0 && filterMode === 'focus'
                  ? 'No sessions need attention. Press Ctrl-E to switch to Recent.'
                  : 'No Qoder sessions yet. Describe a task below to start one.'}
            </Text>
          </Box>
        ) : items.map((item, index) => {
          const selected = !composerFocused && index === selectedIndex;
          if (item.kind === 'header') {
            return (
              <Box key={item.key} marginTop={index > 0 ? 1 : 0} flexDirection="column">
                <GroupHeader item={item} selected={selected} frame={frame} width={width} />
                {headerDeleteArmed && selected ? <Text color="red">    ctrl+x again to delete all</Text> : null}
              </Box>
            );
          }
          if (item.kind === 'fold') {
            return (
              <Text key={item.key} bold={selected} dimColor={!selected}>
                <Text color={selected ? QODER_PINK : undefined}>{selected ? '› ' : '  '}</Text>
                … {item.hidden} more
              </Text>
            );
          }
          return (
            <SessionCard
              key={item.key}
              session={item.session}
              isSelected={selected}
              labelWidth={labelWidth}
              detailWidth={detailWidth}
              renameDraft={inputMode === 'rename' && selected ? inputText : undefined}
              deleteArmed={armedKey === item.key}
            />
          );
        })}
      </Box>
      {helpMode ? (
        <ShortcutHelp selected={selectedSession} />
      ) : (
        <DashboardFooter
          action={footerAction}
          dashboard={dashboard}
          filterMode={filterMode}
          groupMode={groupMode}
          sessions={visibleSessions}
          searching={Boolean(searchQuery.trim())}
          width={width}
        />
      )}
      <Composer
        value={inputText}
        mode={inputMode}
        selected={selectedSession}
        error={error}
        focused={inputMode !== 'composer' || composerFocused}
        confirming={inputMode === 'composer' && createArmedText === inputText.trim()}
        width={width}
      />
      <Box paddingLeft={1} height={1}>
        <Text>
          <Text dimColor>[</Text>
          <Text color={QODER_GREEN}>{shellUser}</Text>
          <Text color={QODER_PINK}>@{shellHost}</Text>
          {' '}<Text underline dimColor>{shellPath}</Text>
          <Text dimColor>]</Text>
        </Text>
      </Box>
    </Box>
  );
}
