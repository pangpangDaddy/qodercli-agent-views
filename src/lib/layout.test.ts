import assert from 'node:assert/strict';
import test from 'node:test';
import { selectedViewIndex, sessionLineBudget } from './layout.js';

test('reserves a terminal row so dynamic views do not trigger full-screen repainting', () => {
  assert.equal(sessionLineBudget(28, 14), 13);
  assert.equal(sessionLineBudget(12, 14), 3);
});

test('initial selection starts on a session instead of jumping from a group header', () => {
  const items = [
    { key: 'header:working', kind: 'header' },
    { key: 'session-1', kind: 'session' },
  ];
  assert.equal(selectedViewIndex(items, null), 1);
  assert.equal(selectedViewIndex(items, 'header:working'), 0);
});
