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

  // 6. Repo MCP bot_context_get & session_history_lookup fail closed when BIZKIT_BOT_ID is unset
  setActiveProfileId('p_agents_1');
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS bot_groups (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT,
      member_ids TEXT NOT NULL DEFAULT '[]',
      lead_agent_id TEXT,
      routing_mode TEXT NOT NULL DEFAULT 'mentions_or_lead',
      max_auto_turns INTEGER NOT NULL DEFAULT 6,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sender_agent_id TEXT,
      sender_name TEXT,
      metadata_json TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    INSERT INTO agents (id, profile_id, name, slug, domain, mode, approval_mode, allowed_tools, handoff_targets, memory, is_active, is_published, is_archived, is_bot)
    VALUES
      ('bot_ceo_m', 'p_agents_1', 'CEO', 'ceo-m', 'all', 'chat', 'ask', '["crm_search_contacts"]', '["scout-m"]', 'Coordinator notes', 1, 0, 0, 1),
      ('bot_scout_m', 'p_agents_1', 'Scout', 'scout-m', 'social', 'chat', 'ask', '[]', '[]', 'Beauty creator list', 1, 0, 0, 1),
      ('bot_fin_m', 'p_agents_1', 'Finance', 'fin-m', 'shop', 'chat', 'ask', '[]', '[]', 'Secret margin rules', 1, 0, 0, 1);
    INSERT INTO bot_groups (id, profile_id, name, slug, member_ids, lead_agent_id)
    VALUES ('grp_m1', 'p_agents_1', 'Growth Team', 'growth-team', '["bot_ceo_m","bot_scout_m"]', 'bot_ceo_m');
    INSERT INTO agent_chat_sessions (id, profile_id, agent_id, group_id, title, summary, message_count, updated_at)
    VALUES
      ('sess_fin_priv', 'p_agents_1', 'bot_fin_m', NULL, 'Finance Private', 'Margins 42%', 2, 1700000200),
      ('sess_grp_m1', 'p_agents_1', NULL, 'grp_m1', 'Growth Room', 'Group plan', 2, 1700000210),
      ('sess_gen_u', 'p_agents_1', NULL, NULL, 'General Assistant', 'User chat summary', 2, 1700000220);
  `);

  const prevBotEnv = process.env.BIZKIT_BOT_ID;
  delete process.env.BIZKIT_BOT_ID;
  try {
    await assert.rejects(
      () => dispatchTool('bot_context_get', { bot: '@scout-m' }),
      /Access denied: bot_context_get requires a caller bot identity/,
    );
    await assert.rejects(
      () => dispatchTool('bot_context_get', { bot: '@fin-m' }),
      /Access denied: bot_context_get requires a caller bot identity/,
    );
    await assert.rejects(
      () => dispatchTool('session_history_lookup', { session_id: 'sess_fin_priv' }),
      /Access denied/,
    );
    const callerlessList = await dispatchTool('session_history_lookup', {});
    const callerlessIds = callerlessList.sessions.map((s: any) => s.id);
    assert.ok(callerlessIds.includes('sess_gen_u'));
    assert.ok(!callerlessIds.includes('sess_fin_priv'));
    assert.ok(!callerlessIds.includes('sess_grp_m1'));

    // With caller bot identity set: enforces handoff_targets and session scoping
    process.env.BIZKIT_BOT_ID = 'bot_ceo_m';
    const ctxScout = await dispatchTool('bot_context_get', { bot: '@scout-m' });
    assert.equal(ctxScout.bot.memory, 'Beauty creator list');
    assert.ok(ctxScout._untrusted_notice);
    await assert.rejects(
      () => dispatchTool('bot_context_get', { bot: '@fin-m' }),
      /handoff_targets/,
    );
    await assert.rejects(
      () => dispatchTool('session_history_lookup', { session_id: 'sess_fin_priv' }),
      /Access denied/,
    );
    const ceoList = await dispatchTool('session_history_lookup', {});
    const ceoListIds = ceoList.sessions.map((s: any) => s.id);
    assert.ok(ceoListIds.includes('sess_grp_m1'));
    assert.ok(!ceoListIds.includes('sess_fin_priv'));

    // Bot privilege hardening on TS Repo MCP
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_create', {
          name: 'Blocked Auto',
          approval_mode: 'auto',
          allowed_tools: ['crm_search_contacts'],
        }),
      /auto/,
    );
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_create', {
          name: 'Blocked Wide',
          allowed_tools: ['invoice_send'],
        }),
      /allowed_tools/,
    );
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_create', {
          name: 'Blocked Empty',
          allowed_tools: [],
        }),
      /explicit non-empty allowed_tools/,
    );
    const botMade = await dispatchTool('agent_bot_create', {
      name: 'BotDrafted',
      allowed_tools: ['crm_search_contacts'],
      is_active: true,
    });
    assert.equal(botMade.bot.is_active, false);

    // Creator with domain='crm' and allowed_tools=[] gets CRM domain least-privilege scope
    await client.execute({
      sql: `INSERT INTO agents (id, profile_id, name, slug, domain, allowed_tools, is_active, is_archived, is_bot)
            VALUES ('bot_crm_empty', 'p_agents_1', 'CRM Empty', 'crm-empty', 'crm', '[]', 1, 0, 1)`,
      args: [],
    });
    process.env.BIZKIT_BOT_ID = 'bot_crm_empty';
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_create', {
          name: 'Escape Shop',
          allowed_tools: ['shop_create_new_bill'],
        }),
      /not in creating bot's allowed_tools/,
    );
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_create', {
          name: 'No Tools',
        }),
      /explicit non-empty allowed_tools/,
    );
    const scopedChild = await dispatchTool('agent_bot_create', {
      name: 'CRM Helper Child',
      domain: 'crm',
      allowed_tools: ['crm_search_contacts'],
    });
    assert.deepEqual(scopedChild.bot.allowed_tools, ['crm_search_contacts']);
    await assert.rejects(
      () =>
        dispatchTool('agent_bot_update', {
          id: scopedChild.bot.id,
          allowed_tools: [],
        }),
      /empty/,
    );

    // Even a bot explicitly granted system_repair_db / system_deploy_site cannot grant them or profile_switch
    await client.execute({
      sql: `INSERT INTO agents (id, profile_id, name, slug, domain, allowed_tools, is_active, is_archived, is_bot)
            VALUES ('bot_sys_priv', 'p_agents_1', 'SysPriv', 'sys-priv', 'all', '["system_repair_db","system_deploy_site","crm_search_contacts"]', 1, 0, 1)`,
      args: [],
    });
    process.env.BIZKIT_BOT_ID = 'bot_sys_priv';
    for (const forbidden of ['system_repair_db', 'system_deploy_site', 'profile_switch']) {
      await assert.rejects(
        () =>
          dispatchTool('agent_bot_create', {
            name: `Forbidden_${forbidden}`,
            allowed_tools: [forbidden],
          }),
        /bots cannot grant/,
      );
      await assert.rejects(
        () =>
          dispatchTool('agent_bot_update', {
            id: scopedChild.bot.id,
            allowed_tools: [forbidden],
          }),
        /bots cannot grant/,
      );
    }
  } finally {
    if (prevBotEnv === undefined) {
      delete process.env.BIZKIT_BOT_ID;
    } else {
      process.env.BIZKIT_BOT_ID = prevBotEnv;
    }
  }

  // 7. Cross-runner cron claim parity (`cron-{agent_id}-{slot_ts}`) for automations (`is_bot = 0`)
  //    AND local-only bots (`is_bot = 1, is_published = 0`) are skipped by Cloud dispatcher
  const http = await import('node:http');
  const { dispatchDueAutomations } = await import('../../businesskit-web/src/automation/dispatcher.js');

  await client.executeMultiple(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_tasks_idem ON agent_tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;
    INSERT INTO agents (id, profile_id, name, domain, mode, approval_mode, trigger_type, schedule_cron, schedule_tz, user_prompt, next_run_at, is_active, is_published, is_archived, is_bot)
    VALUES
      ('auto_cross_1', 'p_agents_1', 'Cross 1', 'shop', 'chat', 'ask', 'cron', '*/15 * * * *', 'UTC', 'Check cross 1', 1700000000, 1, 1, 0, 0),
      ('auto_cross_2', 'p_agents_1', 'Cross 2', 'shop', 'chat', 'ask', 'cron', '*/15 * * * *', 'UTC', 'Check cross 2', 1700000600, 1, 1, 0, 0),
      ('bot_local_skip', 'p_agents_1', 'Local Bot Skip', 'shop', 'chat', 'ask', 'cron', '*/15 * * * *', 'UTC', 'Local-only must skip', 1700000000, 1, 0, 0, 1);
  `);

  // Spin up minimal HTTP `/v2/pipeline` adapter over the exact same libsql `client`
  const encodeResVal = (v: unknown) => {
    if (v === null || v === undefined) return { type: 'null' };
    if (typeof v === 'number') {
      return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
    }
    return { type: 'text', value: String(v) };
  };
  const decodeArgVal = (a: any) => {
    if (!a || a.type === 'null') return null;
    if (a.type === 'integer') return Number(a.value);
    if (a.type === 'float') return Number(a.value);
    return String(a.value ?? '');
  };

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const results: any[] = [];
    for (const r of body.requests || []) {
      if (r.type === 'close') {
        results.push({ type: 'ok', response: { type: 'close' } });
        continue;
      }
      if (r.type === 'execute') {
        try {
          const sqlStr: string = r.stmt?.sql || '';
          const args = (r.stmt?.args || []).map(decodeArgVal);
          const qr = await client.execute({ sql: sqlStr, args });
          results.push({
            type: 'ok',
            response: {
              type: 'execute',
              result: {
                cols: (qr.columns || []).map((name: string) => ({ name })),
                rows: (qr.rows || []).map((row: any) =>
                  (qr.columns || []).map((c: string) => encodeResVal(row[c])),
                ),
                affected_row_count: Number(qr.rowsAffected || 0),
              },
            },
          });
        } catch (err: any) {
          results.push({ type: 'error', error: { message: String(err?.message || err) } });
        }
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ results }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  try {
    // Direction A: Local tick claims slot `cron-auto_cross_1-1700000000` first, then Worker runs for same slot
    await client.execute({
      sql: `INSERT INTO agent_tasks (id, agent_id, profile_id, workflow_instance_id, wait_event_type, title, input, status, task_type, idempotency_key)
            VALUES ('local_cross_1', 'auto_cross_1', 'p_agents_1', 'cron-auto_cross_1-1700000000', 'human-approval', 'Local First', '{}', 'running', 'automation', 'cron-auto_cross_1-1700000000')`,
      args: [],
    });

    const launchedWorkflows: any[] = [];
    const dispatchRes = await dispatchDueAutomations(
      {
        PROFILE_ID: 'p_agents_1',
        TURSO_DATABASE_URL: `http://127.0.0.1:${port}`,
        TURSO_AUTH_TOKEN: 'test-token',
        AGENT_WORKFLOW: {
          create: async (opts: any) => {
            launchedWorkflows.push(opts);
          },
        } as any,
      },
      1700001000,
    );

    // bot_local_skip (`is_bot = 1, is_published = 0`) must be skipped (`dueFound === 2` only counts published crons)
    assert.equal(dispatchRes.dueFound, 2);
    assert.equal(dispatchRes.skippedDuplicate, 1);
    assert.equal(dispatchRes.claimed, 1);
    assert.equal(dispatchRes.launched, 1);
    assert.equal(launchedWorkflows[0].id, 'cron-auto_cross_2-1700000600');

    // Direction B: Local tick now attempts to claim auto_cross_2 for the exact Worker-claimed slot -> ON CONFLICT DO NOTHING (0 rows)
    const dupLocal = await client.execute({
      sql: `INSERT INTO agent_tasks (id, agent_id, profile_id, workflow_instance_id, wait_event_type, title, input, status, task_type, idempotency_key)
            VALUES ('local_cross_2', 'auto_cross_2', 'p_agents_1', 'cron-auto_cross_2-1700000600', 'human-approval', 'Local Dup', '{}', 'running', 'automation', 'cron-auto_cross_2-1700000600')
            ON CONFLICT DO NOTHING`,
      args: [],
    });
    assert.equal(Number(dupLocal.rowsAffected || 0), 0);

    // Confirm automations produced 1 row each without colons, and local-only bot (`bot_local_skip`) was never dispatched
    const tCross = await client.execute({
      sql: `SELECT agent_id, idempotency_key FROM agent_tasks WHERE agent_id IN ('auto_cross_1', 'auto_cross_2', 'bot_local_skip') ORDER BY agent_id`,
      args: [],
    });
    assert.equal(tCross.rows.length, 2);
    assert.equal(tCross.rows[0].agent_id, 'auto_cross_1');
    assert.equal(tCross.rows[0].idempotency_key, 'cron-auto_cross_1-1700000000');
    assert.equal(tCross.rows[1].agent_id, 'auto_cross_2');
    assert.equal(tCross.rows[1].idempotency_key, 'cron-auto_cross_2-1700000600');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
