import assert from 'node:assert/strict';
import test from 'node:test';
import stringWidth from 'string-width';
import { statusColor, statusIcon, statusLabel, truncate } from './format.js';
import {
  CLAUDE_ATTENTION,
  CLAUDE_DONE,
  CLAUDE_FAILED,
  CLAUDE_GRAY,
  CLAUDE_WHITE,
} from './theme.js';

test('truncate respects terminal width for wide characters', () => {
  const value = truncate('优化 Qoder 操作体验', 12);
  assert.ok(stringWidth(value) <= 12);
  assert.match(value, /…$/);
});

test('session status visuals mirror the claude agents fleet view', () => {
  assert.equal(statusIcon('completed'), '∙');
  assert.equal(statusIcon('needs_input'), '✻');
  assert.equal(statusIcon('working'), '✻');
  assert.equal(statusIcon('failed'), '∙');
  assert.equal(statusIcon('stopped'), '∙');
  assert.equal(statusColor('completed'), CLAUDE_DONE);
  assert.equal(statusColor('needs_input'), CLAUDE_ATTENTION);
  assert.equal(statusColor('working'), CLAUDE_WHITE);
  assert.equal(statusColor('failed'), CLAUDE_FAILED);
  assert.equal(statusColor('stopped'), CLAUDE_GRAY);
  assert.equal(statusLabel('completed'), 'Done');
  assert.equal(statusLabel('needs_input'), 'Needs input');
  assert.equal(statusLabel('working'), 'Working');
  assert.equal(statusLabel('failed'), 'Failed');
  assert.equal(statusLabel('stopped'), 'Stopped');
});
