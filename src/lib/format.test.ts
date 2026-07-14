import assert from 'node:assert/strict';
import test from 'node:test';
import stringWidth from 'string-width';
import { statusColor, statusIcon, truncate } from './format.js';
import { QODER_GREEN } from './theme.js';

test('truncate respects terminal width for wide characters', () => {
  const value = truncate('优化 Qoder 操作体验', 12);
  assert.ok(stringWidth(value) <= 12);
  assert.match(value, /…$/);
});

test('session status visuals follow the Qoder CLI language', () => {
  assert.equal(statusIcon('completed'), '✓');
  assert.equal(statusIcon('needs_input'), '●');
  assert.deepEqual(
    Array.from({ length: 10 }, (_, frame) => statusIcon('working', frame)),
    ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  );
  assert.equal(statusColor('working'), QODER_GREEN);
});
