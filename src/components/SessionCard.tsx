import React from 'react';
import { Box, Text } from 'ink';
import type { SessionInfo } from '../lib/types.js';
import { formatRelativeTime, statusColor, statusIcon, truncate } from '../lib/format.js';
import { QODER_PINK } from '../lib/theme.js';

interface SessionCardProps {
  session: SessionInfo;
  isSelected: boolean;
  labelWidth: number;
  detailWidth: number;
  renameDraft?: string;
  deleteArmed?: boolean;
}

export const SessionCard = React.memo(function SessionCard({
  session,
  isSelected,
  labelWidth,
  detailWidth,
  renameDraft,
  deleteArmed,
}: SessionCardProps): React.ReactElement {
  const name = renameDraft === undefined ? session.displayName : `${renameDraft}█`;
  const detail = deleteArmed
    ? 'ctrl+x again to delete'
    : session.isPending && session.isRunning
      ? 'starting…'
      : session.detail;
  const icon = session.status === 'working' ? '●' : statusIcon(session.status);

  return (
    <Box width="100%">
      <Box width={labelWidth} flexShrink={0}>
        <Text color={isSelected ? QODER_PINK : undefined}>{isSelected ? '› ' : '  '}</Text>
        <Text
          color={statusColor(session.status)}
          bold={isSelected}
          dimColor={!isSelected && session.status === 'completed'}
        >
          {icon}
        </Text>
        <Text
          bold={isSelected}
          dimColor={!isSelected}
          inverse={renameDraft !== undefined}
          wrap="truncate"
        >
          {' '}{truncate(name, Math.max(1, labelWidth - 4))}
        </Text>
      </Box>
      <Box flexGrow={1} width={0} paddingLeft={2}>
        <Text color={deleteArmed ? 'red' : undefined} dimColor={!deleteArmed} wrap="truncate">
          {truncate(detail || ' ', detailWidth)}
        </Text>
      </Box>
      <Box width={5} flexShrink={0} paddingLeft={1} justifyContent="flex-end">
        <Text dimColor>{formatRelativeTime(session.updatedAt)}</Text>
      </Box>
    </Box>
  );
});
