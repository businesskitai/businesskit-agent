// test/worker-schema-lint.test.ts
// Schema-lint test: extracts every SQL statement in `businesskit-web/src/automation/*.ts`
// and prepares each one via SQLite `db.prepare(...)` against the REAL Rust SQLite DDL
// (`src-tauri/src/db/schema/*.rs` + `provision.rs`), failing on unknown tables or columns.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function extractAllCreateTablesFromRs(rsPath: string): string[] {
  const src = fs.readFileSync(rsPath, 'utf8');
  const out: string[] = [];
  const rawRe = /r#"(CREATE\s+TABLE[\s\S]*?)"#/gi;
  let m: RegExpExecArray | null;
  while ((m = rawRe.exec(src)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function extractSqlStringsFromTs(filePath: string): Array<{ file: string; line: number; variants: string[] }> {
  const src = fs.readFileSync(filePath, 'utf8');
  const results: Array<{ file: string; line: number; variants: string[] }> = [];

  // Match every `.execute(<sql>, ...)` argument (single string literal, double quoted, or backtick template)
  const callRe = /\.execute\s*\(\s*(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(src)) !== null) {
    const rawLit = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    const inner = rawLit.slice(1, -1);

    if (!/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(inner)) continue;

    // Expand known safe JS template interpolations across all variants
    let variants = [inner];
    if (inner.includes('${botFilterSql}')) {
      variants = variants.flatMap((v) => [
        v.replaceAll('${botFilterSql}', 'COALESCE(is_bot, 0) = 0'),
        v.replaceAll(
          '${botFilterSql}',
          "(COALESCE(is_bot, 0) = 0 OR (COALESCE(is_bot, 0) = 1 AND COALESCE(is_published, 0) = 1 AND trigger_type = 'cron'))",
        ),
      ]);
    }

    // Replace unaliased template placeholders only if none remain unexpected
    const unexpanded = variants.find((v) => v.includes('${'));
    assert.ok(
      !unexpanded,
      `Unrecognized template interpolation in SQL at ${path.basename(filePath)}:${line}: ${unexpanded}`,
    );

    results.push({ file: path.basename(filePath), line, variants });
  }
  return results;
}

test('Worker SQL schema-lint: every SQL string in businesskit-web/src/automation/ prepares cleanly against real Rust DDL', async () => {
  const client = createClient({ url: ':memory:' });

  // Load real table DDLs from agents.rs, artifacts.rs, pages.rs, content.rs, shop-ops.rs, and provision.rs
  const schemaSources = [
    path.join(repoRoot, 'src-tauri/src/db/schema/agents.rs'),
    path.join(repoRoot, 'src-tauri/src/db/schema/artifacts.rs'),
    path.join(repoRoot, 'src-tauri/src/db/schema/pages.rs'),
    path.join(repoRoot, 'src-tauri/src/db/schema/content.rs'),
    path.join(repoRoot, 'src-tauri/src/db/schema/shop-ops.rs'),
    path.join(repoRoot, 'src-tauri/src/db/provision.rs'),
  ];
  for (const p of schemaSources) {
    for (const ddl of extractAllCreateTablesFromRs(p)) {
      await client.execute(ddl);
    }
  }

  // Also load central `userdb` DDL used by dispatcher.ts multi-tenant resolveTargetDbs
  await client.execute(`
    CREATE TABLE IF NOT EXISTS userdb (
      profile_id TEXT NOT NULL,
      turso_database_url TEXT NOT NULL,
      turso_auth_token TEXT NOT NULL
    )
  `);

  const automationDir = path.join(repoRoot, 'businesskit-web/src/automation');
  const tsFiles = fs
    .readdirSync(automationDir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => path.join(automationDir, f));

  let totalPrepared = 0;
  for (const tsFile of tsFiles) {
    const extracted = extractSqlStringsFromTs(tsFile);
    for (const item of extracted) {
      for (const sql of item.variants) {
        try {
          const numberedMatches = Array.from(sql.matchAll(/\?(\d+)/g), (mm) => Number(mm[1]));
          const qCount = numberedMatches.length > 0
            ? Math.max(...numberedMatches)
            : (sql.match(/\?/g) || []).length;
          await client.execute({
            sql: `EXPLAIN QUERY PLAN ${sql}`,
            args: Array.from({ length: qCount }, () => null),
          });
          totalPrepared++;
        } catch (err: any) {
          assert.fail(
            `SQL schema-lint failed at ${item.file}:${item.line}\nError: ${err?.message || err}\nSQL: ${sql}`,
          );
        }
      }
    }
  }

  // Negative self-check: prove EXPLAIN QUERY PLAN rejects unknown columns (like brand_foundation.brand_name)
  await assert.rejects(
    () => client.execute({ sql: 'EXPLAIN QUERY PLAN SELECT brand_name FROM brand_foundation', args: [] }),
    /no such column/i,
  );

  assert.ok(totalPrepared >= 45, `Expected >= 45 Worker SQL queries linted, prepared ${totalPrepared}`);
});
