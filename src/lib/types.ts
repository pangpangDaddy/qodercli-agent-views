export type SessionStatus = 'needs_input' | 'working' | 'completed' | 'failed' | 'stopped';
export type GroupMode = 'state' | 'folder';

export interface AgentInfo {
  taskId: string;
  agentType: string;
  description: string;
  status: 'running' | 'completed' | 'failed' | 'unknown';
  createdAt: number;
  completedAt?: number;
  elapsed: string;
  transcriptPath: string;
  outputPath: string;
}

export interface SessionInfo {
  id: string;
  projectDir: string;
  workingDir: string;
  rawTitle?: string;
  title: string;
  displayName: string;
  detail: string;
  createdAt: number;
  updatedAt: number;
  contextUsageRatio: number;
  totalModelCalls: number;
  totalToolCalls: number;
  quest: boolean;
  isActive: boolean;
  status: SessionStatus;
  isRunning: boolean;
  isPending: boolean;
  isPinned: boolean;
  pinOrder?: number;
  tmuxName?: string;
  agents: AgentInfo[];
  lastMessageRole?: string;
  lastMessagePreview?: string;
}

export interface DashboardInfo {
  sessions: SessionInfo[];
  model: string;
  cliVersion: string;
  cwd: string;
  permissionLabel: string;
}

export interface SessionPreference {
  name?: string;
  pinned?: boolean;
  hidden?: boolean;
  order?: number;
  stopped?: boolean;
}

export interface PendingJob {
  id: string;
  prompt: string;
  cwd: string;
  createdAt: number;
  tmuxName: string;
  logPath: string;
}

export interface AgentViewsState {
  version: 1;
  sessions: Record<string, SessionPreference>;
  pendingJobs: PendingJob[];
}
