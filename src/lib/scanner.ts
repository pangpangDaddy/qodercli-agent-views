import { execFileSync } from 'node:child_process';
import type { Dirent } from 'node:fs';
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cleanText, decodeProjectDir, formatElapsed, truncate } from './format.js';
import { readState, removePendingJob } from './store.js';
import type {
  AgentInfo,
  DashboardInfo,
  PendingJob,
  SessionInfo,
  SessionStatus,
} from './types.js';

const QODER_DIR = process.env.QODER_HOME || join(homedir(), '.qoder');
const PROJECTS_DIR = join(QODER_DIR, 'projects');
const SETTINGS_FILE = join(QODER_DIR, 'settings.json');
const ACTIVE_THRESHOLD_MS = 60_000;
const RECENT_THRESHOLD_MS = 3_600_000;
const WORKING_GRACE_MS = 5 * 60_000;
const PENDING_GRACE_MS = 60_000;
const TRANSCRIPT_HEAD_BYTES = 64 * 1024;
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const requestedScanLimit = Number(process.env.QODER_AGENT_VIEWS_LIMIT);
const SCAN_LIMIT = Number.isFinite(requestedScanLimit) && requestedScanLimit > 0
  ? Math.floor(requestedScanLimit)
  : 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RawSessionJson {
  id: string;
  parent_session_id?: string;
  title?: string;
  created_at?: number;
  updated_at?: number;
  working_dir?: string;
  quest?: boolean;
  total_model_call_times?: number;
  total_tool_call_times?: number;
  context_usage_ratio?: number;
}

interface RawTaskJson {
  taskId: string;
  agentType: string;
  description?: string;
  status: string;
  createdAt: number;
  completedAt?: number;
  transcriptPath?: string;
  outputPath?: string;
}

interface TranscriptInfo {
  title: string;
  cwd: string;
  mtime: number;
  lastMessageRole: string;
  lastMessagePreview: string;
}

interface SessionCandidate {
  id: string;
  projectDir: string;
  projectPath: string;
  raw?: RawSessionJson;
  updatedAt: number;
}

const rawSessionCache = new Map<string, {
  signature: string;
  value: RawSessionJson | null;
}>();
const transcriptCache = new Map<string, {
  signature: string;
  value: TranscriptInfo;
}>();
const agentsCache = new Map<string, {
  signature: string;
  checkedAt: number;
  value: AgentInfo[];
}>();

async function readJsonSafe<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function readSessionJson(filePath: string): Promise<RawSessionJson | null> {
  try {
    const info = await stat(filePath);
    const signature = `${info.mtimeMs}:${info.size}`;
    const cached = rawSessionCache.get(filePath);
    if (cached?.signature === signature) return cached.value;
    const value = await readJsonSafe<RawSessionJson>(filePath);
    rawSessionCache.set(filePath, { signature, value });
    return value;
  } catch {
    return null;
  }
}

async function fileMtime(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return 0;
  }
}

async function transcriptLines(
  filePath: string,
  info: { size: number; mtimeMs: number },
): Promise<{ lines: string[]; mtime: number }> {
  try {
    if (info.size <= TRANSCRIPT_HEAD_BYTES + TRANSCRIPT_TAIL_BYTES) {
      return {
        lines: (await readFile(filePath, 'utf8')).split('\n').filter(Boolean),
        mtime: info.mtimeMs,
      };
    }

    const handle = await open(filePath, 'r');
    try {
      const head = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
      const tail = Buffer.alloc(TRANSCRIPT_TAIL_BYTES);
      const tailPosition = Math.max(0, info.size - TRANSCRIPT_TAIL_BYTES);
      const [headRead, tailRead] = await Promise.all([
        handle.read(head, 0, head.length, 0),
        handle.read(tail, 0, tail.length, tailPosition),
      ]);
      const headLines = head.subarray(0, headRead.bytesRead).toString('utf8').split('\n');
      const tailLines = tail.subarray(0, tailRead.bytesRead).toString('utf8').split('\n');
      headLines.pop();
      tailLines.shift();
      return { lines: [...headLines, ...tailLines].filter(Boolean), mtime: info.mtimeMs };
    } finally {
      await handle.close();
    }
  } catch {
    return { lines: [], mtime: 0 };
  }
}

function textContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(value => value && typeof value === 'object' && (value as { type?: string }).type === 'text')
    .map(value => (value as { text?: unknown }).text)
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
}

function meaningfulUserText(text: string): boolean {
  const value = text.trim();
  return Boolean(value) && !/^<(?:local-command|command-name|system-reminder|tool-result)/.test(value);
}

function isSlashCommand(text: string): boolean {
  return /^\/[a-z][\w-]*(?:\s|$)/i.test(text.trim());
}

function unwrapTaskText(text: string): string {
  const marker = /<!--\s*用户的命令如下\s*-->/i;
  const match = marker.exec(text);
  if (!match) return text;
  return text
    .slice(match.index + match[0].length)
    .replace(/^\s*-{3,}\s*/, '')
    .trim();
}

function isGenericTitle(title: string): boolean {
  return !title
    || /^(?:untitled|new session|new chat|qoder session)$/i.test(title)
    || /^(?:完成|解决|处理|实现)(?:一下|这个)?(?:需求|任务|问题)$/i.test(title)
    || /^#?\s*协作方式(?:\s|$)/.test(title)
    || /^用户通过工作项的[「“]?评论区/.test(title);
}

export function shouldPreferStructuredTitle(text: string): boolean {
  const value = cleanText(unwrapTaskText(text));
  return /^(?:完成|解决|处理|实现)(?:一下|这个)?(?:需求|任务|问题)(?:[，,：:].*)?$/i.test(value);
}

function findStructuredTitle(value: unknown, depth = 0): string {
  if (depth > 4 || !value || typeof value !== 'object') return '';
  if (!Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (typeof record.title === 'string' && record.title.trim()) return record.title.trim();
    for (const child of Object.values(record)) {
      const title = findStructuredTitle(child, depth + 1);
      if (title) return title;
    }
    return '';
  }
  for (const child of value) {
    const title = findStructuredTitle(child, depth + 1);
    if (title) return title;
  }
  return '';
}

export function structuredTitleFromContent(content: unknown): string {
  if (!Array.isArray(content)) return '';
  for (const value of content) {
    if (!value || typeof value !== 'object') continue;
    const block = value as { type?: string; content?: unknown };
    if (block.type !== 'tool_result' || typeof block.content !== 'string') continue;
    try {
      const title = findStructuredTitle(JSON.parse(block.content));
      if (title) return summarizeSessionTitle(title);
    } catch {}
  }
  return '';
}

function replaceRepoUrls(text: string): string {
  return text.replace(
    /(?:git@[\w.-]+:[^\s，,。；;]+|(?:https?|ssh):\/\/[^\s，,。；;]+)/gi,
    url => {
      const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^git@[^:]+:/i, '');
      const segments = path.split('/').filter(Boolean);
      const last = (segments.at(-1) || '')
        .replace(/\.git$/i, '')
        .replace(/[?#].*$/, '')
        .replace(/[。，,；;、）)\]]+$/, '');
      return last || url;
    },
  );
}

export function summarizeSessionTitle(text: string): string {
  let value = replaceRepoUrls(cleanText(unwrapTaskText(text)))
    .replace(/^#+\s*/, '')
    .replace(/^(?:请帮忙|请帮我|麻烦帮忙|麻烦|帮忙|帮我)\s*/, '')
    .trim();
  if (!value) return '';

  const libraryRequest = /^(?:解决|实现).*?对应的?是\s*([\w.-]+)这个库/i.exec(value);
  if (libraryRequest) return truncate(`${libraryRequest[1]} 库需求实现`, 52);

  if (/code review/i.test(value)) {
    const file = /文件[：:]\s*([^\s，,]+)/.exec(value)?.[1]?.split('/').at(-1);
    const change = /改动[：:]\s*(.+?)(?=\s*-?\s*(?:新增测试|请给|$))/.exec(value)?.[1];
    if (file) {
      const stem = file.replace(/\.[^.]+$/, '');
      const subject = change
        ?.replace(/^在(.+?)中(?:增加|新增|添加)/, '$1')
        .replace(/[。；;，,\s-]+$/, '');
      return truncate(`${stem}${subject ? ` ${subject}` : ''} CR`, 52);
    }
  }

  value = value
    .replace(/^(?:请)?对以下/, '')
    .replace(/进行\s+(Code Review)/i, '$1')
    .replace(/[，,]?\s*重点关注[：:].*$/i, '')
    .replace(/\s*(?:具体要求|要求如下)[：:].*$/i, '')
    .trim();
  const firstSentence = value.split(/(?<=[。！？!?])\s+/u)[0] || value;
  return truncate(firstSentence.replace(/[。！？!?]+$/, ''), 52);
}

export function selectSessionTitle(rawTitle: string | undefined, transcriptTitle: string): string {
  const raw = summarizeSessionTitle(rawTitle || '');
  const transcript = summarizeSessionTitle(transcriptTitle);
  if (isGenericTitle(raw) || isSlashCommand(raw)) {
    if (!isGenericTitle(transcript) && !isSlashCommand(transcript)) return transcript;
  }
  return !isGenericTitle(raw) ? raw : !isGenericTitle(transcript) ? transcript : 'Untitled';
}

async function extractFromTranscript(transcriptPath: string): Promise<TranscriptInfo> {
  let info: { size: number; mtimeMs: number };
  try {
    info = await stat(transcriptPath);
  } catch {
    return {
      title: 'Untitled',
      cwd: '',
      mtime: 0,
      lastMessageRole: '',
      lastMessagePreview: '',
    };
  }
  const signature = `${info.mtimeMs}:${info.size}`;
  const cached = transcriptCache.get(transcriptPath);
  if (cached?.signature === signature) return cached.value;
  const snapshot = await transcriptLines(transcriptPath, info);
  let cwd = '';
  let title = 'Untitled';
  let structuredTitle = '';
  let preferStructuredTitle = false;
  let lastMessageRole = '';
  let lastMessagePreview = '';

  for (const line of snapshot.lines) {
    try {
      const entry = JSON.parse(line) as {
        cwd?: string;
        isMeta?: boolean;
        message?: { role?: string; content?: unknown };
      };
      if (entry.cwd && !cwd) cwd = entry.cwd;
      if (entry.isMeta) continue;
      const role = entry.message?.role;
      const content = entry.message?.content;
      if (!structuredTitle) structuredTitle = structuredTitleFromContent(content);
      const rawText = textContent(content);
      const text = cleanText(rawText);
      if (!role || !text) continue;
      const taskText = role === 'user' ? summarizeSessionTitle(rawText) : text;
      if (role === 'user' && !meaningfulUserText(taskText)) continue;
      if (role !== 'user' && role !== 'assistant') continue;
      if (role === 'user' && !isSlashCommand(taskText)) {
        const substantial = title === 'Untitled' ? taskText.length >= 3 : taskText.length >= 8;
        if (substantial) {
          title = taskText;
          preferStructuredTitle = shouldPreferStructuredTitle(rawText);
        }
      }
      lastMessageRole = role;
      lastMessagePreview = truncate(text, 360);
    } catch {}
  }

  if ((isGenericTitle(title) || preferStructuredTitle) && structuredTitle) title = structuredTitle;

  const value = {
    title,
    cwd,
    mtime: snapshot.mtime,
    lastMessageRole,
    lastMessagePreview,
  };
  transcriptCache.set(transcriptPath, { signature, value });
  return value;
}

async function scanAgents(
  projectDir: string,
  sessionId: string,
  sessionUpdatedAt: number,
): Promise<AgentInfo[]> {
  const cacheKey = `${projectDir}:${sessionId}`;
  const signature = String(sessionUpdatedAt);
  const cached = agentsCache.get(cacheKey);
  const cacheTtl = cached?.value.some(agent => agent.status === 'running') ? 1000 : 30_000;
  if (cached?.signature === signature && Date.now() - cached.checkedAt < cacheTtl) {
    return cached.value;
  }
  const subagentsDir = join(projectDir, sessionId, 'subagents');
  let entries: string[];
  try {
    entries = await readdir(subagentsDir);
  } catch {
    agentsCache.set(cacheKey, { signature, checkedAt: Date.now(), value: [] });
    return [];
  }

  const agents = (await Promise.all(entries
    .filter(file => file.startsWith('task-') && file.endsWith('.json'))
    .map(async (file): Promise<AgentInfo | null> => {
      const raw = await readJsonSafe<RawTaskJson>(join(subagentsDir, file));
      if (!raw) return null;
      let status: AgentInfo['status'] = 'unknown';
      if (raw.status === 'completed') {
        status = 'completed';
      } else if (raw.status === 'running') {
        const mtime = await fileMtime(raw.transcriptPath || raw.outputPath || '');
        status = mtime > 0 && Date.now() - mtime < ACTIVE_THRESHOLD_MS ? 'running' : 'completed';
      } else if (raw.status === 'failed' || raw.status === 'cancelled') {
        status = 'failed';
      }
      return {
        taskId: raw.taskId,
        agentType: raw.agentType,
        description: raw.description || '',
        status,
        createdAt: raw.createdAt,
        completedAt: raw.completedAt,
        elapsed: formatElapsed(raw.createdAt, raw.completedAt),
        transcriptPath: raw.transcriptPath || '',
        outputPath: raw.outputPath || '',
      };
    })))
    .filter((agent): agent is AgentInfo => agent !== null);

  const value = agents.sort((a, b) =>
    Number(b.status === 'running') - Number(a.status === 'running') || b.createdAt - a.createdAt);
  agentsCache.set(cacheKey, { signature, checkedAt: Date.now(), value });
  return value;
}

export function determineStatus(options: {
  isRunning: boolean;
  hasRunningAgents: boolean;
  lastMessageRole: string;
  updatedAt: number;
  now?: number;
}): SessionStatus {
  const now = options.now ?? Date.now();
  if (options.hasRunningAgents) return 'working';
  if (options.isRunning && now - options.updatedAt < WORKING_GRACE_MS) return 'working';
  const isRecent = now - options.updatedAt < RECENT_THRESHOLD_MS;
  if (isRecent && options.lastMessageRole === 'user') return 'working';
  if (isRecent && options.lastMessageRole === 'assistant') return 'needs_input';
  return 'completed';
}

function listTmuxSessions(): Set<string> {
  try {
    const output = execFileSync('tmux', ['list-sessions', '-F', '#{session_name}'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    return new Set(output.split('\n').map(value => value.trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function tmuxNameFor(sessionId: string, running: Set<string>): string | undefined {
  const candidates = [
    `qoder-agent-${sessionId.slice(0, 8)}`,
    `qoder-view-${sessionId.slice(0, 12)}`,
    `qoder-${sessionId.slice(0, 12)}`,
    `qoder-${sessionId.slice(0, 8)}`,
  ];
  return candidates.find(name => running.has(name));
}

async function collectCandidates(
  runningTmux: Set<string>,
  pinnedIds: Set<string>,
): Promise<SessionCandidate[]> {
  let projectDirs: Dirent[];
  try {
    projectDirs = await readdir(PROJECTS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const candidates = (await Promise.all(projectDirs.filter(entry => entry.isDirectory()).map(async entry => {
    const projectPath = join(PROJECTS_DIR, entry.name);
    let files: Dirent[];
    try {
      files = await readdir(projectPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const rawById = new Map<string, RawSessionJson>();
    await Promise.all(files
      .filter(file => file.isFile() && file.name.endsWith('-session.json'))
      .map(async file => {
        const raw = await readSessionJson(join(projectPath, file.name));
        if (raw?.id) rawById.set(raw.id, raw);
      }));

    const ids = new Set(rawById.keys());
    for (const file of files) {
      if (file.isDirectory() && UUID_PATTERN.test(file.name)) ids.add(file.name);
      if (file.isFile() && file.name.endsWith('.jsonl')) {
        const id = file.name.slice(0, -6);
        if (UUID_PATTERN.test(id)) ids.add(id);
      }
    }

    return Promise.all([...ids].map(async id => {
      const raw = rawById.get(id);
      const updatedAt = raw?.updated_at || await fileMtime(join(projectPath, `${id}.jsonl`));
      return { id, projectDir: entry.name, projectPath, raw, updatedAt };
    }));
  }))).flat();

  return candidates
    .sort((a, b) =>
      Number(Boolean(tmuxNameFor(b.id, runningTmux)) || pinnedIds.has(b.id))
      - Number(Boolean(tmuxNameFor(a.id, runningTmux)) || pinnedIds.has(a.id))
      || b.updatedAt - a.updatedAt)
    .slice(0, SCAN_LIMIT);
}

function sessionDetail(session: {
  agents: AgentInfo[];
  lastMessagePreview: string;
  totalModelCalls: number;
  totalToolCalls: number;
}): string {
  const runningAgents = session.agents.filter(agent => agent.status === 'running').length;
  const agentLabel = runningAgents > 0
    ? `${runningAgents} agent${runningAgents === 1 ? '' : 's'} working · `
    : session.agents.length > 0
      ? `${session.agents.length} agent${session.agents.length === 1 ? '' : 's'} · `
      : '';
  return `${agentLabel}${session.lastMessagePreview ||
    `${session.totalModelCalls} model · ${session.totalToolCalls} tool`}`;
}

function pendingSession(job: PendingJob, running: boolean): SessionInfo {
  return {
    id: job.id,
    projectDir: '',
    workingDir: job.cwd,
    rawTitle: job.prompt,
    title: truncate(cleanText(job.prompt), 80),
    displayName: truncate(cleanText(job.prompt), 80),
    detail: running ? 'starting…' : `session failed to start · ${job.logPath}`,
    createdAt: job.createdAt,
    updatedAt: job.createdAt,
    contextUsageRatio: 0,
    totalModelCalls: 0,
    totalToolCalls: 0,
    quest: false,
    isActive: true,
    status: running ? 'working' : 'failed',
    isRunning: running,
    isPending: true,
    isPinned: false,
    tmuxName: job.tmuxName,
    agents: [],
    lastMessageRole: 'user',
    lastMessagePreview: job.prompt,
  };
}

export async function scanSessions(): Promise<SessionInfo[]> {
  const runningTmux = listTmuxSessions();
  const state = readState();
  const pinnedIds = new Set(Object.entries(state.sessions)
    .filter(([, preference]) => preference.pinned && !preference.hidden)
    .map(([id]) => id));
  const candidates = await collectCandidates(runningTmux, pinnedIds);
  const sessions = (await Promise.all(candidates.map(async (candidate): Promise<SessionInfo | null> => {
    const preference = state.sessions[candidate.id] || {};
    if (preference.hidden) return null;
    const transcript = await extractFromTranscript(join(candidate.projectPath, `${candidate.id}.jsonl`));
    const agents = await scanAgents(candidate.projectPath, candidate.id, candidate.updatedAt);
    const raw = candidate.raw;
    const rawTitle = selectSessionTitle(raw?.title, transcript.title);
    const workingDir = raw?.working_dir || transcript.cwd || decodeProjectDir(candidate.projectDir);
    const updatedAt = raw?.updated_at || transcript.mtime;
    const tmuxName = tmuxNameFor(candidate.id, runningTmux);
    const totalModelCalls = raw?.total_model_call_times || 0;
    const totalToolCalls = raw?.total_tool_call_times || 0;
    const base = {
      agents,
      lastMessagePreview: transcript.lastMessagePreview,
      totalModelCalls,
      totalToolCalls,
    };
    return {
      id: candidate.id,
      projectDir: candidate.projectDir,
      workingDir,
      rawTitle,
      title: rawTitle,
      displayName: preference.name || rawTitle,
      detail: sessionDetail(base),
      createdAt: raw?.created_at || transcript.mtime,
      updatedAt,
      contextUsageRatio: raw?.context_usage_ratio || 0,
      totalModelCalls,
      totalToolCalls,
      quest: raw?.quest || false,
      isActive: Date.now() - updatedAt < ACTIVE_THRESHOLD_MS,
      status: preference.stopped && !tmuxName
        ? 'stopped'
        : determineStatus({
          isRunning: Boolean(tmuxName),
          hasRunningAgents: agents.some(agent => agent.status === 'running'),
          lastMessageRole: transcript.lastMessageRole,
          updatedAt,
        }),
      isRunning: Boolean(tmuxName),
      isPending: false,
      isPinned: preference.pinned === true,
      pinOrder: preference.order,
      tmuxName,
      agents,
      lastMessageRole: transcript.lastMessageRole,
      lastMessagePreview: transcript.lastMessagePreview,
    };
  }))).filter((session): session is SessionInfo => session !== null);

  const knownIds = new Set(candidates.map(candidate => candidate.id));
  for (const job of state.pendingJobs) {
    if (state.sessions[job.id]?.hidden) {
      removePendingJob(job.id);
      continue;
    }
    if (knownIds.has(job.id)) {
      removePendingJob(job.id);
      continue;
    }
    const running = runningTmux.has(job.tmuxName);
    if (running || Date.now() - job.createdAt < PENDING_GRACE_MS) {
      sessions.push(pendingSession(job, running));
    } else {
      removePendingJob(job.id);
    }
  }

  const statusOrder: Record<SessionStatus, number> = {
    needs_input: 0,
    working: 1,
    stopped: 2,
    failed: 3,
    completed: 4,
  };
  return sessions.sort((a, b) =>
    Number(b.isPinned) - Number(a.isPinned) ||
    statusOrder[a.status] - statusOrder[b.status] ||
    b.updatedAt - a.updatedAt);
}

let cachedCliVersion: string | undefined;

function qoderVersion(): string {
  if (cachedCliVersion !== undefined) return cachedCliVersion;
  try {
    cachedCliVersion = execFileSync(
      process.env.QODERCLI_BIN || process.env.QODER_BIN || 'qodercli',
      ['--version'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 },
    ).trim();
  } catch {
    cachedCliVersion = '';
  }
  return cachedCliVersion;
}

async function qoderSettings(): Promise<{ model: string; permissionLabel: string }> {
  const settings = await readJsonSafe<{
    model?: string | { name?: string };
    permissions?: { defaultMode?: string };
  }>(SETTINGS_FILE);
  const model = typeof settings?.model === 'string'
    ? settings.model
    : settings?.model?.name || 'default model';
  const permission = settings?.permissions?.defaultMode || 'default';
  const permissionLabel = permission
    .replaceAll('_', ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLocaleLowerCase();
  return { model, permissionLabel };
}

export async function scanDashboard(): Promise<DashboardInfo> {
  const [sessions, settings] = await Promise.all([scanSessions(), qoderSettings()]);
  return {
    sessions,
    model: settings.model,
    cliVersion: qoderVersion(),
    cwd: process.cwd(),
    permissionLabel: settings.permissionLabel,
  };
}
