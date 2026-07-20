import { execFileSync, type ExecFileSyncOptions } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import React from 'react';
import { render } from 'ink';
import { App } from './App.js';
import { ACTION_FILE } from './lib/runtime.js';

interface AttachAction {
  type: 'attach';
  id: string;
  cwd: string;
  tmuxName?: string;
}

if (!process.stdin.isTTY) {
  console.error('Error: qoder-agents requires an interactive terminal (TTY).');
  process.exit(1);
}

function defaultTmuxName(sessionId: string): string {
  return `qoder-view-${sessionId.slice(0, 12)}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function tmuxSocketArgs(): string[] {
  const socket = process.env.TMUX?.split(',')[0];
  return socket ? ['-S', socket] : [];
}

function tmux(args: string[], options: ExecFileSyncOptions = {}): Buffer | string {
  return execFileSync('tmux', [...tmuxSocketArgs(), ...args], options);
}

function tmuxExists(name: string): boolean {
  try {
    tmux(['has-session', '-t', name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const LEFT_USER_KEY = 'user-keys[250]';
const LEFT_USER_KEY_NAME = 'User250';

function currentBinding(keyName: string): string | null {
  try {
    const bindings = tmux(['list-keys', '-T', 'root'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    const pattern = new RegExp(`^bind-key\\s+-T\\s+root\\s+${keyName}\\b`);
    return bindings.split('\n').find(line => pattern.test(line)) || null;
  } catch {
    return null;
  }
}

function isOwnDetach(binding: string | null): boolean {
  return Boolean(binding) && /detach-client\s*$/.test(binding as string);
}

function restoreBinding(keyName: string, previous: string | null): void {
  try {
    if (previous && !isOwnDetach(previous)) tmux(['source-file', '-'], { input: `${previous}\n` });
    else tmux(['unbind-key', '-n', keyName], { stdio: 'ignore' });
  } catch {}
}

function currentUserKeyValue(): string | null {
  try {
    const value = tmux(['show', '-s', '-v', LEFT_USER_KEY], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    return value || null;
  } catch {
    return null;
  }
}

function restoreUserKeyValue(previous: string | null): void {
  try {
    if (previous) tmux(['set', '-s', LEFT_USER_KEY, previous], { stdio: 'ignore' });
    else tmux(['set', '-s', '-u', LEFT_USER_KEY], { stdio: 'ignore' });
  } catch {}
}

function termHasClear(term: string | undefined, env: NodeJS.ProcessEnv): boolean {
  if (!term) return false;
  try {
    const output = execFileSync('infocmp', [term], {
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1000,
    });
    return /(^|[,\s])clear=/.test(output);
  } catch {
    return false;
  }
}

function attachEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.TMUX;
  if (termHasClear(env.TERM, env)) return env;
  for (const term of ['screen-256color', 'xterm-256color', 'xterm']) {
    if (termHasClear(term, { ...env, TERM: term })) {
      env.TERM = term;
      return env;
    }
  }
  env.TERM = 'screen-256color';
  return env;
}

function attachSession(action: AttachAction): void {
  const existingName = action.tmuxName && tmuxExists(action.tmuxName)
    ? action.tmuxName
    : undefined;
  const name = existingName || defaultTmuxName(action.id);

  if (!tmuxExists(name)) {
    const qoder = process.env.QODERCLI_BIN || process.env.QODER_BIN || 'qodercli';
    const command = [
      'exec',
      shellQuote(qoder),
      '--resume',
      shellQuote(action.id),
      '--cwd',
      shellQuote(action.cwd),
    ].join(' ');
    tmux(['new-session', '-d', '-s', name, '-c', action.cwd, command], { stdio: 'ignore' });
  }

  const previousLeftBinding = currentBinding('Left');
  const previousUserLeftBinding = currentBinding(LEFT_USER_KEY_NAME);
  const previousUserKeyValue = currentUserKeyValue();
  try {
    tmux(['set', '-s', LEFT_USER_KEY, '\\eOD'], { stdio: 'ignore' });
    tmux(['bind-key', '-n', 'Left', 'detach-client'], { stdio: 'ignore' });
    tmux(['bind-key', '-n', LEFT_USER_KEY_NAME, 'detach-client'], { stdio: 'ignore' });
    tmux(['attach', '-t', name], { stdio: 'inherit', env: attachEnvironment() });
  } finally {
    restoreBinding('Left', previousLeftBinding);
    restoreBinding(LEFT_USER_KEY_NAME, previousUserLeftBinding);
    restoreUserKeyValue(previousUserKeyValue);
  }
}

async function main(): Promise<void> {
  while (true) {
    if (existsSync(ACTION_FILE)) unlinkSync(ACTION_FILE);
    const instance = render(React.createElement(App), { exitOnCtrlC: false });
    await instance.waitUntilExit();
    if (!existsSync(ACTION_FILE)) break;

    try {
      const action = JSON.parse(readFileSync(ACTION_FILE, 'utf8')) as AttachAction;
      unlinkSync(ACTION_FILE);
      if (action.type === 'attach') attachSession(action);
      process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
    } catch (error) {
      if (existsSync(ACTION_FILE)) unlinkSync(ACTION_FILE);
      console.error(`Unable to open session: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
