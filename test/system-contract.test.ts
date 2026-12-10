// test/system-contract.test.ts
// E2E contract tests for businesskit-agent `system_*` MCP tools against SQLite.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { __setDbClientForTest, setActiveProfileId } from '../src/db.js';
import { dispatchTool } from '../src/tools/index.js';

test('TS system_* tools inspect real SQLite schema, connections, and return structured fallbacks', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute(`
    CREATE TABLE profile_apps (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL UNIQUE,
      installed TEXT NOT NULL DEFAULT '[]'
    )
  `);
  await client.execute(`
    CREATE TABLE connections (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      service TEXT NOT NULL,
      name TEXT,
      extra TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    )
  `);
  await client.execute({
    sql: `INSERT INTO profile_apps (id, profile_id, installed) VALUES ('apps-p1', 'p_sys_e2e', '["shop","inbox"]')`,
    args: [],
  });
  await client.execute({
    sql: `INSERT INTO connections (id, profile_id, service, name, extra, is_active, created_at, updated_at)
          VALUES ('cf1', 'p_sys_e2e', 'cloudflare', 'CF', 'acct_999', 1, 10, 10)`,
    args: [],
  });

  __setDbClientForTest(client as any, 'p_sys_e2e');
  setActiveProfileId('p_sys_e2e');

  // 1. system_get_capabilities
  const caps = await dispatchTool('system_get_capabilities', { domain: 'system' });
  assert.equal(caps.active_domains.length, 1);
  assert.equal(caps.active_domains[0].name, 'system');
  assert.ok(caps.total_tools >= 128);

  // 2. system_get_db_status
  const dbStatus = await dispatchTool('system_get_db_status', { include_all: true });
  assert.equal(dbStatus.profile_id, 'p_sys_e2e');
  assert.deepEqual(dbStatus.installed_apps, ['shop', 'inbox']);
  assert.equal(dbStatus.table_count, 2);
  assert.ok(dbStatus.tables.includes('profile_apps'));
  assert.equal(dbStatus.column_counts_by_table.profile_apps, 3);

  // 3. system_repair_db (desktop guidance fallback over external MCP)
  const repair = await dispatchTool('system_repair_db', { app_id: 'shop' });
  assert.equal(repair.success, false);
  assert.equal(repair.desktop_repair_required, true);
  assert.equal(repair.app_id, 'shop');

  // 4. system_get_deploy_status & system_deploy_site
  const deployStatus = await dispatchTool('system_get_deploy_status', {});
  assert.equal(deployStatus.cloudflare_connected, true);
  assert.equal(deployStatus.cf_account_id, 'acct_999');
  assert.equal(deployStatus.desktop_deploy_available, false);

  const deploySite = await dispatchTool('system_deploy_site', {});
  assert.equal(deploySite.success, false);
  assert.equal(deploySite.desktop_deploy_available, false);
});
