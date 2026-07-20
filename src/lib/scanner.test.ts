import assert from 'node:assert/strict';
import test from 'node:test';
import {
  determineStatus,
  selectSessionTitle,
  shouldPreferStructuredTitle,
  structuredTitleFromContent,
  summarizeSessionTitle,
} from './scanner.js';

const now = 10_000_000;

test('running tmux and subagents take precedence over transcript roles', () => {
  assert.equal(determineStatus({
    isRunning: true,
    hasRunningAgents: false,
    lastMessageRole: 'assistant',
    updatedAt: now - 1_000,
    now,
  }), 'working');
  assert.equal(determineStatus({
    isRunning: false,
    hasRunningAgents: true,
    lastMessageRole: 'assistant',
    updatedAt: 0,
    now,
  }), 'working');
});

test('an idle live session falls back to transcript-derived states', () => {
  assert.equal(determineStatus({
    isRunning: true,
    hasRunningAgents: false,
    lastMessageRole: 'assistant',
    updatedAt: now - 10 * 60_000,
    now,
  }), 'needs_input');
  assert.equal(determineStatus({
    isRunning: true,
    hasRunningAgents: false,
    lastMessageRole: 'user',
    updatedAt: now - 10 * 60_000,
    now,
  }), 'working');
  assert.equal(determineStatus({
    isRunning: true,
    hasRunningAgents: false,
    lastMessageRole: 'assistant',
    updatedAt: 0,
    now,
  }), 'completed');
});

test('recent assistant output awaits input while old turns are completed', () => {
  assert.equal(determineStatus({
    isRunning: false,
    hasRunningAgents: false,
    lastMessageRole: 'assistant',
    updatedAt: now - 1_000,
    now,
  }), 'needs_input');
  assert.equal(determineStatus({
    isRunning: false,
    hasRunningAgents: false,
    lastMessageRole: 'assistant',
    updatedAt: 0,
    now,
  }), 'completed');
  assert.equal(determineStatus({
    isRunning: false,
    hasRunningAgents: false,
    lastMessageRole: 'user',
    updatedAt: 0,
    now,
  }), 'completed');
});

test('a recent user turn is treated as working', () => {
  assert.equal(determineStatus({
    isRunning: false,
    hasRunningAgents: false,
    lastMessageRole: 'user',
    updatedAt: now - 1_000,
    now,
  }), 'working');
});

test('slash-command metadata falls back to the first real task title', () => {
  assert.equal(selectSessionTitle('/model model', 'Fix the login flow'), 'Fix the login flow');
  assert.equal(selectSessionTitle('Manual title', 'Fix the login flow'), 'Manual title');
});

test('generic Qoder titles are replaced by a concise transcript summary', () => {
  assert.equal(
    selectSessionTitle('New Session', '请帮我优化 qodercli 的 agent views 头部样式'),
    '优化 qodercli 的 agent views 头部样式',
  );
});

test('work-item collaboration boilerplate is removed from session titles', () => {
  const prompt = `# 协作方式
用户通过工作项的「评论区」与你互动并下达任务。

---
<!-- 用户的命令如下 -->

---

解决这个需求，对应的是action这个库`;
  assert.equal(summarizeSessionTitle(prompt), 'action 库需求实现');
});

test('code review prompts use the changed file and purpose', () => {
  const prompt = `请对以下代码改动进行 Code Review，重点关注边界情况。
代码改动摘要：
- 文件：PipelineScheduler.java
- 改动：在补偿任务中增加状态一致性检查
- 新增测试：PipelineSchedulerCompensationTest.java`;
  assert.equal(
    summarizeSessionTitle(prompt),
    'PipelineScheduler 补偿任务状态一致性检查 CR',
  );
});

test('repository URLs in prompts collapse to the repo name', () => {
  const sshTitle = summarizeSessionTitle(
    'git@github.com:pangpangDaddy/qodercli-agent-views.git 继续优化，体验要逼近claude agents',
  );
  assert.ok(sshTitle.startsWith('qodercli-agent-views 继续优化'));
  assert.ok(!sshTitle.includes('git@'));
  assert.equal(
    summarizeSessionTitle('看一下 https://github.com/foo/bar-utils.git 这个项目'),
    '看一下 bar-utils 这个项目',
  );
});

test('vague work-item commands use the title returned in session content', () => {
  const content = [{
    type: 'tool_result',
    content: JSON.stringify({
      id: '83466678',
      title: '自动压测流水线参数简化：基于转录任务输出自动推导',
    }),
  }];
  const structured = structuredTitleFromContent(content);
  assert.equal(structured, '自动压测流水线参数简化：基于转录任务输出自动推导');
  assert.equal(selectSessionTitle('完成这个需求', structured), structured);
  assert.equal(shouldPreferStructuredTitle('完成这个需求'), true);
  assert.equal(shouldPreferStructuredTitle('解决这个需求，对应的是action这个库'), true);
  assert.equal(shouldPreferStructuredTitle('修复登录页面的跳转错误'), false);
});
