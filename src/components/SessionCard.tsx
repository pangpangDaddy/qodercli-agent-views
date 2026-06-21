import React from 'react';
import { Text, Box } from 'ink';
import type { SessionInfo } from '../lib/types.js';
import { getSessionStatusIcon, getSessionStatusColor, truncate, formatRelativeTime } from '../lib/format.js';

interface SessionCardProps {
  session: SessionInfo;
  isSelected: boolean;
  width: number;
  showPreview: boolean;
}

export function SessionCard({ session, isSelected, width, showPreview }: SessionCardProps): React.ReactElement {
  const icon = session.isRunning ? '▶' : getSessionStatusIcon(session.status);
  const color = session.isRunning ? 'green' : getSessionStatusColor(session.status);
  const titleMax = width - 30;
  const agentCount = session.agents.length;
  const runningAgents = session.agents.filter(a => a.status === 'running').length;
  const ctxPct = Math.round(session.contextUsageRatio * 100);
  const timeStr = formatRelativeTime(session.updatedAt);
  const dirName = session.workingDir.split('/').pop() || session.workingDir;

  return (
    <Box flexDirection="column">
      <Box>
        <Text color={isSelected ? 'black' : color} backgroundColor={isSelected ? 'white' : undefined}>
          {` ${icon} `}
        </Text>
        <Box flexGrow={1} overflow="hidden">
          <Text bold={isSelected} color={isSelected ? 'black' : (session.isRunning ? 'green' : 'white')} backgroundColor={isSelected ? 'white' : undefined}>
            {truncate(session.title, titleMax)}
          </Text>
        </Box>
        {session.isRunning && (
          <Box width={4}>
            <Text color={isSelected ? 'black' : 'green'} bold backgroundColor={isSelected ? 'white' : undefined}>BG</Text>
          </Box>
        )}
        {!session.isRunning && agentCount > 0 && (
          <Box width={5}>
            <Text color={isSelected ? 'black' : 'cyan'} backgroundColor={isSelected ? 'white' : undefined}>
              {`${agentCount}ag `}
            </Text>
          </Box>
        )}
        {!session.isRunning && agentCount === 0 && <Box width={5} />}
        {!session.isRunning && (
          <Box width={6}>
            <Text color={isSelected ? 'black' : (ctxPct > 80 ? 'red' : ctxPct > 50 ? 'yellow' : 'gray')} backgroundColor={isSelected ? 'white' : undefined}>
              {ctxPct > 0 ? `${ctxPct}%` : '     '}
            </Text>
          </Box>
        )}
        <Box width={5}>
          <Text color={isSelected ? 'black' : 'gray'} backgroundColor={isSelected ? 'white' : undefined}>
            {timeStr}
          </Text>
        </Box>
      </Box>
      {(isSelected || showPreview) && (
        <Box paddingLeft={3}>
          <Text color="gray" dimColor>
            {dirName} · {session.totalModelCalls} model · {session.totalToolCalls} tool
            {session.isRunning ? <Text color="green" bold> · running in background</Text> : null}
            {runningAgents > 0 ? <Text color="green"> · {runningAgents} agents</Text> : null}
            {' · '}{truncate(session.id, 20)}
          </Text>
        </Box>
      )}
      {showPreview && session.lastMessagePreview && (
        <Box paddingLeft={3}>
          <Text color="white" dimColor>
            {truncate(session.lastMessagePreview.replace(/\n/g, ' ').trim(), width - 6)}
          </Text>
        </Box>
      )}
    </Box>
  );
}
