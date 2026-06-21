import React, { useState, useEffect, useCallback } from 'react';
import { Box, Text, useInput, useApp, useStdout } from 'ink';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { SessionCard } from './components/SessionCard.js';
import { useAutoRefresh } from './hooks/useAutoRefresh.js';
import { scanSessions } from './lib/scanner.js';
import { countByStatus, countRunningAgents } from './lib/format.js';
import type { SessionInfo, SessionStatus, FilterMode } from './lib/types.js';

const STATUS_ORDER: SessionStatus[] = ['working', 'needs_input', 'completed'];
const RESUME_FILE = '/tmp/qoder-agent-views-resume';
const CLOSED_FILE = '/tmp/qoder-agent-views-closed';
const RECENT_THRESHOLD_MS = 7 * 86_400_000;

export function App(): React.ReactElement {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const terminalWidth = stdout?.columns ?? 120;
  const termHeight = stdout?.rows ?? 40;

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [inputMode, setInputMode] = useState(false);
  const [inputText, setInputText] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [helpMode, setHelpMode] = useState(false);
  const [sortByFolder, setSortByFolder] = useState(false);
  const [closedIds, setClosedIds] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const { trigger, refreshing, refresh } = useAutoRefresh(3000);

  useEffect(() => {
    let cancelled = false;
    scanSessions().then(result => {
      if (cancelled) return;
      setSessions(result);
    });
    return () => { cancelled = true; };
  }, [trigger]);

  // Load closed session IDs from file
  useEffect(() => {
    if (existsSync(CLOSED_FILE)) {
      try {
        const ids = JSON.parse(readFileSync(CLOSED_FILE, 'utf8'));
        setClosedIds(new Set(ids));
      } catch {}
    }
  }, []);

  // Filter: only show active/recent sessions (like Claude agents), unless showAll is toggled
  const visibleSessions = sessions.filter(s => {
    if (closedIds.has(s.id)) return false;
    if (showAll) return true;
    if (s.status === 'working' || s.status === 'needs_input') return true;
    return Date.now() - s.updatedAt < RECENT_THRESHOLD_MS;
  });

  const filterQuery = inputMode ? inputText : '';
  const filteredSessions = visibleSessions.filter(s => {
    if (filterMode !== 'all' && s.status !== filterMode) return false;
    if (filterQuery) {
      const q = filterQuery.toLowerCase();
      if (!s.title.toLowerCase().includes(q) && !s.workingDir.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const clampedIndex = Math.min(selectedIndex, Math.max(0, filteredSessions.length - 1));

  useEffect(() => {
    if (selectedIndex > filteredSessions.length - 1) {
      setSelectedIndex(Math.max(0, filteredSessions.length - 1));
    }
  }, [filteredSessions.length, selectedIndex]);

  const handleInput = useCallback((input: string, key: any) => {
    if (helpMode) {
      if (key.escape || input === '?' || input === 'q') setHelpMode(false);
      return;
    }

    if (inputMode) {
      if (key.escape) { setInputMode(false); setInputText(''); }
      else if (key.return) { setInputMode(false); setInputText(''); }
      else if (key.backspace || key.delete) { setInputText(t => t.slice(0, -1)); }
      else if (input && !key.ctrl && !key.meta && input.length === 1) { setInputText(t => t + input); }
      return;
    }

    if (input === 'q' || key.escape) { exit(); return; }
    if (input === '?') { setHelpMode(true); return; }
    if (input === 'r') { refresh(); return; }
    if (input === '/') { setInputMode(true); setInputText(''); return; }
    if (input === ' ') { setPreviewMode(p => !p); return; }
    if (input === 'a') { setShowAll(s => !s); setSelectedIndex(0); return; }
    if (input === 'f') {
      const modes: FilterMode[] = ['all', 'working', 'needs_input', 'completed'];
      const idx = modes.indexOf(filterMode);
      setFilterMode(modes[(idx + 1) % modes.length]);
      setSelectedIndex(0);
      return;
    }
    if (key.ctrl && input === 's') { setSortByFolder(s => !s); return; }

    if (filteredSessions.length === 0) return;

    if (key.upArrow) setSelectedIndex(idx => Math.max(0, idx - 1));
    else if (key.downArrow) setSelectedIndex(idx => Math.min(filteredSessions.length - 1, idx + 1));
    else if (key.rightArrow || key.return) {
      const session = filteredSessions[clampedIndex];
      if (session) {
        const cwd = session.workingDir || '.';
        const home = process.env.HOME || '/home/lemual.flm';
        const cmd = `${home}/.local/bin/qodercli.real --resume ${session.id} --cwd ${cwd}`;
        writeFileSync(RESUME_FILE, `${session.id}|${cmd}`);
        exit();
      }
    }
    else if (key.ctrl && input === 'x') {
      const session = filteredSessions[clampedIndex];
      if (session) {
        // Kill tmux session if running
        try { execSync(`tmux kill-session -t qoder-${session.id.slice(0, 8)} 2>/dev/null`, { stdio: 'ignore' }); } catch {}
        const newClosed = new Set(closedIds);
        newClosed.add(session.id);
        setClosedIds(newClosed);
        writeFileSync(CLOSED_FILE, JSON.stringify([...newClosed]));
        setSelectedIndex(idx => Math.max(0, idx - 1));
      }
    }
  }, [helpMode, inputMode, filterMode, filteredSessions, clampedIndex, closedIds, exit, refresh]);

  useInput(handleInput);

  const workingCount = countByStatus(visibleSessions, 'working');
  const needsInputCount = countByStatus(visibleSessions, 'needs_input');
  const completedCount = countByStatus(visibleSessions, 'completed');
  const runningAgents = countRunningAgents(visibleSessions);

  const activeSections = STATUS_ORDER.filter(s => filteredSessions.some(fs => fs.status === s));
  const maxVisible = Math.max(3, termHeight - 3 - activeSections.length - activeSections.length - 2);

  let flatIndex = 0;
  let visibleCount = 0;

  const labels: Record<SessionStatus, string> = {
    working: 'Working',
    needs_input: 'Needs input',
    completed: 'Completed',
  };
  const colors: Record<SessionStatus, string> = {
    working: 'green',
    needs_input: 'yellow',
    completed: 'gray',
  };

  return (
    <Box flexDirection="column">
      {/* Header */}
      <Box justifyContent="space-between">
        <Box gap={1}>
          <Text bold color="cyan">Qoder Agent Views</Text>
          <Text color="gray" dimColor>{refreshing ? '⟳' : '◉'}</Text>
          {sortByFolder && <Text color="blue" dimColor>[folder]</Text>}
          {showAll && <Text color="magenta" dimColor>[all]</Text>}
        </Box>
        <Box gap={1}>
          {workingCount > 0 && <Text color="green" bold>● {workingCount}</Text>}
          {needsInputCount > 0 && <Text color="yellow" bold>! {needsInputCount}</Text>}
          <Text color="gray">✓ {completedCount}</Text>
          {runningAgents > 0 && <Text color="green"> ◐{runningAgents}</Text>}
          {!showAll && <Text color="gray" dimColor>a:show all</Text>}
        </Box>
      </Box>

      {/* Help overlay */}
      {helpMode ? (
        <Box flexDirection="column" paddingX={1} paddingY={1} borderStyle="single" borderColor="cyan">
          <Text bold color="cyan">Keyboard Shortcuts</Text>
          <Text color="white">  ↑↓         Navigate sessions</Text>
          <Text color="white">  → / Enter  Attach to session (create or re-attach)</Text>
          <Text color="white">  ←          Detach — return to dashboard (session keeps running)</Text>
          <Text color="white">  Space      Toggle quick preview</Text>
          <Text color="white">  Ctrl+X     Close session (stops background process + removes)</Text>
          <Text color="white">  /          Search / filter</Text>
          <Text color="white">  f          Cycle filter mode</Text>
          <Text color="white">  a          Toggle show all / active only</Text>
          <Text color="white">  Ctrl+S     Toggle sort by status/folder</Text>
          <Text color="white">  r          Manual refresh</Text>
          <Text color="white">  ?          Show this help</Text>
          <Text color="white">  q          Quit</Text>
          <Text color="gray" dimColor>  ▶ = running in background  BG = background tag</Text>
          <Text color="gray" dimColor>  Press ? or Esc to close</Text>
        </Box>
      ) : (
        /* Session list */
        <Box flexDirection="column">
          {filteredSessions.length === 0 && (
            <Box paddingX={1} paddingY={1}>
              <Text color="gray" italic>
                {inputMode && inputText ? `No matches for "${inputText}"` :
                 !showAll ? 'No active sessions. Press "a" to show all.' : 'No sessions found'}
              </Text>
            </Box>
          )}

          {STATUS_ORDER.map(status => {
            let statusSessions = filteredSessions.filter(s => s.status === status);
            if (statusSessions.length === 0) return null;

            if (sortByFolder) {
              statusSessions = [...statusSessions].sort((a, b) => a.workingDir.localeCompare(b.workingDir));
            }

            const remaining = maxVisible - visibleCount;
            const shown = statusSessions.slice(0, Math.max(0, remaining));
            visibleCount += shown.length;

            return (
              <Box key={status} flexDirection="column">
                <Text color={colors[status]} bold>
                  {' '}{labels[status]} ({statusSessions.length})
                </Text>
                {shown.map(session => {
                  const idx = flatIndex++;
                  const isSelected = idx === clampedIndex;
                  return (
                    <SessionCard
                      key={session.id}
                      session={sessions.find(s => s.id === session.id) || session}
                      isSelected={isSelected}
                      showPreview={isSelected && previewMode}
                      width={terminalWidth}
                    />
                  );
                })}
                {statusSessions.length > shown.length && (
                  <Text color="gray" dimColor>  ...{statusSessions.length - shown.length} more</Text>
                )}
              </Box>
            );
          })}
        </Box>
      )}

      {/* Bottom input / status bar */}
      <Box>
        {inputMode ? (
          <Box borderStyle="single" borderColor="cyan" width={terminalWidth}>
            <Text color="cyan">{' / '}</Text>
            <Text color="white">{inputText}</Text>
            <Text color="gray" dimColor>  (filter sessions, Enter to apply, Esc to cancel)</Text>
          </Box>
        ) : (
          <Text color="gray" dimColor>
            {` ↑↓ Navigate  → Attach  ← Detach  Space Preview  Ctrl+X Close  / Search  f Filter:${filterMode}  a ${showAll ? 'Active' : 'All'}  ? Help  q Quit`}
          </Text>
        )}
      </Box>
    </Box>
  );
}
