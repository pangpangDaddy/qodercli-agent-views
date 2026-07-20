import React from 'react';
import { Text } from 'ink';
import stringWidth from 'string-width';
import type { SessionInfo } from '../lib/types.js';
import {
  formatRelativeTime,
  padToWidth,
  statusColor,
  statusIcon,
  statusLabel,
  truncate,
} from '../lib/format.js';
import {
  CLAUDE_FAILED,
  CLAUDE_GRAY,
  CLAUDE_SELECTION_BG,
  CLAUDE_WHITE,
} from '../lib/theme.js';

interface SessionCardProps {
  session: SessionInfo;
  isSelected: boolean;
  labelWidth: number;
  width: number;
  showStatus: boolean;
  renameDraft?: string;
  deleteArmed?: boolean;
}

export const SessionCard = React.memo(function SessionCard({
  session,
  isSelected,
  labelWidth,
  width,
  showStatus,
  renameDraft,
  deleteArmed,
}: SessionCardProps): React.ReactElement {
  const bg = isSelected ? CLAUDE_SELECTION_BG : undefined;
  const icon = statusIcon(session.status);
  const iconColor = statusColor(session.status);
  const renaming = renameDraft !== undefined;
  const name = renaming ? renameDraft : session.displayName;
  const detail = deleteArmed
    ? session.isRunning || session.status === 'working' || session.status === 'stopped'
      ? 'stopped · ctrl+x again to delete'
      : 'ctrl+x again to delete'
    : session.isPending && session.isRunning
      ? 'starting…'
      : session.detail;

  if (!showStatus) {
    const rightWidth = Math.min(stringWidth(detail), Math.max(8, Math.floor(width * 0.3)));
    const clippedRight = truncate(detail, rightWidth);
    const leftMax = Math.max(2, width - stringWidth(clippedRight) - 1);
    const middle = renaming || session.title === session.displayName ? '' : session.title;
    const clippedName = truncate(name, Math.max(0, leftMax - 2));
    const middleWidth = Math.max(0, leftMax - 2 - stringWidth(clippedName) - (middle ? 1 : 0));
    const clippedMiddle = truncate(middle, middleWidth);
    const leftWidth = Math.min(
      leftMax,
      2 + stringWidth(clippedName) + (clippedMiddle ? 1 + stringWidth(clippedMiddle) : 0) + (renaming ? 1 : 0),
    );
    const fillWidth = Math.max(1, width - leftWidth - stringWidth(clippedRight));
    const resting = session.status === 'completed'
      || session.status === 'failed'
      || session.status === 'stopped';
    return (
      <Text wrap="truncate-end">
        <Text color={iconColor} backgroundColor={bg}>{icon} </Text>
        <Text
          bold
          color={isSelected || !resting ? CLAUDE_WHITE : CLAUDE_GRAY}
          backgroundColor={bg}
        >
          {clippedName}
        </Text>
        {renaming ? <Text inverse backgroundColor={bg}> </Text> : null}
        {clippedMiddle ? (
          <Text color={CLAUDE_GRAY} backgroundColor={bg}>{` ${clippedMiddle}`}</Text>
        ) : null}
        <Text backgroundColor={bg}>{' '.repeat(fillWidth)}</Text>
        <Text color={deleteArmed ? CLAUDE_FAILED : CLAUDE_GRAY} backgroundColor={bg}>
          {clippedRight}
        </Text>
      </Text>
    );
  }

  const time = formatRelativeTime(session.updatedAt);
  const statusPart = ` ${statusLabel(session.status)} · `;
  const fixedWidth = 2 + labelWidth + stringWidth(statusPart) + stringWidth(time);
  const detailWidth = Math.max(0, width - fixedWidth - 1);
  const clippedDetail = truncate(detail, detailWidth);
  const fillWidth = Math.max(
    0,
    width - fixedWidth - stringWidth(clippedDetail),
  );

  return (
    <Text wrap="truncate-end">
      <Text color={iconColor} backgroundColor={bg}>{icon} </Text>
      {renaming ? (
        <>
          <Text color={CLAUDE_WHITE} backgroundColor={bg}>
            {truncate(name, Math.max(0, labelWidth - 1))}
          </Text>
          <Text inverse backgroundColor={bg}> </Text>
          <Text backgroundColor={bg}>
            {' '.repeat(Math.max(0, labelWidth - 1 - stringWidth(truncate(name, Math.max(0, labelWidth - 1)))))}
          </Text>
        </>
      ) : (
        <Text color={isSelected ? CLAUDE_WHITE : CLAUDE_GRAY} backgroundColor={bg}>
          {padToWidth(name, labelWidth)}
        </Text>
      )}
      <Text backgroundColor={bg}>{' '}</Text>
      <Text color={iconColor} backgroundColor={bg}>{statusLabel(session.status)}</Text>
      <Text color={CLAUDE_GRAY} backgroundColor={bg}> · </Text>
      <Text color={deleteArmed ? CLAUDE_FAILED : CLAUDE_GRAY} backgroundColor={bg}>
        {clippedDetail}
      </Text>
      <Text backgroundColor={bg}>{' '.repeat(fillWidth)}</Text>
      <Text color={CLAUDE_GRAY} backgroundColor={bg}>{time}</Text>
    </Text>
  );
});
