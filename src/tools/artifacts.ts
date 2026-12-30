// src/tools/artifacts.ts
// Artifacts Studio MCP Tools: slides, report, video (1:1 parity with Rust tools/artifacts.rs)

import { execute, generateId, query } from '../db.js';
import {
  buildArtifactSnapshotFromDb,
  isMissingColumnError,
  recordApprovalHistorySafe,
} from './approval-audit.js';
import type { ToolDefinition, ToolContext } from './types.js';

const MAX_ARTIFACT_HTML_BYTES = 2 * 1024 * 1024;

function containsBase64Media(text: string): boolean {
  const lower = text.toLowerCase();
  for (const prefix of ['data:image/', 'data:video/', 'data:audio/']) {
    let from = 0;
    while (true) {
      const idx = lower.indexOf(prefix, from);
      if (idx === -1) break;
      const slice = lower.slice(idx, idx + 96);
      if (slice.includes(';base64,')) return true;
      from = idx + prefix.length;
    }
  }
  return false;
}

function containsExternalScriptSrc(html: string): boolean {
  const lower = html.toLowerCase();
  let from = 0;
  while (true) {
    const idx = lower.indexOf('<script', from);
    if (idx === -1) break;
    const gt = lower.indexOf('>', idx);
    if (gt !== -1) {
      const tag = lower.slice(idx, gt);
      if (tag.includes('src=') || tag.includes('src =')) return true;
    }
    from = idx + 7;
  }
  return false;
}

function containsGsap(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('gsap') || lower.includes('addgsaptween') || lower.includes('scrolltrigger');
}

function normalizeArtifactType(raw: string): 'slides' | 'report' | 'video' | 'carousel' {
  const lower = raw.trim().toLowerCase();
  if (lower === 'slides' || lower === 'slide') return 'slides';
  if (lower === 'report' || lower === 'reports') return 'report';
  if (lower === 'video' || lower === 'videos') return 'video';
  if (lower === 'carousel' || lower === 'carousels') return 'carousel';
  throw new Error(`Invalid artifact type '${raw}'. Must be one of: slides, report, video, carousel.`);
}

function validateArtifactContent(
  artType: string,
  html: string,
  css?: string | null,
  js?: string | null
): void {
  if (!['slides', 'report', 'video', 'carousel'].includes(artType)) {
    throw new Error(`Invalid artifact type '${artType}'. Must be one of: slides, report, video, carousel.`);
  }
  const byteLen = new TextEncoder().encode(html).byteLength;
  if (byteLen > MAX_ARTIFACT_HTML_BYTES) {
    throw new Error(`Artifact HTML exceeds 2 MB limit (${byteLen} bytes > ${MAX_ARTIFACT_HTML_BYTES} bytes).`);
  }
  if (
    containsBase64Media(html) ||
    (css ? containsBase64Media(css) : false) ||
    (js ? containsBase64Media(js) : false)
  ) {
    throw new Error(
      'Base64-encoded media (data:image|video|audio;base64,...) is not allowed in artifacts. Use R2/HTTPS URLs only.'
    );
  }
  if (containsExternalScriptSrc(html)) {
    throw new Error('External <script src="..."> tags are not permitted in artifacts.');
  }
  if (containsGsap(html) || (js ? containsGsap(js) : false)) {
    throw new Error('GSAP is not permitted in artifacts. Use CSS animations or the Web Animations API.');
  }
}

function slugifyArtifact(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  if (!cleaned) {
    return `artifact-${generateId('a').slice(-8)}`;
  }
  return cleaned;
}

function applyExactEdits(source: string, edits: Array<{ old_str: string; new_str: string }>): string {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new Error('edits array must contain at least one { old_str, new_str } item');
  }
  let buf = source;
  edits.forEach((edit, idx) => {
    const oldStr = typeof edit?.old_str === 'string' ? edit.old_str : '';
    const newStr = typeof edit?.new_str === 'string' ? edit.new_str : '';
    if (!oldStr) {
      throw new Error(`Edit #${idx}: old_str cannot be empty`);
    }
    const first = buf.indexOf(oldStr);
    if (first === -1) {
      throw new Error(`Edit #${idx}: old_str not found in artifact HTML (all edits aborted; no changes saved)`);
    }
    const second = buf.indexOf(oldStr, first + oldStr.length);
    if (second !== -1) {
      throw new Error(`Edit #${idx}: old_str matched multiple times (must match exactly once; all edits aborted)`);
    }
    buf = buf.slice(0, first) + newStr + buf.slice(first + oldStr.length);
  });
  return buf;
}

async function ensureArtifactsSchema(): Promise<void> {
  await execute(`CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'owner',
    updated_by TEXT,
    name TEXT NOT NULL,
    description TEXT,
    type TEXT NOT NULL DEFAULT 'report' CHECK (type IN ('slides','report','video','carousel')),
    domain TEXT,
    cms_id TEXT,
    cms_slug TEXT,
    thumbnail_url TEXT,
    html TEXT NOT NULL,
    css TEXT,
    js TEXT,
    schema TEXT NOT NULL DEFAULT '[]',
    metadata TEXT NOT NULL DEFAULT '{}',
    source TEXT NOT NULL DEFAULT 'manual',
    source_id TEXT,
    source_type TEXT,
    collection TEXT NOT NULL DEFAULT 'Artifacts',
    agent_id TEXT,
    session_id TEXT,
    rev INTEGER NOT NULL DEFAULT 1,
    prev_html TEXT,
    slug TEXT,
    is_published INTEGER NOT NULL DEFAULT 0,
    is_posted INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    published_html TEXT,
    published_at INTEGER,
    export_url TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  )`);
  await execute(
    'CREATE INDEX IF NOT EXISTS idx_artifacts_profile ON artifacts (profile_id, is_archived, type, updated_at DESC)'
  );
  await execute(
    'CREATE INDEX IF NOT EXISTS idx_artifacts_domain ON artifacts (profile_id, domain, cms_id, updated_at DESC)'
  );
  await execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_artifacts_slug ON artifacts (profile_id, slug) WHERE slug IS NOT NULL'
  );
  const cols = await query<{ name: string }>('SELECT name FROM pragma_table_info(\'artifacts\')', []);
  const existing = new Set(cols.map((c) => String(c.name || '').toLowerCase()));
  if (existing.size > 0) {
    const migrations: Array<[string, string]> = [
      ['user_id', "ALTER TABLE artifacts ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'"],
      ['updated_by', 'ALTER TABLE artifacts ADD COLUMN updated_by TEXT'],
      ['description', 'ALTER TABLE artifacts ADD COLUMN description TEXT'],
      ['domain', 'ALTER TABLE artifacts ADD COLUMN domain TEXT'],
      ['cms_id', 'ALTER TABLE artifacts ADD COLUMN cms_id TEXT'],
      ['cms_slug', 'ALTER TABLE artifacts ADD COLUMN cms_slug TEXT'],
      ['thumbnail_url', 'ALTER TABLE artifacts ADD COLUMN thumbnail_url TEXT'],
      ['metadata', "ALTER TABLE artifacts ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'"],
      ['source', "ALTER TABLE artifacts ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'"],
      ['source_id', 'ALTER TABLE artifacts ADD COLUMN source_id TEXT'],
      ['source_type', 'ALTER TABLE artifacts ADD COLUMN source_type TEXT'],
      ['collection', "ALTER TABLE artifacts ADD COLUMN collection TEXT NOT NULL DEFAULT 'Artifacts'"],
      ['agent_id', 'ALTER TABLE artifacts ADD COLUMN agent_id TEXT'],
      ['session_id', 'ALTER TABLE artifacts ADD COLUMN session_id TEXT'],
      ['rev', 'ALTER TABLE artifacts ADD COLUMN rev INTEGER NOT NULL DEFAULT 1'],
      ['prev_html', 'ALTER TABLE artifacts ADD COLUMN prev_html TEXT'],
      ['slug', 'ALTER TABLE artifacts ADD COLUMN slug TEXT'],
      ['is_published', 'ALTER TABLE artifacts ADD COLUMN is_published INTEGER NOT NULL DEFAULT 0'],
      ['is_posted', 'ALTER TABLE artifacts ADD COLUMN is_posted INTEGER NOT NULL DEFAULT 0'],
      ['is_archived', 'ALTER TABLE artifacts ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0'],
      ['published_html', 'ALTER TABLE artifacts ADD COLUMN published_html TEXT'],
      ['published_at', 'ALTER TABLE artifacts ADD COLUMN published_at INTEGER'],
      ['export_url', 'ALTER TABLE artifacts ADD COLUMN export_url TEXT'],
    ];
    for (const [col, sql] of migrations) {
      if (!existing.has(col)) {
        try {
          await execute(sql, []);
        } catch {
          // ignore if column exists concurrently
        }
      }
    }
  }
}

export const artifactTools: ToolDefinition[] = [
  {
    name: 'artifact_list',
    domain: 'artifacts',
    description:
      'List created artifacts (slides, report, video, carousel), optionally filtered by type, domain, cms_id, or publish status.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['slides', 'report', 'video', 'carousel', 'all'], description: 'Optional type filter' },
        domain: { type: 'string', description: "Optional business domain filter (e.g. 'social', 'shop', 'crm', 'inbox', 'content')" },
        cms_id: { type: 'string', description: 'Optional linked CMS item / post / page / campaign ID' },
        is_published: { type: 'integer', enum: [0, 1], description: 'Optional publish status filter (1 = published, 0 = draft)' },
        include_archived: { type: 'boolean', description: 'Set true to include soft-archived artifacts (default false)' },
        limit: { type: 'integer', description: 'Maximum number of rows (default 50)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const rawTf = typeof args.type === 'string' ? args.type.trim() : '';
      const tf = rawTf && rawTf.toLowerCase() !== 'all' ? normalizeArtifactType(rawTf) : '';
      const domain = typeof args.domain === 'string' ? args.domain.trim().toLowerCase() : '';
      const cmsId = typeof args.cms_id === 'string' ? args.cms_id.trim() : '';
      const hasIsPub = args.is_published !== undefined && args.is_published !== null;
      const isPub = Number(args.is_published) ? 1 : 0;
      const includeArchived = Boolean(args.include_archived);
      const limit = Math.max(1, Math.min(200, Number(args.limit || 50)));

      let sql = `SELECT id, COALESCE(user_id, 'owner') AS user_id, updated_by, name, description, type, domain, cms_id, cms_slug,
                        COALESCE(metadata, '{}') AS metadata, source, source_id, source_type, collection, agent_id, session_id,
                        rev, slug, COALESCE(is_published, 0) AS is_published, COALESCE(is_posted, 0) AS is_posted, COALESCE(is_archived, 0) AS is_archived,
                        export_url, updated_at, created_at
                 FROM artifacts WHERE profile_id = ?`;
      const params: any[] = [ctx.profileId];
      if (!includeArchived) {
        sql += ' AND COALESCE(is_archived, 0) = 0';
      }
      if (tf) {
        sql += ' AND type = ?';
        params.push(tf);
      }
      if (domain) {
        sql += ' AND domain = ?';
        params.push(domain);
      }
      if (cmsId) {
        sql += ' AND cms_id = ?';
        params.push(cmsId);
      }
      if (hasIsPub) {
        sql += ' AND COALESCE(is_published, 0) = ?';
        params.push(isPub);
      }
      sql += ' ORDER BY updated_at DESC LIMIT ?';
      params.push(limit);

      const rows = await query(sql, params);
      return { count: rows.length, artifacts: rows };
    },
  },
  {
    name: 'artifact_get',
    domain: 'artifacts',
    description: 'Fetch an artifact by id or slug, including its current revision (`rev`), metadata, and HTML source.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Artifact ID or slug' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const ref = String(args.id || args.slug || '').trim();
      if (!ref) throw new Error('id or slug is required');
      const rows = await query(
        `SELECT id, profile_id, COALESCE(user_id, 'owner') AS user_id, updated_by, name, description, type, domain, cms_id, cms_slug,
                thumbnail_url, html, css, js, schema, COALESCE(metadata, '{}') AS metadata, source, source_id, source_type,
                collection, agent_id, session_id, rev, prev_html, slug,
                COALESCE(is_published, 0) AS is_published, COALESCE(is_posted, 0) AS is_posted, COALESCE(is_archived, 0) AS is_archived,
                published_html, published_at, export_url, created_at, updated_at
         FROM artifacts WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1`,
        [ctx.profileId, ref, ref]
      );
      if (rows.length === 0) throw new Error(`Artifact '${ref}' not found`);
      return rows[0];
    },
  },
  {
    name: 'artifact_create',
    domain: 'artifacts',
    description:
      "Create a new self-contained HTML artifact (report, slides deck, carousel, or HyperFrames video). Sets source='agent'.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Human-readable title of the artifact' },
        description: { type: 'string', description: 'Short summary or subtitle shown in list/share cards' },
        type: { type: 'string', enum: ['slides', 'report', 'video', 'carousel'], description: 'Artifact type' },
        html: {
          type: 'string',
          description: 'Self-contained HTML5 document (<= 2 MB, no base64 media, no GSAP, no external script src)',
        },
        css: { type: 'string', description: 'Optional additional CSS merged on compose' },
        js: { type: 'string', description: 'Optional additional JS merged on compose' },
        domain: { type: 'string', description: "Optional app domain tag (e.g. 'social', 'shop', 'crm', 'inbox', 'content')" },
        cms_id: { type: 'string', description: 'Optional linked CMS entity ID' },
        cms_slug: { type: 'string', description: 'Optional linked CMS entity slug' },
        metadata: { type: 'object', description: 'Optional JSON metadata (aspectRatio, platform, theme, caption, signature)' },
        source_id: { type: 'string', description: 'Optional originating record ID' },
        source_type: { type: 'string', description: "Optional originating record type (e.g. 'content', 'social_post', 'campaign')" },
        agent_id: { type: 'string', description: 'Optional creating agent/bot ID' },
        user_id: { type: 'string', description: "Optional owner user/staff ID (defaults to 'owner')" },
        updated_by: { type: 'string', description: 'Optional last-editor user/staff/agent ID' },
        slug: { type: 'string', description: 'Optional URL slug for sharing' },
        collection: { type: 'string', description: "Optional collection label (default: 'Artifacts')" },
        session_id: { type: 'string', description: 'Optional chat session ID that created it' },
      },
      required: ['name', 'type', 'html'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required');
      const rawType = String(args.type || '').trim();
      if (!rawType) throw new Error('type is required (slides, report, video, carousel)');
      const artType = normalizeArtifactType(rawType);
      if (typeof args.html !== 'string') throw new Error('html is required');
      const html = args.html;
      const css = typeof args.css === 'string' ? args.css : null;
      const js = typeof args.js === 'string' ? args.js : null;
      const description = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : null;
      const domain = typeof args.domain === 'string' && args.domain.trim() ? args.domain.trim().toLowerCase() : null;
      const cmsId = typeof args.cms_id === 'string' && args.cms_id.trim() ? args.cms_id.trim() : null;
      const cmsSlug = typeof args.cms_slug === 'string' && args.cms_slug.trim() ? args.cms_slug.trim() : null;
      const metadata =
        typeof args.metadata === 'string'
          ? args.metadata.trim() || '{}'
          : args.metadata && typeof args.metadata === 'object'
          ? JSON.stringify(args.metadata)
          : '{}';
      const sourceId = typeof args.source_id === 'string' && args.source_id.trim() ? args.source_id.trim() : null;
      const sourceType = typeof args.source_type === 'string' && args.source_type.trim() ? args.source_type.trim() : null;
      const agentId = typeof args.agent_id === 'string' && args.agent_id.trim() ? args.agent_id.trim() : null;
      const userId = typeof args.user_id === 'string' && args.user_id.trim() ? args.user_id.trim() : 'owner';
      const updatedBy =
        typeof args.updated_by === 'string' && args.updated_by.trim()
          ? args.updated_by.trim()
          : agentId || 'agent';
      const collection = typeof args.collection === 'string' && args.collection.trim() ? args.collection.trim() : 'Artifacts';
      const sessionId = typeof args.session_id === 'string' ? args.session_id : null;
      const slug = typeof args.slug === 'string' && args.slug.trim() ? slugifyArtifact(args.slug) : null;

      validateArtifactContent(artType, html, css, js);

      const id = generateId('art');
      await execute(
        `INSERT INTO artifacts
         (id, profile_id, user_id, updated_by, name, description, type, domain, cms_id, cms_slug,
          html, css, js, schema, metadata, source, source_id, source_type, collection, agent_id, session_id,
          rev, slug, is_published, is_archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'agent', ?, ?, ?, ?, ?, 1, ?, 0, 0, strftime('%s','now'), strftime('%s','now'))`,
        [
          id,
          ctx.profileId,
          userId,
          updatedBy,
          name,
          description,
          artType,
          domain,
          cmsId,
          cmsSlug,
          html,
          css,
          js,
          metadata,
          sourceId,
          sourceType,
          collection,
          agentId,
          sessionId,
          slug,
        ]
      );

      return {
        ok: true,
        id,
        user_id: userId,
        updated_by: updatedBy,
        name,
        description,
        type: artType,
        domain,
        cms_id: cmsId,
        cms_slug: cmsSlug,
        source: 'agent',
        rev: 1,
        slug,
        is_published: 0,
        is_posted: 0,
        edit_route: `/dashboard/artifacts/edit/?id=${id}`,
      };
    },
  },
  {
    name: 'artifact_edit',
    domain: 'artifacts',
    description:
      'Apply all-or-nothing exact search/replace edits to an artifact HTML document with optimistic concurrency `base_rev`. Copies prior HTML to `prev_html` for one-step undo.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Artifact ID' },
        base_rev: { type: 'integer', description: 'Expected current revision (`rev`) from artifact_get' },
        name: { type: 'string', description: 'Optional updated title' },
        description: { type: 'string', description: 'Optional updated summary' },
        domain: { type: 'string', description: 'Optional updated domain tag' },
        cms_id: { type: 'string', description: 'Optional updated linked CMS ID' },
        cms_slug: { type: 'string', description: 'Optional updated linked CMS slug' },
        metadata: { type: 'object', description: 'Optional updated JSON metadata' },
        updated_by: { type: 'string', description: 'Optional editor user/staff/agent ID' },
        edits: {
          type: 'array',
          description: 'Ordered list of exact search/replace pairs; each old_str must match exactly once.',
          items: {
            type: 'object',
            properties: {
              old_str: { type: 'string' },
              new_str: { type: 'string' },
            },
            required: ['old_str', 'new_str'],
          },
        },
      },
      required: ['id', 'base_rev', 'edits'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const baseRev = Number(args.base_rev);
      if (!Number.isInteger(baseRev)) throw new Error('base_rev is required');
      if (!Array.isArray(args.edits)) throw new Error('edits array of { old_str, new_str } is required');

      const rows = await query<any>(
        `SELECT id, profile_id, name, description, type, domain, cms_id, cms_slug, COALESCE(metadata, '{}') AS metadata,
                html, css, js, rev, updated_at
         FROM artifacts WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1`,
        [ctx.profileId, id, id]
      );
      if (rows.length === 0) throw new Error(`Artifact '${id}' not found`);
      const current = rows[0];
      if (Number(current.rev) !== baseRev) {
        return {
          ok: false,
          conflict: true,
          error: `Revision conflict: expected base_rev=${baseRev}, current rev=${current.rev}`,
          current,
        };
      }

      const nextHtml = applyExactEdits(String(current.html || ''), args.edits);
      validateArtifactContent(String(current.type), nextHtml, current.css, current.js);
      const nextName =
        typeof args.name === 'string' && args.name.trim() ? args.name.trim() : String(current.name);
      const nextDesc =
        typeof args.description === 'string'
          ? args.description.trim() || null
          : args.description === null
          ? null
          : current.description;
      const nextDomain =
        typeof args.domain === 'string'
          ? args.domain.trim().toLowerCase() || null
          : args.domain === null
          ? null
          : current.domain;
      const nextCmsId =
        typeof args.cms_id === 'string'
          ? args.cms_id.trim() || null
          : args.cms_id === null
          ? null
          : current.cms_id;
      const nextCmsSlug =
        typeof args.cms_slug === 'string'
          ? args.cms_slug.trim() || null
          : args.cms_slug === null
          ? null
          : current.cms_slug;
      const nextMeta =
        args.metadata !== undefined
          ? typeof args.metadata === 'string'
            ? args.metadata.trim() || '{}'
            : JSON.stringify(args.metadata || {})
          : current.metadata;
      const nextUpdatedBy =
        typeof args.updated_by === 'string' && args.updated_by.trim()
          ? args.updated_by.trim()
          : typeof args.agent_id === 'string' && args.agent_id.trim()
          ? args.agent_id.trim()
          : 'agent';

      const artEditParams = [
        nextHtml,
        nextName,
        nextDesc,
        nextDomain,
        nextCmsId,
        nextCmsSlug,
        nextMeta,
        nextUpdatedBy,
        current.id,
        ctx.profileId,
        baseRev,
      ];
      let res;
      try {
        res = await execute(
          `UPDATE artifacts
           SET prev_html = html, html = ?, name = ?, description = ?, domain = ?, cms_id = ?, cms_slug = ?, metadata = ?,
               updated_by = ?, export_url = NULL, rev = rev + 1, content_version = COALESCE(content_version, 1) + 1,
               updated_at = strftime('%s','now')
           WHERE id = ? AND profile_id = ? AND rev = ?`,
          artEditParams
        );
      } catch (err) {
        if (!isMissingColumnError(err, 'content_version')) throw err;
        res = await execute(
          `UPDATE artifacts
           SET prev_html = html, html = ?, name = ?, description = ?, domain = ?, cms_id = ?, cms_slug = ?, metadata = ?,
               updated_by = ?, export_url = NULL, rev = rev + 1, updated_at = strftime('%s','now')
           WHERE id = ? AND profile_id = ? AND rev = ?`,
          artEditParams
        );
      }

      if (res.rowsAffected === 0) {
        const latestRows = await query<any>(
          `SELECT id, profile_id, COALESCE(user_id, 'owner') AS user_id, updated_by, name, description, type, domain, cms_id, cms_slug,
                  thumbnail_url, html, css, js, schema, COALESCE(metadata, '{}') AS metadata, source, source_id, source_type,
                  collection, agent_id, session_id, rev, prev_html, slug,
                  COALESCE(is_published, 0) AS is_published, COALESCE(is_archived, 0) AS is_archived,
                  published_html, published_at, export_url, created_at, updated_at
           FROM artifacts WHERE profile_id = ? AND id = ? LIMIT 1`,
          [ctx.profileId, current.id]
        );
        const latest = latestRows[0];
        return {
          ok: false,
          conflict: true,
          error: `Revision conflict: artifact updated concurrently to rev=${latest?.rev}`,
          current: latest,
        };
      }

      const updatedRows = await query<any>(
        'SELECT id, name, type, rev, updated_at FROM artifacts WHERE id = ? AND profile_id = ? LIMIT 1',
        [current.id, ctx.profileId]
      );
      const updated = updatedRows[0] || {};
      return {
        ok: true,
        conflict: false,
        id: current.id,
        name: updated.name || nextName,
        type: updated.type || current.type,
        rev: Number(updated.rev || baseRev + 1),
        edits_applied: args.edits.length,
        updated_at: updated.updated_at,
      };
    },
  },
  {
    name: 'artifact_publish',
    domain: 'artifacts',
    description:
      'Queue an approval-gated request to publish an artifact at /a/{slug} (creates an awaiting_approval item in agent_tasks).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Artifact ID' },
        slug: { type: 'string', description: 'Optional public URL slug' },
        reason: { type: 'string', description: 'Summary of what is being shared publicly' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const rows = await query<any>(
        'SELECT id, name, type, slug, export_url FROM artifacts WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1',
        [ctx.profileId, id, id]
      );
      if (rows.length === 0) throw new Error(`Artifact '${id}' not found`);
      const current = rows[0];
      if (current.type === 'video' && !String(current.export_url || '').trim()) {
        throw new Error('Video artifact must be rendered (artifact_render) to an export_url before publishing.');
      }

      const idemKey = `artifact_publish:${current.id}`;
      const existing = await query<{ id: string }>(
        "SELECT id FROM agent_tasks WHERE profile_id = ? AND idempotency_key = ? AND status = 'awaiting_approval' LIMIT 1",
        [ctx.profileId, idemKey]
      );
      if (existing.length > 0) {
        return {
          approval_id: existing[0].id,
          status: 'awaiting_approval',
          action: 'artifact_publish',
          artifact_id: current.id,
          title: `Publish artifact '${current.name}'`,
          deduped: true,
        };
      }

      const targetSlug =
        typeof args.slug === 'string' && args.slug.trim()
          ? slugifyArtifact(args.slug)
          : current.slug || slugifyArtifact(String(current.name));
      const reason =
        typeof args.reason === 'string' && args.reason.trim()
          ? args.reason.trim()
          : 'Agent requested public share link for artifact';
      const taskId = generateId('apr');
      const title = `Publish ${current.type} '${current.name}'`;
      const snap = await buildArtifactSnapshotFromDb(ctx.profileId, current.id, targetSlug);
      const canHash = snap !== null && !snap.hasExportUrl;
      const reqHistoryId = canHash
        ? await recordApprovalHistorySafe({
            profileId: ctx.profileId,
            approvalType: 'artifact_publish',
            sourceTaskId: taskId,
            entityTable: 'artifacts',
            entityId: current.id,
            actorName: ctx.agentName || 'MCP Agent',
            contentVersion: snap.contentVersion,
            contentSha256: snap.sha256,
            snapshotJson: snap.snapshotJson,
            reason,
            sourceChannel: 'mcp_agent',
          })
        : null;
      const payload = JSON.stringify({
        tool: 'artifact_publish',
        args: { id: current.id, slug: targetSlug },
        reason,
        sources: [`artifacts:${current.id}`],
        ...(canHash
          ? {
              content_version: snap.contentVersion,
              request_sha256: snap.sha256,
              request_history_id: reqHistoryId,
            }
          : {}),
      });

      await execute(
        `INSERT INTO agent_tasks
         (id, agent_id, profile_id, title, input, status, task_type, source_id, idempotency_key, created_at, updated_at)
         VALUES (?, 'artifacts', ?, ?, ?, 'awaiting_approval', 'artifact_publish', ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [taskId, ctx.profileId, title, payload, current.id, idemKey]
      );

      return {
        approval_id: taskId,
        status: 'awaiting_approval',
        action: 'artifact_publish',
        artifact_id: current.id,
        slug: targetSlug,
        title,
        reason,
        ...(canHash
          ? {
              content_version: snap.contentVersion,
              request_sha256: snap.sha256,
            }
          : {}),
        message: 'Publish request queued for human approval in Notifications.',
      };
    },
  },
  {
    name: 'artifact_unpublish',
    domain: 'artifacts',
    description: 'Unpublish an artifact (sets is_published = 0).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Artifact ID' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      await ensureArtifactsSchema();
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const rows = await query<{ id: string }>(
        'SELECT id FROM artifacts WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1',
        [ctx.profileId, id, id]
      );
      if (rows.length === 0) throw new Error(`Artifact '${id}' not found`);
      const targetId = rows[0].id;
      await execute(
        "UPDATE artifacts SET is_published = 0, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [targetId, ctx.profileId]
      );
      return { ok: true, id: targetId, is_published: 0 };
    },
  },
  {
    name: 'artifact_render',
    domain: 'artifacts',
    description: 'Render a \'video\' artifact to MP4 using HyperFrames CLI (desktop only) and upload to R2.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Video artifact ID' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, _ctx: ToolContext) => {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      throw new Error(
        'artifact_render requires the BusinessKit desktop runtime (Node 22.19+, FFmpeg, and hyperframes@0.10.10 CLI). Use the Export/Render button in the BusinessKit desktop app or the in-app desktop agent.'
      );
    },
  },
  {
    name: 'artifact_list_media',
    domain: 'artifacts',
    description:
      'List uploaded R2/CDN image, video, and audio assets from the Media Library so artifacts can embed hosted HTTPS URLs (never base64).',
    inputSchema: {
      type: 'object',
      properties: {
        file_type: {
          type: 'string',
          enum: ['image', 'video', 'audio', 'all'],
          description: "Optional media type filter (default 'all')",
        },
        search: { type: 'string', description: 'Optional filename/name/alt_text search filter' },
        limit: { type: 'integer', description: 'Maximum items to return (1-100, default 30)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const rawFt = typeof args.file_type === 'string' ? args.file_type.trim().toLowerCase() : '';
      const ft = rawFt && rawFt !== 'all' ? rawFt : '';
      const rawSearch = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
      const limit = Math.max(1, Math.min(100, Number(args.limit || 30)));

      let sql = `SELECT id, COALESCE(name, '') AS name, COALESCE(filename, '') AS filename,
                        COALESCE(url, '') AS url, local_url, COALESCE(file_type, 'image') AS file_type,
                        mime_type, width, height, alt_text, thumbnail_url,
                        COALESCE(storage_provider, 'r2') AS storage_provider, created_at
                 FROM media WHERE profile_id = ?`;
      const params: any[] = [ctx.profileId];
      if (ft === 'audio') {
        sql += " AND (LOWER(COALESCE(file_type, '')) = 'audio' OR LOWER(COALESCE(mime_type, '')) LIKE 'audio/%')";
      } else if (ft) {
        sql += " AND LOWER(COALESCE(file_type, '')) = ?";
        params.push(ft);
      }
      if (rawSearch) {
        const pat = `%${rawSearch}%`;
        sql +=
          " AND (LOWER(COALESCE(name, '')) LIKE ? OR LOWER(COALESCE(filename, '')) LIKE ? OR LOWER(COALESCE(alt_text, '')) LIKE ?)";
        params.push(pat, pat, pat);
      }
      sql += ' ORDER BY created_at DESC LIMIT ?';
      params.push(limit);

      let rows: any[] = [];
      try {
        rows = await query(sql, params);
      } catch (err: any) {
        if (String(err?.message || err).toLowerCase().includes('no such table')) {
          return { count: 0, media: [] };
        }
        throw err;
      }

      const media = rows
        .map((r) => {
          const rawUrl = String(r.url || '').trim();
          const localUrl = String(r.local_url || '').trim();
          const finalUrl =
            rawUrl && !rawUrl.toLowerCase().startsWith('data:')
              ? rawUrl
              : localUrl && !localUrl.toLowerCase().startsWith('data:')
              ? localUrl
              : '';
          if (!finalUrl) return null;
          return {
            id: r.id,
            name: r.name,
            filename: r.filename,
            url: finalUrl,
            file_type: r.file_type,
            mime_type: r.mime_type ?? null,
            width: r.width ?? null,
            height: r.height ?? null,
            alt_text: r.alt_text ?? null,
            thumbnail_url: r.thumbnail_url ?? null,
            storage_provider: r.storage_provider,
            created_at: r.created_at,
          };
        })
        .filter(Boolean);

      return { count: media.length, media };
    },
  },
];
