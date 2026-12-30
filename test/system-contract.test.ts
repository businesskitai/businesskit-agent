// test/system-contract.test.ts
// E2E contract tests for businesskit-agent `system_*` MCP tools against SQLite.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import {
  __setDbClientForTest,
  assertProfileExistsInDb,
  assertValidProfileId,
  getActiveProfileId,
  isUnexpandedProfilePlaceholder,
  runWithTursoDb,
  setActiveProfileId,
} from '../src/db.js';
import { dispatchTool } from '../src/tools/index.js';
import { resolveProfileFlag } from '../src/server.js';
import { handleAutomationFetch } from '../../businesskit-web/src/automation/routes.js';
import {
  contentUpdatePublishes,
  pagePublishPublishes,
  requiresApprovalBeforeAction,
} from '../../businesskit-web/src/automation/actions.js';
import { requiresBotApproval } from '../../businesskit-web/src/automation/bot-tools.js';
import { signPayload } from '../../businesskit-web/src/automation/auth.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

  // 5. profile_switch is disabled in a per-client clone
  await assert.rejects(
    () => dispatchTool('profile_switch', { profile_id: 'other_client' }),
    /profile_switch is disabled/
  );
  assert.equal(await getActiveProfileId(), 'p_sys_e2e');
});

test('getActiveProfileId never falls back to default or first of multiple profiles', async () => {
  const prevPid = process.env.PROFILE_ID;
  const prevBkPid = process.env.BK_PROFILE_ID;
  delete process.env.PROFILE_ID;
  delete process.env.BK_PROFILE_ID;
  try {
    // 0 profiles -> must throw (never 'default')
    const emptyDb = createClient({ url: ':memory:' });
    await emptyDb.execute('CREATE TABLE profiles (id TEXT PRIMARY KEY)');
    __setDbClientForTest(null);
    __setDbClientForTest(emptyDb as any);
    await assert.rejects(() => getActiveProfileId(), /No profile found|No profile configured/);

    // Exactly 1 profile -> auto-select allowed
    const oneDb = createClient({ url: ':memory:' });
    await oneDb.execute('CREATE TABLE profiles (id TEXT PRIMARY KEY)');
    await oneDb.execute("INSERT INTO profiles (id) VALUES ('only_client')");
    __setDbClientForTest(null);
    __setDbClientForTest(oneDb as any);
    assert.equal(await getActiveProfileId(), 'only_client');

    // 2+ profiles -> must throw (never pick first row)
    const multiDb = createClient({ url: ':memory:' });
    await multiDb.execute('CREATE TABLE profiles (id TEXT PRIMARY KEY)');
    await multiDb.execute("INSERT INTO profiles (id) VALUES ('client_a')");
    await multiDb.execute("INSERT INTO profiles (id) VALUES ('client_b')");
    __setDbClientForTest(null);
    __setDbClientForTest(multiDb as any);
    await assert.rejects(() => getActiveProfileId(), /Multiple profiles found/);
  } finally {
    __setDbClientForTest(null);
    if (prevPid !== undefined) process.env.PROFILE_ID = prevPid;
    if (prevBkPid !== undefined) process.env.BK_PROFILE_ID = prevBkPid;
  }
});

test('setup scripts refuse to generate unlocked MCP configs without a profile', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-home-'));
  const fakeBin = path.join(fakeHome, 'businesskit');
  fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  try {
    assert.throws(() => {
      execFileSync('bash', ['scripts/setup.sh'], {
        cwd: path.resolve(process.cwd()),
        env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin, BUSINESSKIT_PROFILE: '' },
        stdio: 'pipe',
      });
    }, /No profile selected/i);

    assert.throws(() => {
      execFileSync('npx', ['tsx', 'scripts/setup.ts'], {
        cwd: path.resolve(process.cwd()),
        env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin, BUSINESSKIT_PROFILE: '' },
        stdio: 'pipe',
      });
    }, /No profile selected/i);

    const plugin = JSON.parse(fs.readFileSync('.superconsole-plugin/plugin.json', 'utf8'));
    assert.ok(plugin.args.includes('--profile'), 'plugin.json top-level args must include --profile');
    assert.ok(plugin.mcp[0].args.includes('--profile'), 'plugin.json mcp[0].args must include --profile');

    assert.throws(() => {
      execFileSync('bash', ['scripts/setup.sh', '--all'], {
        cwd: path.resolve(process.cwd()),
        env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin },
        stdio: 'pipe',
      });
    }, /--all is disabled/i);

    assert.throws(() => {
      execFileSync('npx', ['tsx', 'scripts/setup.ts', '--all'], {
        cwd: path.resolve(process.cwd()),
        env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin },
        stdio: 'pipe',
      });
    }, /--all is disabled/i);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('resolveProfileFlag honors --profile, matches PROFILE_ID, and fails closed on mismatch or empty flag', () => {
  const prevPid = process.env.PROFILE_ID;
  const prevBkPid = process.env.BK_PROFILE_ID;
  delete process.env.PROFILE_ID;
  delete process.env.BK_PROFILE_ID;
  try {
    assert.equal(resolveProfileFlag(['--profile', 'p_flag']), 'p_flag');
    assert.equal(resolveProfileFlag(['--profile=p_eq']), 'p_eq');
    assert.equal(resolveProfileFlag([]), undefined);

    process.env.PROFILE_ID = 'p_env';
    assert.equal(resolveProfileFlag([]), 'p_env');
    assert.equal(resolveProfileFlag(['--profile', 'p_env']), 'p_env');
    assert.throws(() => resolveProfileFlag(['--profile', 'p_other']), /Profile mismatch/);
    assert.throws(() => resolveProfileFlag(['--profile=p_other']), /Profile mismatch/);

    delete process.env.PROFILE_ID;
    process.env.BK_PROFILE_ID = 'p_bk';
    assert.equal(resolveProfileFlag(['--profile', 'p_bk']), 'p_bk');
    assert.throws(() => resolveProfileFlag(['--profile', 'p_other']), /Profile mismatch/);

    delete process.env.BK_PROFILE_ID;
    assert.throws(() => resolveProfileFlag(['--profile']), /non-empty profile ID/);
    assert.throws(() => resolveProfileFlag(['--profile', '']), /non-empty profile ID/);
    assert.throws(() => resolveProfileFlag(['--profile=']), /non-empty profile ID/);
    assert.throws(() => resolveProfileFlag(['--profile', '--other']), /non-empty profile ID/);
  } finally {
    if (prevPid !== undefined) process.env.PROFILE_ID = prevPid;
    else delete process.env.PROFILE_ID;
    if (prevBkPid !== undefined) process.env.BK_PROFILE_ID = prevBkPid;
    else delete process.env.BK_PROFILE_ID;
  }
});

test('MCP configs and templates lock profile via PROFILE_ID or --profile', () => {
  for (const cfgPath of [
    'mcp_config.json',
    '.mcp.json',
    '.cursor/mcp.json',
    '.gemini/mcp_config.json',
  ]) {
    if (!fs.existsSync(cfgPath)) continue; // local IDE configs are gitignored in fresh clones
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.mcpServers.businesskit.env.PROFILE_ID, '${PROFILE_ID}', `${cfgPath} must include PROFILE_ID`);
  }
  const hasVscode = fs.existsSync('.vscode/mcp.json');
  const vscodeCfg = hasVscode ? JSON.parse(fs.readFileSync('.vscode/mcp.json', 'utf8')) : null;
  if (vscodeCfg) {
    assert.equal(vscodeCfg.servers.businesskit.env.PROFILE_ID, '${PROFILE_ID}', '.vscode/mcp.json must include PROFILE_ID');
  }

  for (const tpl of [
    'templates/antigravity.json',
    'templates/claude-code.mcp.json',
    'templates/cursor.mcp.json',
  ]) {
    const cfg = JSON.parse(fs.readFileSync(tpl, 'utf8'));
    assert.ok(cfg.mcpServers.businesskit.args.includes('--profile'), `${tpl} must include --profile`);
  }
  const vscodeTpl = JSON.parse(fs.readFileSync('templates/vscode.mcp.json', 'utf8'));
  assert.ok(vscodeTpl.servers.businesskit.args.includes('--profile'), 'templates/vscode.mcp.json must include --profile');

  // Gitignored local MCP configs must not hold real tokens or secrets when present
  for (const cfgPath of [
    '.mcp.json',
    '.cursor/mcp.json',
    '.gemini/mcp_config.json',
  ]) {
    if (!fs.existsSync(cfgPath)) continue;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const env = cfg.mcpServers.businesskit.env || {};
    assert.equal(env.TURSO_DATABASE_URL, '${TURSO_DATABASE_URL}', `${cfgPath} must not contain a real DB URL`);
    assert.equal(env.TURSO_AUTH_TOKEN, '${TURSO_AUTH_TOKEN}', `${cfgPath} must not contain a real auth token`);
  }
  if (vscodeCfg) {
    const vEnv = vscodeCfg.servers.businesskit.env || {};
    assert.equal(vEnv.TURSO_DATABASE_URL, '${TURSO_DATABASE_URL}', '.vscode/mcp.json must not contain a real DB URL');
    assert.equal(vEnv.TURSO_AUTH_TOKEN, '${TURSO_AUTH_TOKEN}', '.vscode/mcp.json must not contain a real auth token');
  }
});

test('empty or unexpanded placeholders fail closed everywhere and unknown profile IDs are blocked before writes', async () => {
  const prevPid = process.env.PROFILE_ID;
  const prevBkPid = process.env.BK_PROFILE_ID;
  delete process.env.PROFILE_ID;
  delete process.env.BK_PROFILE_ID;
  try {
    for (const bad of ['', '   ', '${PROFILE_ID}', '${BK_PROFILE_ID}', '{{PROFILE_ID}}']) {
      assert.throws(() => assertValidProfileId(bad, 'PROFILE_ID'));
      assert.throws(() => setActiveProfileId(bad));
      await assert.rejects(() => runWithTursoDb({ url: 'https://example.turso.io', token: 'tok', profileId: bad }, async () => {}));
      if (bad.trim()) {
        assert.equal(isUnexpandedProfilePlaceholder(bad), true);
        assert.throws(() => resolveProfileFlag(['--profile', bad]));
        assert.throws(() => resolveProfileFlag([`--profile=${bad}`]));
      }
    }

    // Explicitly set env var to empty or unexpanded placeholder must fail closed
    process.env.PROFILE_ID = '';
    assert.throws(() => resolveProfileFlag([]), /non-empty profile ID/);
    __setDbClientForTest(null);
    await assert.rejects(() => getActiveProfileId(), /non-empty profile ID/);

    process.env.PROFILE_ID = '${PROFILE_ID}';
    assert.throws(() => resolveProfileFlag([]), /unexpanded placeholder/);
    await assert.rejects(() => getActiveProfileId(), /unexpanded placeholder/);

    delete process.env.PROFILE_ID;
    process.env.BK_PROFILE_ID = '{{PROFILE_ID}}';
    assert.throws(() => resolveProfileFlag([]), /unexpanded placeholder/);
    await assert.rejects(() => getActiveProfileId(), /unexpanded placeholder/);

    // Verify DB existence check before any write when `profiles` table exists
    delete process.env.BK_PROFILE_ID;
    const db = createClient({ url: ':memory:' });
    await db.execute('CREATE TABLE profiles (id TEXT PRIMARY KEY)');
    await db.execute("INSERT INTO profiles (id) VALUES ('p_real')");
    await db.execute(`
      CREATE TABLE contacts (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        name TEXT,
        email TEXT,
        phone TEXT,
        company TEXT,
        tags TEXT,
        source TEXT,
        notes TEXT,
        created_at INTEGER,
        updated_at INTEGER
      )
    `);
    __setDbClientForTest(db as any, 'p_ghost');
    await assert.rejects(() => assertProfileExistsInDb('p_ghost'), /does not exist in the database/);
    await assert.rejects(
      () => dispatchTool('contact_create', { name: 'Ghost User', email: 'ghost@example.com' }),
      /does not exist in the database/
    );
    const countAfterGhost = await db.execute('SELECT COUNT(*) AS c FROM contacts');
    assert.equal(Number(countAfterGhost.rows[0].c), 0, 'write must be blocked when profile ID is missing in DB');

    setActiveProfileId('p_real');
    await assertProfileExistsInDb('p_real');
  } finally {
    __setDbClientForTest(null);
    if (prevPid !== undefined) process.env.PROFILE_ID = prevPid;
    else delete process.env.PROFILE_ID;
    if (prevBkPid !== undefined) process.env.BK_PROFILE_ID = prevBkPid;
    else delete process.env.BK_PROFILE_ID;
  }
});

test('setup scripts reject unexpanded placeholders and generate locked configs in a fresh clone', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-home-'));
  const fakeClone = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-clone-'));
  const fakeBin = path.join(fakeHome, 'businesskit');
  fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(fakeClone, 'scripts'), { recursive: true });
  fs.copyFileSync('scripts/setup.sh', path.join(fakeClone, 'scripts/setup.sh'));
  fs.copyFileSync('scripts/setup.ts', path.join(fakeClone, 'scripts/setup.ts'));
  try {
    // Reject unexpanded placeholders in both scripts
    for (const bad of ['${PROFILE_ID}', '{{PROFILE_ID}}']) {
      assert.throws(() => {
        execFileSync('bash', ['scripts/setup.sh', bad], {
          cwd: fakeClone,
          env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin },
          stdio: 'pipe',
        });
      }, /unexpanded placeholder/i);

      assert.throws(() => {
        execFileSync('npx', ['tsx', path.join(fakeClone, 'scripts/setup.ts'), bad], {
          cwd: fakeClone,
          env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin },
          stdio: 'pipe',
        });
      }, /unexpanded placeholder/i);
    }

    // Fresh clone generation with setup.sh
    execFileSync('bash', ['scripts/setup.sh', 'p_fresh_sh'], {
      cwd: fakeClone,
      env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin, PATH: '/usr/bin:/bin' },
      stdio: 'pipe',
    });
    for (const rel of ['.mcp.json', '.cursor/mcp.json', '.gemini/mcp_config.json']) {
      const cfg = JSON.parse(fs.readFileSync(path.join(fakeClone, rel), 'utf8'));
      assert.deepEqual(cfg.mcpServers.businesskit.args, ['--mcp', '--profile', 'p_fresh_sh']);
      assert.equal(cfg.mcpServers.businesskit.env, undefined, `${rel} should not embed plaintext tokens`);
    }
    const vsSh = JSON.parse(fs.readFileSync(path.join(fakeClone, '.vscode/mcp.json'), 'utf8'));
    assert.deepEqual(vsSh.servers.businesskit.args, ['--mcp', '--profile', 'p_fresh_sh']);
    assert.equal(vsSh.servers.businesskit.env, undefined);

    // Fresh clone generation with setup.ts
    execFileSync('npx', ['tsx', path.join(fakeClone, 'scripts/setup.ts'), 'p_fresh_ts'], {
      cwd: fakeClone,
      env: { ...process.env, HOME: fakeHome, BUSINESSKIT_BIN: fakeBin },
      stdio: 'pipe',
    });
    for (const rel of ['.mcp.json', '.cursor/mcp.json', '.gemini/mcp_config.json']) {
      const cfg = JSON.parse(fs.readFileSync(path.join(fakeClone, rel), 'utf8'));
      assert.deepEqual(cfg.mcpServers.businesskit.args, ['--mcp', '--profile', 'p_fresh_ts']);
      assert.equal(cfg.mcpServers.businesskit.env, undefined);
    }
    const vsTs = JSON.parse(fs.readFileSync(path.join(fakeClone, '.vscode/mcp.json'), 'utf8'));
    assert.deepEqual(vsTs.servers.businesskit.args, ['--mcp', '--profile', 'p_fresh_ts']);
    assert.equal(vsTs.servers.businesskit.env, undefined);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(fakeClone, { recursive: true, force: true });
  }
});

test('Worker /mcp returns 400 when profile_id is missing or unexpanded', async () => {
  const secret = 'test_worker_profile_secret';
  const callMcp = async (pathAndQuery: string, envProfile?: string) => {
    const rawBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'system_get_db_status', arguments: {} },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = await signPayload(secret, ts, rawBody, 'POST', pathAndQuery);
    const req = new Request(`https://worker.example${pathAndQuery}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BK-Timestamp': String(ts),
        'X-BK-Signature': sig,
      },
      body: rawBody,
    });
    const res = await handleAutomationFetch(
      req,
      { AUTOMATION_SIGNING_SECRET: secret, ...(envProfile !== undefined ? { PROFILE_ID: envProfile } : {}) } as any,
      { waitUntil: () => {} } as any,
    );
    assert.ok(res);
    return { status: res.status, json: (await res.json()) as any };
  };

  for (const [pq, envPid] of [
    ['/mcp', undefined],
    ['/mcp?profile_id=', ''],
    ['/mcp?profile_id=%24%7BPROFILE_ID%7D', undefined],
    ['/mcp', '${PROFILE_ID}'],
    ['/mcp', '{{PROFILE_ID}}'],
  ] as const) {
    const out = await callMcp(pq, envPid);
    assert.equal(out.status, 400, `expected 400 for ${pq} env=${String(envPid)}`);
    assert.match(String(out.json?.error?.message || ''), /profile_id/i);
  }
});

test('unattended runs require approval for content_delete, collection_delete, and publishing content_update; /approve requires profileId', async () => {
  // 1. contentUpdatePublishes helper
  assert.equal(contentUpdatePublishes({ published: true }), true);
  assert.equal(contentUpdatePublishes({ published: 1 }), true);
  assert.equal(contentUpdatePublishes({ status: 'published' }), true);
  assert.equal(contentUpdatePublishes({ status: 'publish' }), true);
  assert.equal(contentUpdatePublishes({ published: false }), false);
  assert.equal(contentUpdatePublishes({ status: 'draft' }), false);
  assert.equal(contentUpdatePublishes({ title: 'Only editing copy' }), false);

  // 2. Automations (even in auto mode with wildcard allowlist!)
  const allowAll = { allowlist: ['*'] };
  for (const mode of ['ask', 'auto', 'always_ask']) {
    assert.equal(requiresApprovalBeforeAction('content_delete', { content_id_or_slug: 'x' }, mode, allowAll, false), true);
    assert.equal(requiresApprovalBeforeAction('collection_delete', { collection_id_or_slug: 'c' }, mode, allowAll, false), true);
    assert.equal(requiresApprovalBeforeAction('content_update', { content_id_or_slug: 'x', published: true }, mode, allowAll, false), true);
    assert.equal(requiresApprovalBeforeAction('content_update', { content_id_or_slug: 'x', status: 'published' }, mode, allowAll, false), true);
  }
  assert.equal(requiresApprovalBeforeAction('content_update', { content_id_or_slug: 'x', title: 'Draft' }, 'ask', {}, false), false);
  assert.equal(requiresApprovalBeforeAction('shop_create_new_bill', { items: [] }, 'ask', {}, false), false);

  // 3. Bots (even in auto mode!)
  for (const mode of ['ask', 'auto', 'always_ask']) {
    assert.equal(requiresBotApproval(mode, 'content_delete', {}), true);
    assert.equal(requiresBotApproval(mode, 'collection_delete', {}), true);
    assert.equal(requiresBotApproval(mode, 'content_update', { published: true }), true);
    assert.equal(requiresBotApproval(mode, 'content_update', { status: 'publish' }), true);
  }
  assert.equal(requiresBotApproval('ask', 'content_update', { title: 'Draft', published: false }), false);
  assert.equal(requiresBotApproval('ask', 'shop_create_new_bill', {}), false);

  // 4. Worker /approve returns 400 if profileId is missing or unexpanded
  const secret = 'test_approve_secret';
  const callApprove = async (bodyObj: Record<string, unknown>, envProfile?: string) => {
    const rawBody = JSON.stringify(bodyObj);
    const ts = Math.floor(Date.now() / 1000);
    const sig = await signPayload(secret, ts, rawBody, 'POST', '/approve');
    const req = new Request('https://worker.example/approve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BK-Timestamp': String(ts),
        'X-BK-Signature': sig,
      },
      body: rawBody,
    });
    const res = await handleAutomationFetch(
      req,
      {
        AUTOMATION_SIGNING_SECRET: secret,
        AGENT_WORKFLOW: { get: async () => ({ sendEvent: async () => {} }) },
        ...(envProfile !== undefined ? { PROFILE_ID: envProfile } : {}),
      } as any,
      { waitUntil: () => {} } as any,
    );
    assert.ok(res);
    return { status: res.status, json: (await res.json()) as any };
  };

  for (const [body, envPid] of [
    [{ instanceId: 'wf_1', approved: true }, undefined],
    [{ instanceId: 'wf_1', approved: true, profileId: '' }, ''],
    [{ instanceId: 'wf_1', approved: true, profileId: '${PROFILE_ID}' }, undefined],
    [{ instanceId: 'wf_1', approved: true }, '{{PROFILE_ID}}'],
  ] as const) {
    const out = await callApprove(body, envPid);
    assert.equal(out.status, 400, `expected 400 for body=${JSON.stringify(body)} env=${String(envPid)}`);
    assert.match(String(out.json?.error || ''), /profileId/i);
  }

  // 5. Worker /mcp queues awaiting_approval (never executes delete/publish directly)
  assert.equal(pagePublishPublishes({}), true);
  assert.equal(pagePublishPublishes({ published: true }), true);
  assert.equal(pagePublishPublishes({ published: false }), false);
  assert.equal(pagePublishPublishes({ publish: false }), false);

  const executedSql: string[] = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    const parsed = JSON.parse(String(init?.body || '{}'));
    for (const r of parsed.requests || []) {
      if (r.type === 'execute' && r.stmt?.sql) executedSql.push(String(r.stmt.sql));
    }
    return new Response(
      JSON.stringify({
        results: (parsed.requests || []).map((reqItem: any) => {
          const sql = String(reqItem?.stmt?.sql || '');
          if (/^\s*SELECT\b/i.test(sql)) {
            const cols = [
              'id', 'cms_id', 'collection_id', 'parent_id', 'slug', 'title',
              'subtitle', 'excerpt', 'description', 'content', 'sections', 'faq',
              'seo_title', 'seo_description', 'seo_og_image', 'hero_image_url',
              'category_slug', 'published', 'archived', 'content_version',
            ];
            return {
              type: 'ok',
              response: {
                type: 'execute',
                result: {
                  cols: cols.map((name) => ({ name })),
                  rows: [[
                    { type: 'text', value: 'row_1' },
                    { type: 'text', value: 'blog' },
                    { type: 'text', value: 'col_1' },
                    { type: 'text', value: '' },
                    { type: 'text', value: 'slug-1' },
                    { type: 'text', value: 'Title 1' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'text', value: 'Body' },
                    { type: 'text', value: '[]' },
                    { type: 'text', value: '[]' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'text', value: '' },
                    { type: 'integer', value: '0' },
                    { type: 'integer', value: '0' },
                    { type: 'integer', value: '1' },
                  ]],
                  affected_row_count: 0,
                },
              },
            };
          }
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [], rows: [], affected_row_count: 1 } },
          };
        }),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as any;
  try {
    for (const [toolName, args] of [
      ['content_delete', { content_id_or_slug: 'post_1' }],
      ['collection_delete', { collection_id_or_slug: 'col_1' }],
      ['content_update', { content_id_or_slug: 'post_1', published: true }],
      ['page_publish', { page_id_or_slug: 'pg_1' }],
      ['page_publish', { page_id_or_slug: 'pg_1', published: true }],
    ] as const) {
      const rawBody = JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      });
      const ts = Math.floor(Date.now() / 1000);
      const pathAndQuery = '/mcp?profile_id=p_real';
      const sig = await signPayload(secret, ts, rawBody, 'POST', pathAndQuery);
      const req = new Request(`https://worker.example${pathAndQuery}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BK-Timestamp': String(ts),
          'X-BK-Signature': sig,
        },
        body: rawBody,
      });
      const res = await handleAutomationFetch(
        req,
        {
          AUTOMATION_SIGNING_SECRET: secret,
          TURSO_DATABASE_URL: 'https://fake.turso.io',
          TURSO_AUTH_TOKEN: 'fake_tok',
          PROFILE_ID: 'p_real',
        } as any,
        { waitUntil: () => {} } as any,
      );
      assert.ok(res);
      assert.equal(res.status, 200);
      const json = (await res.json()) as any;
      const payload = JSON.parse(json.result.content[0].text);
      assert.equal(payload.status, 'awaiting_approval', `${toolName} must queue approval on Worker /mcp`);
      assert.equal(payload.tool, toolName);
    }
    assert.ok(
      executedSql.every((s) => /^\s*SELECT\b/i.test(s) || s.includes('INSERT INTO agent_tasks') || s.includes('INSERT INTO approval_history')),
      'Worker /mcp must only snapshot SELECT and insert approval_history / agent_tasks',
    );
    assert.ok(executedSql.some((s) => s.includes('INSERT INTO approval_history')), 'Worker /mcp must log requested event in approval_history');
    assert.ok(executedSql.some((s) => s.includes('INSERT INTO agent_tasks')), 'Worker /mcp must queue awaiting_approval task');
    assert.ok(executedSql.every((s) => !/DELETE FROM content|DELETE FROM collections|UPDATE content|UPDATE pages/i.test(s)));

    // Unpublish (published: false) does NOT queue worker_mcp_approval
    executedSql.length = 0;
    const unpubBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'page_publish', arguments: { page_id_or_slug: 'pg_1', published: false } },
    });
    const tsU = Math.floor(Date.now() / 1000);
    const pqU = '/mcp?profile_id=p_real';
    const sigU = await signPayload(secret, tsU, unpubBody, 'POST', pqU);
    await handleAutomationFetch(
      new Request(`https://worker.example${pqU}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BK-Timestamp': String(tsU),
          'X-BK-Signature': sigU,
        },
        body: unpubBody,
      }),
      {
        AUTOMATION_SIGNING_SECRET: secret,
        TURSO_DATABASE_URL: 'https://fake.turso.io',
        TURSO_AUTH_TOKEN: 'fake_tok',
        PROFILE_ID: 'p_real',
      } as any,
      { waitUntil: () => {} } as any,
    );
    assert.ok(executedSql.every((s) => !s.includes('worker_mcp_approval')), 'unpublish must not queue worker_mcp_approval');
  } finally {
    globalThis.fetch = prevFetch;
  }
});
