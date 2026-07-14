import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMouseInput } from './mouse.js';

test('parses SGR left-button presses with or without ESC', () => {
  assert.deepEqual(parseMouseInput('\u001b[<0;12;7M'), {
    recognized: true,
    click: { x: 12, y: 7 },
  });
  assert.deepEqual(parseMouseInput('[<0;4;9M'), {
    recognized: true,
    click: { x: 4, y: 9 },
  });
});

test('consumes releases and ignores normal input', () => {
  assert.deepEqual(parseMouseInput('[<0;4;9m'), { recognized: true });
  assert.deepEqual(parseMouseInput('hello'), { recognized: false });
});
