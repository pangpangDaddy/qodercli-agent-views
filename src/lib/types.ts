export type SessionStatus = 'needs_input' | 'working' | 'completed';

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
  title: string;
  createdAt: number;
  updatedAt: number;
  contextUsageRatio: number;
  totalModelCalls: number;
  totalToolCalls: number;
  quest: boolean;
  isActive: boolean;
  status: SessionStatus;
  isRunning: boolean;
  agents: AgentInfo[];
  lastMessageRole?: string;
  lastMessagePreview?: string;
}

export type FilterMode = 'all' | 'needs_input' | 'working' | 'completed';
