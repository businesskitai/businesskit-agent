// test/agents-contract.test.ts
// Contract test running agent_bot_*, agent_command_*, and agent_analytics_get
// against the REAL Rust src-tauri/src/db/schema/agents.rs SQLite DDL.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { __setDbClientForTest, setActiveProfileId } from '../src/db.js';
import { dispatchTool } from '../src/tools/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function extractRustSchemaStatements(rsRelPath: string, constName: string): string[] {
  const full = path.join(repoRoot, rsRelPath);
  const src = fs.readFileSync(full, 'utf8');
  const declRe = new RegExp(`(?:pub\\s+)?const\\s+${constName}\\b`);
  const mDecl = declRe.exec(src);
  assert.ok(mDecl, `Could not find ${constName} in ${rsRelPath}`);
  const start = mDecl.index;
  const end = src.indexOf('];', start);
  const block = src.slice(start, end);

  const namedConsts = new Map<string, string>();
  const rawConstRe = /(?:pub\s+)?const\s+([A-Z0-9_]+)\s*:\s*&str\s*=\s*r#"([\s\S]*?)"#;/g;
  let mc: RegExpExecArray | null;
  while ((mc = rawConstRe.exec(src)) !== null) {
    namedConsts.set(mc[1], mc[2]);
  }
  const strConstRe = /(?:pub\s+)?const\s+([A-Z0-9_]+)\s*:\s*&str\s*=\s*"([^"]*)";/g;
  while ((mc = strConstRe.exec(src)) !== null) {
    namedConsts.set(mc[1], mc[2]);
  }

  const stmts: string[] = [];
  const tokenRe = /r#"([\s\S]*?)"#|\b([A-Z][A-Z0-9_]{2,})\b/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(block)) !== null) {
    if (m[1]) {
      stmts.push(m[1]);
    } else if (m[2] && namedConsts.has(m[2])) {
      stmts.push(namedConsts.get(m[2])!);
    }
  }
  return stmts;
}

test('TS agent_* contract tests against real Rust SQLite DDL', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');

  const agentsSrc = fs.readFileSync(path.join(repoRoot, 'src-tauri/src/db/schema/agents.rs'), 'utf8');
  const agentsCreate = agentsSrc.match(/AGENTS_CREATE_SQL: &str = r#"([\s\S]*?)"#;/);
  const tasksCreate = agentsSrc.match(/AGENT_TASKS_CREATE_SQL: &str = r#"([\s\S]*?)"#;/);
  assert.ok(agentsCreate && tasksCreate, 'AGENTS_CREATE_SQL and AGENT_TASKS_CREATE_SQL found');
  await client.execute(agentsCreate[1]);
  await client.execute(tasksCreate[1]);
  for (const sql of extractRustSchemaStatements('src-tauri/src/db/schema/agents.rs', 'SCHEMA_SQL')) {
    await client.execute(sql);
  }

  __setDbClientForTest(client as any, 'p_agents_1');
  setActiveProfileId('p_agents_1');

  // 1. Unknown tool name rejected on bot creation
  await assert.rejects(
    () =>
      dispatchTool('agent_bot_create', {
        name: 'Bad Bot',
        allowed_tools: ['nonexistent_tool_xyz'],
      }),
    /Unknown tool 'nonexistent_tool_xyz'/,
  );

  // 2. Create two bots with colliding base names -> deduped slugs
  const b1 = await dispatchTool('agent_bot_create', {
    name: 'Support Responder',
    role: 'Customer support specialist',
    domain: 'inbox',
    model: 'anthropic/claude-sonnet-4',
    allowed_tools: ['inbox_tool_get_digest', 'inbox_tool_draft_reply'],
    system_prompt: 'Summarize urgent customer emails concisely.',
  });
  assert.equal(b1.created, true);
  assert.equal(b1.bot.slug, 'support-responder');
  assert.equal(b1.bot.is_active, true);
  assert.equal(b1.bot.is_published, false);
  assert.deepEqual(b1.bot.allowed_tools, ['inbox_tool_get_digest', 'inbox_tool_draft_reply']);

  const b2 = await dispatchTool('agent_bot_create', {
    name: 'Support Responder',
    domain: 'crm',
    trigger_type: 'cron',
    schedule_cron: '0 9 * * 1-5',
  });
  assert.equal(b2.bot.slug, 'support-responder-2');
  assert.equal(b2.bot.is_active, false);
  assert.equal(b2.bot.is_published, false);

  // 3. Update bot via @slug
  const updatedBot = await dispatchTool('agent_bot_update', {
    id: '@support-responder',
    is_active: false,
    memory: 'Always escalate VIP accounts to Alex.',
  });
  assert.equal(updatedBot.updated, true);
  assert.equal(updatedBot.bot.is_active, false);
  assert.equal(updatedBot.bot.memory, 'Always escalate VIP accounts to Alex.');

  const activeOnly = await dispatchTool('agent_bot_list', { include_paused: false });
  assert.equal(activeOnly.total, 0);
  const allBots = await dispatchTool('agent_bot_list', { include_paused: true });
  assert.equal(allBots.total, 2);

  // 4. Create & update custom commands; prevent editing builtins
  await client.execute({
    sql: `INSERT INTO agent_commands (id, profile_id, name, slash, domain_tags, required_tools, is_builtin)
          VALUES ('cmd_builtin_test', 'p_agents_1', 'Built-in Test', '/builtin-test', '["agents"]', '["agent_bot_list"]', 1)`,
    args: [],
  });

  await assert.rejects(
    () => dispatchTool('agent_command_update', { id: '/builtin-test', name: 'Hacked' }),
    /Built-in commands cannot be modified/,
  );

  const c1 = await dispatchTool('agent_command_create', {
    name: 'Cost Check',
    slash: 'cost-check',
    description: 'Check weekly AI spend by bot and model',
    prompt_template: 'Run /agent-analytics and highlight any cost spikes.',
    domain_tags: ['agents'],
  });
  assert.equal(c1.created, true);
  assert.equal(c1.command.slash, '/cost-check');
  assert.ok(c1.command.required_tools.includes('agent_analytics_get'));
  assert.ok(c1.command.required_tools.includes('system_get_capabilities'));

  // Duplicate slash rejected
  await assert.rejects(
    () => dispatchTool('agent_command_create', { name: 'Dup Cost', slash: '/cost-check' }),
    /already exists/,
  );

  const c1Upd = await dispatchTool('agent_command_update', {
    id: '/cost-check',
    description: 'Updated description',
  });
  assert.equal(c1Upd.updated, true);
  assert.equal(c1Upd.command.description, 'Updated description');

  const cmdList = await dispatchTool('agent_command_list', { custom_only: true });
  assert.equal(cmdList.total, 1);
  assert.equal(cmdList.commands[0].slash, '/cost-check');

  // 5. Analytics fallback + snapshot
  await client.execute({
    sql: `INSERT INTO agent_chat_sessions (id, profile_id, agent_id, title, model, provider, total_tokens, prompt_tokens, completion_tokens, total_cost, message_count, tool_call_count, updated_at)
          VALUES ('sess_1', 'p_agents_1', ?, 'Triage check', 'claude-sonnet-4', 'openrouter', 2500, 1800, 700, 0.0125, 4, 2, 1700000100)`,
    args: [b1.bot.id],
  });
  await client.execute({
    sql: `INSERT INTO agent_tasks (id, agent_id, profile_id, title, model_used, provider_used, tokens_in, tokens_out, cost)
          VALUES ('task_1', ?, 'p_agents_1', 'Scheduled check', 'gpt-4o-mini', 'openai', 500, 200, 0.0015)`,
    args: [b2.bot.id],
  });

  const liveAnalytics = await dispatchTool('agent_analytics_get', { period: '30d' });
  assert.equal(liveAnalytics.summary.total_sessions, 1);
  assert.equal(liveAnalytics.summary.total_tokens, 3200);
  assert.ok(Math.abs(liveAnalytics.summary.total_cost - 0.014) < 1e-6);
  assert.equal(liveAnalytics.bots.length, 2);
  assert.equal(liveAnalytics.recent_sessions.length, 1);
  assert.equal(liveAnalytics.breakdowns.by_model['claude-sonnet-4'].sessions, 1);

  // Profile isolation
  setActiveProfileId('p_agents_other');
  const otherBots = await dispatchTool('agent_bot_list', {});
  assert.equal(otherBots.total, 0);
  const otherAnalytics = await dispatchTool('agent_analytics_get', {});
  assert.equal(otherAnalytics.summary.total_cost, 0);
});
