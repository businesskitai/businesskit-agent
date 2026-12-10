// test/artifacts-contract.test.ts
// Contract test running artifact_* tools against the REAL provisioned
// Rust artifacts + agents SQLite DDL.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { __setDbClientForTest } from '../src/db.js';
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

test('TS artifact_* contract tests against real Rust SQLite DDL', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');

  // Provision artifacts DDL + agents DDL
  const artSrc = fs.readFileSync(
    path.join(repoRoot, 'src-tauri/src/db/schema/artifacts.rs'),
    'utf8'
  );
  const tblMatch = artSrc.match(/ARTIFACTS_CREATE_SQL: &str = r#"([\s\S]*?)"#;/);
  assert.ok(tblMatch, 'ARTIFACTS_CREATE_SQL found');
  await client.execute(tblMatch[1]);
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_artifacts_profile ON artifacts (profile_id, is_archived, type, updated_at DESC)'
  );
  await client.execute(
    'CREATE INDEX IF NOT EXISTS idx_artifacts_domain ON artifacts (profile_id, domain, cms_id, updated_at DESC)'
  );
  await client.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_artifacts_slug ON artifacts (profile_id, slug) WHERE slug IS NOT NULL'
  );

  for (const stmt of extractRustSchemaStatements('src-tauri/src/db/schema/agents.rs', 'SCHEMA_SQL')) {
    await client.execute(stmt);
  }

  __setDbClientForTest(client as any, 'prof_test');

  // 1. /report weekly sales -> artifact_create
  const created = await dispatchTool('artifact_create', {
    name: 'Weekly Sales Report',
    type: 'report',
    html: '<!DOCTYPE html><html><head><style>body{font-family:sans-serif}</style></head><body><h1>Weekly Sales</h1><p>Total: $12,400</p></body></html>',
  });
  assert.equal(created.type, 'report');
  assert.equal(created.source, 'agent');
  assert.equal(created.rev, 1);

  const rowRes = await client.execute({
    sql: 'SELECT id, type, source, rev FROM artifacts WHERE id = ?',
    args: [created.id],
  });
  console.log('DB row after artifact_create:', rowRes.rows[0]);
  assert.equal(rowRes.rows.length, 1);
  assert.equal(rowRes.rows[0].type, 'report');
  assert.equal(rowRes.rows[0].source, 'agent');
  assert.equal(Number(rowRes.rows[0].rev), 1);

  // 2. artifact_edit valid rev 1 -> rev 2, copies prev_html
  const edited = await dispatchTool('artifact_edit', {
    id: created.id,
    base_rev: 1,
    edits: [{ old_str: 'Total: $12,400', new_str: 'Total: $14,900' }],
  });
  assert.equal(edited.ok, true);
  assert.equal(edited.rev, 2);

  // 3. artifact_edit with stale base_rev=1 returns conflict
  const conflict = await dispatchTool('artifact_edit', {
    id: created.id,
    base_rev: 1,
    edits: [{ old_str: 'Total: $14,900', new_str: 'Total: $99,999' }],
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(Number(conflict.current.rev), 2);
  console.log('Stale base_rev conflict result:', {
    conflict: conflict.conflict,
    current_rev: Number(conflict.current.rev),
  });

  // 4. Reject GSAP & base64 media
  await assert.rejects(
    dispatchTool('artifact_create', {
      name: 'Bad Video',
      type: 'video',
      html: '<div data-composition-id="x"><script>gsap.to(".a",{x:10})</script></div>',
    }),
    /GSAP is not permitted/
  );
  await assert.rejects(
    dispatchTool('artifact_create', {
      name: 'Bad Image',
      type: 'report',
      html: '<img src="data:image/png;base64,AAAA" />',
    }),
    /Base64-encoded media/
  );

  // 5. artifact_publish queues awaiting_approval in agent_tasks, keeps is_published=0
  const pubReq = await dispatchTool('artifact_publish', {
    id: created.id,
    slug: 'weekly-sales',
  });
  assert.equal(pubReq.status, 'awaiting_approval');
  const taskRes = await client.execute({
    sql: 'SELECT id, agent_id, status, task_type, source_id FROM agent_tasks WHERE id = ?',
    args: [pubReq.approval_id],
  });
  console.log('DB agent_tasks row for artifact_publish:', taskRes.rows[0]);
  assert.equal(taskRes.rows[0].status, 'awaiting_approval');
  assert.equal(taskRes.rows[0].agent_id, 'artifacts');

  const artCheck = await client.execute({
    sql: 'SELECT is_published, user_id, updated_by FROM artifacts WHERE id = ?',
    args: [created.id],
  });
  assert.equal(Number(artCheck.rows[0].is_published), 0);
  assert.equal(artCheck.rows[0].user_id, 'owner');
  assert.equal(artCheck.rows[0].updated_by, 'agent');

  // 6. Create carousel ('carousels' normalized -> 'carousel') with domain/cms_id + filter
  const carousel = await dispatchTool('artifact_create', {
    name: 'Compound Interest Carousel',
    type: 'carousels',
    domain: 'social',
    cms_id: 'post_cmp_01',
    metadata: { aspectRatio: '4:5', platform: 'linkedin' },
    html: '<!DOCTYPE html><html><head><style>.slide{width:1080px;height:1350px;}</style></head><body><section class="slide"><h1>Stop saving.</h1></section></body></html>',
  });
  assert.equal(carousel.type, 'carousel');
  assert.equal(carousel.domain, 'social');
  assert.equal(carousel.cms_id, 'post_cmp_01');

  const filtered = await dispatchTool('artifact_list', {
    type: 'carousels',
    domain: 'social',
    cms_id: 'post_cmp_01',
  });
  assert.equal(filtered.count, 1);
  assert.equal(filtered.artifacts[0].id, carousel.id);

  // 7. artifact_list_media works against real media schema & ignores base64/data URLs
  await client.execute(`CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'owner',
    filename TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    file_type TEXT NOT NULL DEFAULT 'image',
    media_type TEXT NOT NULL DEFAULT 'image',
    url TEXT NOT NULL DEFAULT '',
    local_url TEXT,
    alt_text TEXT,
    thumbnail_url TEXT,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    mime_type TEXT,
    width INTEGER,
    height INTEGER,
    storage_provider TEXT NOT NULL DEFAULT 'r2',
    asset_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  )`);
  await client.execute({
    sql: `INSERT INTO media (id, profile_id, filename, name, file_type, media_type, url, mime_type, alt_text)
          VALUES ('med_1', 'prof_test', 'hero.mp4', 'Hero Promo', 'video', 'video', 'https://cdn.example.com/hero.mp4', 'video/mp4', 'Product demo'),
                 ('med_2', 'prof_test', 'bgm.mp3', 'Upbeat Track', 'other', 'other', 'https://cdn.example.com/bgm.mp3', 'audio/mpeg', 'Background music'),
                 ('med_3', 'prof_test', 'bad.png', 'Inline Bad', 'image', 'image', 'data:image/png;base64,AAAA', 'image/png', 'Inline')`,
    args: [],
  });
  const mediaAll = await dispatchTool('artifact_list_media', { file_type: 'all' });
  assert.equal(mediaAll.count, 2);
  const mediaAudio = await dispatchTool('artifact_list_media', { file_type: 'audio' });
  assert.equal(mediaAudio.count, 1);
  assert.equal(mediaAudio.media[0].url, 'https://cdn.example.com/bgm.mp3');
});
