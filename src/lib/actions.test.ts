import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBackgroundCommand } from './actions.js';

test('builds a safely quoted new-session command', () => {
  const command = buildBackgroundCommand({
    prompt: "fix user's bug",
    cwd: '/tmp/my repo',
    sessionId: 'session-id',
    logPath: '/tmp/job log',
    resume: false,
    binary: '/opt/qoder cli',
    permissionMode: 'accept_edits',
  });
  assert.equal(
    command,
    "exec '/opt/qoder cli' -p --session-id 'session-id' --cwd '/tmp/my repo' --permission-mode 'accept_edits' 'fix user'\\''s bug' > '/tmp/job log' 2>&1",
  );
});

test('builds a resume command without creating a second session id', () => {
  const command = buildBackgroundCommand({
    prompt: 'continue',
    cwd: '/tmp/repo',
    sessionId: 'existing',
    logPath: '/tmp/reply.log',
    resume: true,
    binary: 'qodercli',
  });
  assert.match(command, / -p --resume 'existing' --cwd /);
  assert.doesNotMatch(command, /--session-id/);
});
