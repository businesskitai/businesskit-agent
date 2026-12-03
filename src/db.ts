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

let testClientInstance: DbClientLike | null = null;
let currentProfileId: string =
  (typeof process !== 'undefined' ? process.env.PROFILE_ID || process.env.BK_PROFILE_ID : '') || '';
let profileResolved = false;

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
  const state: ScopedDbState = {
    url: cleanBase,
    pipelineUrl: `${cleanBase}/v2/pipeline`,
    authHeader: `Bearer ${config.token.trim()}`,
    profileId: (config.profileId || 'default').trim(),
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
    return scoped.profileId;
  }

  if (currentProfileId) {
    return currentProfileId;
  }

  if (profileResolved || !isDbConfigured()) {
    currentProfileId = 'default';
    return currentProfileId;
  }

  try {
    profileResolved = true;
    const rows = await query<{ id: string }>('SELECT id FROM profiles LIMIT 1');
    if (rows.length > 0 && rows[0].id) {
      currentProfileId = String(rows[0].id);
      return currentProfileId;
    }

    const shopRows = await query<{ profile_id: string }>('SELECT profile_id FROM shop_items LIMIT 1');
    if (shopRows.length > 0 && shopRows[0].profile_id) {
      currentProfileId = String(shopRows[0].profile_id);
      return currentProfileId;
    }
  } catch (err: any) {
    console.error('[DB] Profile lookup error (defaulting to "default"):', err?.message || err);
  }

  currentProfileId = 'default';
  return currentProfileId;
}

export function setActiveProfileId(id: string): void {
  const scoped = dbScopeStore.getStore();
  if (scoped) {
    scoped.profileId = id.trim();
    return;
  }
  currentProfileId = id.trim();
  profileResolved = true;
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
