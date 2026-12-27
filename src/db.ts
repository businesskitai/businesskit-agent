// src/db.ts
// Fetch-based Turso /v2/pipeline client for BusinessKit MCP Server & Cloudflare Workers.
// Zero @libsql/client, dotenv, or node:crypto imports so tool modules bundle cleanly in Workers.

import { AsyncLocalStorage } from 'node:async_hooks';

export interface DbClientLike {
  execute(stmt: string | { sql: string; args?: any[] }): Promise<{
    rows: any[];
    rowsAffected: number;
    lastInsertRowid?: bigint;
  }>;
}

export interface TursoScopeConfig {
  url: string;
  token: string;
  profileId?: string;
  readOnly?: boolean;
}

interface ScopedDbState {
  url: string;
  pipelineUrl: string;
  authHeader: string;
  profileId: string;
  readOnly: boolean;
}

const dbScopeStore = new AsyncLocalStorage<ScopedDbState>();
const verifiedProfileCache = new Set<string>();

let testClientInstance: DbClientLike | null = null;
let currentProfileId: string =
  (typeof process !== 'undefined' ? process.env.PROFILE_ID || process.env.BK_PROFILE_ID : '') || '';
let profileResolved = false;

export function isUnexpandedProfilePlaceholder(value: string): boolean {
  const v = value.trim();
  return /\$\{[^}]*\}/.test(v) || /\{\{[^}]*\}\}/.test(v);
}

export function assertValidProfileId(raw: string | undefined | null, source = 'PROFILE_ID'): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error(`${source} must be a non-empty profile ID.`);
  }
  if (isUnexpandedProfilePlaceholder(trimmed)) {
    throw new Error(
      `${source} contains an unexpanded placeholder ('${trimmed}'). Set a real profile ID.`
    );
  }
  return trimmed;
}

function getEnvVar(key: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) {
    return process.env[key];
  }
  return undefined;
}

function cleanVal(v?: string): string {
  if (!v) return '';
  const trimmed = v.trim();
  if (
    trimmed.includes('your-db') ||
    trimmed.includes('your-database') ||
    trimmed.includes('your-token') ||
    trimmed.includes('your-turso-auth-token')
  ) {
    return '';
  }
  return trimmed;
}

export function normalizeTursoHttpUrl(rawUrl: string): string {
  let url = rawUrl.trim();
  if (url.startsWith('libsql://')) {
    url = 'https://' + url.slice('libsql://'.length);
  } else if (url.startsWith('turso://')) {
    url = 'https://' + url.slice('turso://'.length);
  } else if (url.startsWith('wss://')) {
    url = 'https://' + url.slice('wss://'.length);
  } else if (url.startsWith('ws://')) {
    url = 'http://' + url.slice('ws://'.length);
  } else if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }
  url = url.replace(/\/+$/, '');
  if (url.endsWith('/v2/pipeline')) {
    url = url.slice(0, -'/v2/pipeline'.length).replace(/\/+$/, '');
  }
  return url;
}

function encodePipelineArg(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) {
    return { type: 'null' };
  }
  if (typeof val === 'boolean') {
    return { type: 'integer', value: val ? '1' : '0' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    if (Number.isInteger(val)) {
      return { type: 'integer', value: String(val) };
    }
    return { type: 'float', value: val };
  }
  if (typeof val === 'bigint') {
    return { type: 'integer', value: val.toString() };
  }
  return { type: 'text', value: String(val) };
}

function decodePipelineCell(cell: { type?: string; value?: unknown } | undefined): unknown {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'text') return typeof cell.value === 'string' ? cell.value : String(cell.value ?? '');
  if (cell.type === 'integer') {
    const n = Number(cell.value);
    return Number.isSafeInteger(n) ? n : String(cell.value ?? '');
  }
  if (cell.type === 'float') return typeof cell.value === 'number' ? cell.value : Number(cell.value);
  return cell.value ?? null;
}

async function executePipeline(
  pipelineUrl: string,
  authHeader: string,
  sql: string,
  args: any[] = []
): Promise<{ rows: any[]; rowsAffected: number; lastInsertRowid?: bigint }> {
  const body = JSON.stringify({
    requests: [
      { type: 'execute', stmt: { sql, args: args.map(encodePipelineArg) } },
      { type: 'close' },
    ],
  });

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const resp = await fetch(pipelineUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body,
    });

    if ((resp.status === 429 || resp.status === 502 || resp.status === 503) && attempt < maxAttempts) {
      const base = attempt === 1 ? 200 : 800;
      const jitter = Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, base + jitter));
      continue;
    }

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Turso HTTP ${resp.status}: ${text.slice(0, 240)}`);
    }

    const parsed = (await resp.json()) as {
      results?: Array<{
        type?: string;
        error?: { message?: string };
        response?: {
          result?: {
            cols?: Array<{ name?: string }>;
            rows?: Array<Array<{ type?: string; value?: unknown }>>;
            affected_row_count?: number;
            last_insert_rowid?: string | null;
          };
        };
      }>;
    };

    const first = parsed.results?.[0];
    if (!first) {
      throw new Error('Turso pipeline returned empty results');
    }
    if (first.type === 'error') {
      throw new Error(`Turso query error: ${first.error?.message ?? 'unknown'}`);
    }

    const res = first.response?.result ?? {};
    const cols = (res.cols ?? []).map((c) => c.name ?? '');
    const rows = (res.rows ?? []).map((rawRow) => {
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < cols.length; i++) {
        obj[cols[i] || `col_${i}`] = decodePipelineCell(rawRow[i]);
      }
      return obj;
    });

    const lastInsertRowid =
      res.last_insert_rowid !== undefined && res.last_insert_rowid !== null
        ? BigInt(res.last_insert_rowid)
        : undefined;

    return {
      rows,
      rowsAffected: Number(res.affected_row_count ?? 0),
      lastInsertRowid,
    };
  }

  throw new Error('Turso pipeline failed after max retries');
}

export async function runWithTursoDb<T>(
  config: TursoScopeConfig,
  fn: () => Promise<T>
): Promise<T> {
  const cleanBase = normalizeTursoHttpUrl(config.url);
  const profileId =
    config.profileId !== undefined
      ? assertValidProfileId(config.profileId, 'profileId')
      : '';
  const state: ScopedDbState = {
    url: cleanBase,
    pipelineUrl: `${cleanBase}/v2/pipeline`,
    authHeader: `Bearer ${config.token.trim()}`,
    profileId,
    readOnly: Boolean(config.readOnly),
  };
  return dbScopeStore.run(state, fn);
}

export function getTursoConfig(): { url: string; token: string; readOnly: boolean } | null {
  const scoped = dbScopeStore.getStore();
  if (scoped) {
    return {
      url: scoped.url,
      token: scoped.authHeader.replace(/^Bearer\s+/i, ''),
      readOnly: scoped.readOnly,
    };
  }

  const url =
    cleanVal(getEnvVar('TURSO_DATABASE_URL')) ||
    cleanVal(getEnvVar('TURSO_URL')) ||
    cleanVal(getEnvVar('BK_TURSO_URL')) ||
    cleanVal(getEnvVar('DATABASE_URL'));

  const writeToken =
    cleanVal(getEnvVar('TURSO_AUTH_TOKEN')) ||
    cleanVal(getEnvVar('TURSO_TOKEN')) ||
    cleanVal(getEnvVar('BK_TURSO_TOKEN')) ||
    cleanVal(getEnvVar('AUTH_TOKEN'));

  const roToken =
    cleanVal(getEnvVar('TURSO_READ_ONLY_TOKEN')) ||
    cleanVal(getEnvVar('TURSO_RO_TOKEN'));

  const isReadOnly = Boolean(
    (!writeToken && roToken) ||
      getEnvVar('READ_ONLY') === 'true' ||
      getEnvVar('TURSO_READONLY') === 'true'
  );

  const token = writeToken || roToken;
  if (!url || !token) {
    return null;
  }

  return { url: normalizeTursoHttpUrl(url), token, readOnly: isReadOnly };
}

export function isDbConfigured(): boolean {
  return (
    dbScopeStore.getStore() !== undefined ||
    testClientInstance !== null ||
    getTursoConfig() !== null
  );
}

export function __setDbClientForTest(client: DbClientLike | null, profileId?: string): void {
  testClientInstance = client;
  if (profileId !== undefined) {
    currentProfileId = profileId;
    profileResolved = true;
  } else if (client === null) {
    currentProfileId = getEnvVar('PROFILE_ID') || getEnvVar('BK_PROFILE_ID') || '';
    profileResolved = false;
  }
}

export function isDbReadOnly(): boolean {
  const scoped = dbScopeStore.getStore();
  if (scoped) return scoped.readOnly;
  const cfg = getTursoConfig();
  return cfg ? cfg.readOnly : false;
}

export function getDbClient(): DbClientLike {
  if (testClientInstance) {
    return testClientInstance;
  }

  const scoped = dbScopeStore.getStore();
  if (scoped) {
    return {
      execute: (stmt) => {
        const sql = typeof stmt === 'string' ? stmt : stmt.sql;
        const args = typeof stmt === 'string' ? [] : stmt.args || [];
        return executePipeline(scoped.pipelineUrl, scoped.authHeader, sql, args);
      },
    };
  }

  const config = getTursoConfig();
  if (!config) {
    throw new Error(
      'Turso database credentials not configured. Please define TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your .env file or environment variables.'
    );
  }

  const pipelineUrl = `${normalizeTursoHttpUrl(config.url)}/v2/pipeline`;
  const authHeader = `Bearer ${config.token.trim()}`;
  return {
    execute: (stmt) => {
      const sql = typeof stmt === 'string' ? stmt : stmt.sql;
      const args = typeof stmt === 'string' ? [] : stmt.args || [];
      return executePipeline(pipelineUrl, authHeader, sql, args);
    },
  };
}

export async function getActiveProfileId(): Promise<string> {
  const scoped = dbScopeStore.getStore();
  if (scoped?.profileId) {
    return assertValidProfileId(scoped.profileId, 'profileId');
  }

  if (currentProfileId) {
    return assertValidProfileId(currentProfileId, 'PROFILE_ID');
  }

  // Fail closed if PROFILE_ID / BK_PROFILE_ID was explicitly set to empty or an unexpanded placeholder
  if (typeof process !== 'undefined' && process.env) {
    if (Object.prototype.hasOwnProperty.call(process.env, 'PROFILE_ID') && process.env.PROFILE_ID !== undefined) {
      return assertValidProfileId(process.env.PROFILE_ID, 'PROFILE_ID');
    }
    if (Object.prototype.hasOwnProperty.call(process.env, 'BK_PROFILE_ID') && process.env.BK_PROFILE_ID !== undefined) {
      return assertValidProfileId(process.env.BK_PROFILE_ID, 'BK_PROFILE_ID');
    }
  }

  if (!isDbConfigured()) {
    throw new Error(
      'No profile configured. Set PROFILE_ID in .env (one businesskit-agent clone per client).'
    );
  }

  if (profileResolved) {
    throw new Error(
      'No profile configured. Set PROFILE_ID in .env (one businesskit-agent clone per client).'
    );
  }

  profileResolved = true;

  const rows = await query<{ id: string }>('SELECT id FROM profiles LIMIT 2');
  const validIds = rows.map((r) => String(r.id || '').trim()).filter(Boolean);
  if (validIds.length === 1) {
    currentProfileId = validIds[0];
    return currentProfileId;
  }
  if (validIds.length > 1) {
    throw new Error(
      'Multiple profiles found in database. Set PROFILE_ID in .env to lock this clone to one client.'
    );
  }

  try {
    const shopRows = await query<{ profile_id: string }>(
      "SELECT DISTINCT profile_id FROM shop_items WHERE profile_id IS NOT NULL AND profile_id != '' LIMIT 2"
    );
    const shopIds = shopRows.map((r) => String(r.profile_id || '').trim()).filter(Boolean);
    if (shopIds.length === 1) {
      currentProfileId = shopIds[0];
      return currentProfileId;
    }
    if (shopIds.length > 1) {
      throw new Error(
        'Multiple profiles found in shop_items. Set PROFILE_ID in .env to lock this clone to one client.'
      );
    }
  } catch (err: any) {
    if (String(err?.message || '').includes('Multiple profiles found')) {
      throw err;
    }
    // shop_items may not exist on a fresh DB — fall through to explicit error
  }

  throw new Error(
    'No profile found in database and PROFILE_ID is not set. Set PROFILE_ID in .env (one clone per client).'
  );
}

export function setActiveProfileId(id: string): void {
  const clean = assertValidProfileId(id, 'profile_id');
  const scoped = dbScopeStore.getStore();
  if (scoped) {
    scoped.profileId = clean;
    return;
  }
  currentProfileId = clean;
  profileResolved = true;
}

/**
 * Verifies that `profileId` exists in the `profiles` table before allowing any write.
 * Skips only if the database has no `profiles` table at all (minimal test fixtures).
 */
export async function assertProfileExistsInDb(profileId: string): Promise<void> {
  const clean = assertValidProfileId(profileId, 'profile_id');
  const scoped = dbScopeStore.getStore();
  const cfg = !testClientInstance ? getTursoConfig() : null;
  const cacheKey = scoped
    ? `${scoped.pipelineUrl}\0${clean}`
    : cfg
      ? `${normalizeTursoHttpUrl(cfg.url)}/v2/pipeline\0${clean}`
      : null;

  if (cacheKey && verifiedProfileCache.has(cacheKey)) {
    return;
  }

  const tables = await query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'profiles' LIMIT 1"
  );
  if (tables.length === 0) {
    return;
  }

  const rows = await query<{ id: string }>(
    'SELECT id FROM profiles WHERE id = ?1 LIMIT 1',
    [clean]
  );
  if (rows.length === 0) {
    throw new Error(
      `Profile '${clean}' does not exist in the database. Refusing to write under an unknown profile ID.`
    );
  }

  if (cacheKey) {
    verifiedProfileCache.add(cacheKey);
  }
}

export async function query<T = any>(sql: string, args: any[] = []): Promise<T[]> {
  if (testClientInstance) {
    const res = await testClientInstance.execute({ sql, args });
    return (res.rows as unknown) as T[];
  }
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return (res.rows as unknown) as T[];
}

export async function execute(
  sql: string,
  args: any[] = []
): Promise<{ rowsAffected: number; lastInsertRowid?: bigint }> {
  if (isDbReadOnly()) {
    throw new Error(
      'Database is connected in read-only mode (read-only token). Write operations (INSERT, UPDATE, DELETE) are not permitted.'
    );
  }
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return {
    rowsAffected: res.rowsAffected,
    lastInsertRowid: res.lastInsertRowid,
  };
}

export function generateId(prefix: string): string {
  const cleanPrefix = prefix.endsWith('_') ? prefix : `${prefix}_`;
  const raw = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${cleanPrefix}${raw}`;
}

export function generateSku(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let sku = '';
  for (let i = 0; i < 10; i++) {
    sku += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return sku;
}
