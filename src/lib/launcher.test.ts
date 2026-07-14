import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('launcher resolves the project root when invoked through a symlink', () => {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const directory = mkdtempSync(join(tmpdir(), 'qoder-agents-launcher-'));
  const linkedLauncher = join(directory, 'qoder-agents');
  try {
    symlinkSync(join(projectRoot, 'bin/qoder-agents'), linkedLauncher);
    const result = spawnSync(linkedLauncher, [], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), 'Error: qoder-agents requires an interactive terminal (TTY).');
    assert.doesNotMatch(result.stderr, /Cannot find module/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
