import { readdir, readFile, stat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execSync } from 'node:child_process';
import type { SessionInfo, AgentInfo, SessionStatus } from './types.js';
import { formatElapsed, decodeProjectDir } from './format.js';

const QODER_DIR = join(homedir(), '.qoder');
const PROJECTS_DIR = join(QODER_DIR, 'projects');
const ACTIVE_THRESHOLD_MS = 60_000;
const RECENT_THRESHOLD_MS = 3_600_000;

interface RawSessionJson {
  id: string;
  parent_session_id?: string;
  title: string;
  created_at: number;
  updated_at: number;
  working_dir: string;
  quest: boolean;
  total_model_call_times: number;
  total_tool_call_times: number;
  context_usage_ratio: number;
}

interface RawTaskJson {
  taskId: string;
  agentType: string;
  description: string;
  status: string;
  createdAt: number;
  completedAt?: number;
  transcriptPath: string;
  outputPath: string;
}

async function readJsonSafe<T>(filePath: string): Promise<T | null> {
  try {
    const data = await readFile(filePath, 'utf8');
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

async function fileMtime(filePath: string): Promise<number> {
  try {
    const s = await stat(filePath);
    return s.mtimeMs;
  } catch {
    return 0;
  }
}

async function scanAgents(projectDir: string, sessionId: string): Promise<AgentInfo[]> {
  const subagentsDir = join(projectDir, sessionId, 'subagents');
  let entries: string[];
  try {
    entries = await readdir(subagentsDir);
  } catch {
    return [];
  }

  const taskFiles = entries.filter(f => f.startsWith('task-') && f.endsWith('.json'));
  const agents: AgentInfo[] = [];

  for (const file of taskFiles) {
    const raw = await readJsonSafe<RawTaskJson>(join(subagentsDir, file));
    if (!raw) continue;

    let status: AgentInfo['status'] = 'unknown';
    if (raw.status === 'completed') {
      status = 'completed';
    } else if (raw.status === 'running') {
      const mtime = await fileMtime(raw.transcriptPath || raw.outputPath || '');
      if (mtime > 0 && Date.now() - mtime < ACTIVE_THRESHOLD_MS) {
        status = 'running';
      } else {
        status = 'completed';
      }
    } else if (raw.status === 'failed' || raw.status === 'cancelled') {
      status = 'failed';
    }

    agents.push({
      taskId: raw.taskId,
      agentType: raw.agentType,
      description: raw.description || '',
      status,
      createdAt: raw.createdAt,
      completedAt: raw.completedAt,
      elapsed: formatElapsed(raw.createdAt, raw.completedAt),
      transcriptPath: raw.transcriptPath || '',
      outputPath: raw.outputPath || '',
    });
  }

  agents.sort((a, b) => {
    if (a.status === 'running' && b.status !== 'running') return -1;
    if (b.status === 'running' && a.status !== 'running') return 1;
    return b.createdAt - a.createdAt;
  });

  return agents;
}

interface TranscriptInfo {
  title: string;
  cwd: string;
  mtime: number;
  lastMessageRole: string;
  lastMessagePreview: string;
}

function extractTextFromContent(content: any): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const textBlock = content.find((c: any) => c.type === 'text');
    if (textBlock?.text) return textBlock.text;
    const toolUse = content.find((c: any) => c.type === 'tool_use');
    if (toolUse) return `[tool: ${toolUse.name}]`;
    const toolResult = content.find((c: any) => c.type === 'tool_result');
    if (toolResult) return '[tool result]';
  }
  return '';
}

async function extractFromTranscript(transcriptPath: string): Promise<TranscriptInfo> {
  const fallback: TranscriptInfo = {
    title: 'Untitled', cwd: '', mtime: 0,
    lastMessageRole: '', lastMessagePreview: '',
  };
  try {
    const s = await stat(transcriptPath);
    const data = await readFile(transcriptPath, 'utf8');
    const lines = data.split('\n').filter(l => l.trim());
    let cwd = '';
    let title = 'Untitled';
    let lastRole = '';
    let lastPreview = '';

    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry.cwd && !cwd) cwd = entry.cwd;

        const role = entry.message?.role;
        const content = entry.message?.content;
        if (role && content) {
          const text = extractTextFromContent(content);
          if (text) {
            lastRole = role;
            lastPreview = text;
          }
          if (role === 'user' && !title.startsWith('<') && title === 'Untitled') {
            const userText = extractTextFromContent(content);
            if (userText && !userText.startsWith('<local-command') && !userText.startsWith('<command-name>') && !userText.startsWith('<system-reminder>')) {
              title = userText.slice(0, 80).replace(/\n/g, ' ');
            }
          }
        }
      } catch {}
    }

    return { title, cwd, mtime: s.mtimeMs, lastMessageRole: lastRole, lastMessagePreview: lastPreview };
  } catch {}
  return fallback;
}

function determineStatus(
  isActive: boolean,
  hasRunningAgents: boolean,
  lastMessageRole: string,
  updatedAt: number,
): SessionStatus {
  if (hasRunningAgents) return 'working';
  const isRecent = Date.now() - updatedAt < RECENT_THRESHOLD_MS;
  if (isActive && lastMessageRole === 'user') return 'working';
  if (isActive && lastMessageRole === 'assistant') return 'needs_input';
  if (isRecent && lastMessageRole === 'assistant') return 'needs_input';
  if (isRecent && lastMessageRole === 'user') return 'working';
  return 'completed';
}

export async function scanSessions(): Promise<SessionInfo[]> {
  // Get running tmux sessions (qoder-<id>)
  const runningTmux = new Set<string>();
  try {
    const output = execSync('tmux list-sessions -F "#{session_name}" 2>/dev/null', { encoding: 'utf8', timeout: 2000 });
    for (const line of output.trim().split('\n')) {
      if (line.startsWith('qoder-')) {
        runningTmux.add(line);
      }
    }
  } catch {}

  let projectDirs: Dirent[];
  try {
    projectDirs = await readdir(PROJECTS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const sessions: SessionInfo[] = [];

  for (const entry of projectDirs) {
    if (!entry.isDirectory()) continue;
    const projectSlug = entry.name;
    const projectPath = join(PROJECTS_DIR, projectSlug);

    let files: Dirent[];
    try {
      files = await readdir(projectPath, { withFileTypes: true });
    } catch {
      continue;
    }

    const sessionIds = new Set<string>();
    const sessionJsonMap = new Map<string, RawSessionJson>();

    for (const f of files) {
      if (f.isFile() && f.name.endsWith('-session.json')) {
        const raw = await readJsonSafe<RawSessionJson>(join(projectPath, f.name));
        if (raw?.id) {
          sessionIds.add(raw.id);
          sessionJsonMap.set(raw.id, raw);
        }
      }
    }

    for (const f of files) {
      if (f.isDirectory()) {
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidPattern.test(f.name)) {
          sessionIds.add(f.name);
        }
      }
    }

    for (const sessionId of sessionIds) {
      const raw = sessionJsonMap.get(sessionId);
      const agents = await scanAgents(projectPath, sessionId);
      const transcriptPath = join(projectPath, `${sessionId}.jsonl`);
      const tInfo = await extractFromTranscript(transcriptPath);

      let title: string;
      let createdAt: number;
      let updatedAt: number;
      let workingDir: string;
      let contextUsageRatio: number;
      let totalModelCalls: number;
      let totalToolCalls: number;
      let quest: boolean;

      if (raw) {
        title = raw.title || tInfo.title || 'Untitled';
        createdAt = raw.created_at;
        updatedAt = raw.updated_at;
        workingDir = raw.working_dir || tInfo.cwd || decodeProjectDir(projectSlug);
        contextUsageRatio = raw.context_usage_ratio || 0;
        totalModelCalls = raw.total_model_call_times || 0;
        totalToolCalls = raw.total_tool_call_times || 0;
        quest = raw.quest || false;
      } else {
        title = tInfo.title;
        createdAt = tInfo.mtime;
        updatedAt = tInfo.mtime;
        workingDir = tInfo.cwd || decodeProjectDir(projectSlug);
        contextUsageRatio = 0;
        totalModelCalls = 0;
        totalToolCalls = 0;
        quest = false;
      }

      const hasRunningAgents = agents.some(a => a.status === 'running');
      const isActive = Date.now() - updatedAt < ACTIVE_THRESHOLD_MS;
      const status = determineStatus(isActive, hasRunningAgents, tInfo.lastMessageRole, updatedAt);
      const isRunning = runningTmux.has(`qoder-${sessionId.slice(0, 8)}`);

      sessions.push({
        id: sessionId,
        projectDir: projectSlug,
        workingDir,
        title,
        createdAt,
        updatedAt,
        contextUsageRatio,
        totalModelCalls,
        totalToolCalls,
        quest,
        isActive,
        status,
        isRunning,
        agents,
        lastMessageRole: tInfo.lastMessageRole,
        lastMessagePreview: tInfo.lastMessagePreview,
      });
    }
  }

  const statusOrder: Record<SessionStatus, number> = { working: 0, needs_input: 1, completed: 2 };
  sessions.sort((a, b) => {
    if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.updatedAt - a.updatedAt;
  });

  return sessions;
}
