import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmSubmission } from './confirmation.js';

test('requires two matching submissions', () => {
  assert.deepEqual(confirmSubmission('  ship it  ', null), {
    confirmed: false,
    armedPrompt: 'ship it',
  });
  assert.deepEqual(confirmSubmission('ship it', 'ship it'), {
    confirmed: true,
    armedPrompt: null,
  });
});

test('editing the prompt replaces the armed value', () => {
  assert.deepEqual(confirmSubmission('ship it safely', 'ship it'), {
    confirmed: false,
    armedPrompt: 'ship it safely',
  });
});
