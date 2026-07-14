import { tmpdir } from 'node:os';
import { join } from 'node:path';

const userId = typeof process.getuid === 'function' ? process.getuid() : 'user';

export const ACTION_FILE = process.env.QODER_AGENT_VIEWS_ACTION_FILE ||
  join(tmpdir(), `qoder-agent-views-${userId}-${process.pid}.action`);
