// businesskit-agent/src/tools/approval-audit.ts
//
// WHAT: Canonical snapshot + SHA-256 + approval_history helpers for MCP tools.
// HOW:  Uses Web Standard crypto.subtle (no node:crypto) so businesskit-web's
//       neutral/Cloudflare Worker bundle continues to build cleanly.
//       All DB writes against 0.0.33+/0.0.34+ columns/tables fail safely on older UserDBs.

import { execute, query } from '../db.js';

export function normalizeNewlines(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (typeof val === 'string') return normalizeNewlines(val);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      const v = (val as Record<string, unknown>)[k];
      if (v !== undefined) {
        out[k] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return val;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isMissingColumnError(err: unknown, col?: string): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (!msg.includes('no column named') && !msg.includes('no such column')) return false;
  return col ? msg.includes(col.toLowerCase()) : true;
}

export function parseCanonicalAddrList(raw?: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let items: string[] = [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      items = parsed
        .filter((v) => typeof v === 'string')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);
    } else {
      items = trimmed
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);
    }
  } catch {
    items = trimmed
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
  }
  return Array.from(new Set(items)).sort();
}

export async function recordApprovalHistorySafe(opts: {
  profileId: string;
  approvalType: string;
  sourceTaskId: string;
  entityTable: string;
  entityId: string;
  decision?: 'requested' | 'approved' | 'rejected' | 'invalidated' | 'executed' | 'blocked_mismatch';
  actorName: string;
  contentVersion: number;
  contentSha256: string;
  snapshotJson: string;
  reason?: string | null;
  sourceChannel?: string;
}): Promise<string | null> {
  const histId = `aprh_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    await execute(
      `INSERT INTO approval_history
         (id, profile_id, approval_type, source_task_id, entity_table, entity_id,
          decision, actor_name, decided_at, content_version, content_sha256,
          snapshot_json, reason, source_channel, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        histId,
        opts.profileId,
        opts.approvalType,
        opts.sourceTaskId,
        opts.entityTable,
        opts.entityId,
        opts.decision || 'requested',
        opts.actorName,
        nowSec,
        opts.contentVersion,
        opts.contentSha256,
        opts.snapshotJson,
        opts.reason ?? null,
        opts.sourceChannel || 'mcp_agent',
        nowSec,
      ]
    );
    return histId;
  } catch {
    // Non-fatal on pre-0.0.33 UserDBs before approval_history table exists
    return null;
  }
}

export async function buildEmailSnapshotFromDb(
  profileId: string,
  messageId: string,
  includeSendAfter: boolean,
  overrideSendAfter?: number | null
): Promise<{
  contentVersion: number;
  snapshotJson: string;
  sha256: string;
  hasAttachments: boolean;
} | null> {
  let rows: any[];
  try {
    rows = await query<any>(
      `SELECT mailbox_id, from_addr, to_addrs, cc_addrs, subject, body_text, body_html, send_after,
              COALESCE(content_version, 1) AS content_version
       FROM inbox_messages WHERE id = ? AND profile_id = ? LIMIT 1`,
      [messageId, profileId]
    );
  } catch (err) {
    if (!isMissingColumnError(err, 'content_version')) throw err;
    rows = await query<any>(
      `SELECT mailbox_id, from_addr, to_addrs, cc_addrs, subject, body_text, body_html, send_after,
              1 AS content_version
       FROM inbox_messages WHERE id = ? AND profile_id = ? LIMIT 1`,
      [messageId, profileId]
    );
  }
  const r = rows[0];
  if (!r) return null;

  let attRows: any[] = [];
  try {
    attRows = await query<any>(
      'SELECT id FROM inbox_attachments WHERE message_id = ? AND profile_id = ? LIMIT 1',
      [messageId, profileId]
    );
  } catch {
    // ignore if table missing
  }
  const hasAttachments = attRows.length > 0;

  const sendAfterVal = includeSendAfter
    ? overrideSendAfter !== undefined
      ? overrideSendAfter
      : r.send_after ?? null
    : null;

  // Keys strictly ASCII sorted to match Rust BTreeMap / build_email_snapshot byte-for-byte
  const map = {
    attachments: [] as unknown[],
    body_html: normalizeNewlines(String(r.body_html ?? '')),
    body_text: normalizeNewlines(String(r.body_text ?? '')),
    cc_addrs: parseCanonicalAddrList(r.cc_addrs),
    from_addr: String(r.from_addr ?? '').trim().toLowerCase(),
    mailbox_id: String(r.mailbox_id ?? '').trim(),
    send_after: sendAfterVal,
    subject: normalizeNewlines(String(r.subject ?? '')).trim(),
    to_addrs: parseCanonicalAddrList(r.to_addrs),
  };
  const snapshotJson = JSON.stringify(map);
  return {
    contentVersion: Number(r.content_version ?? 1),
    snapshotJson,
    sha256: await sha256Hex(snapshotJson),
    hasAttachments,
  };
}

export async function markInboxMessageApprovalRequestSafe(
  profileId: string,
  messageId: string,
  requestSha256: string | null,
  requestHistoryId: string | null
): Promise<void> {
  try {
    await execute(
      `UPDATE inbox_messages
       SET approval_required = 1,
           request_sha256 = ?,
           request_history_id = ?,
           updated_at = strftime('%s','now')
       WHERE id = ? AND profile_id = ?`,
      [requestSha256, requestHistoryId, messageId, profileId]
    );
  } catch {
    // Non-fatal on pre-0.0.33 UserDBs before approval columns exist
  }
}

export async function buildArtifactSnapshotFromDb(
  profileId: string,
  artifactId: string,
  targetSlug?: string | null
): Promise<{
  contentVersion: number;
  snapshotJson: string;
  sha256: string;
  hasExportUrl: boolean;
} | null> {
  let rows: any[];
  try {
    rows = await query<any>(
      `SELECT id, name, COALESCE(description,'') AS description, type, COALESCE(slug,'') AS slug, html,
              COALESCE(css,'') AS css, COALESCE(js,'') AS js, COALESCE(metadata,'{}') AS metadata,
              COALESCE(export_url,'') AS export_url, COALESCE(rev,1) AS rev,
              COALESCE(content_version,1) AS content_version
       FROM artifacts WHERE profile_id = ? AND id = ? LIMIT 1`,
      [profileId, artifactId]
    );
  } catch (err) {
    if (!isMissingColumnError(err, 'content_version')) throw err;
    rows = await query<any>(
      `SELECT id, name, COALESCE(description,'') AS description, type, COALESCE(slug,'') AS slug, html,
              COALESCE(css,'') AS css, COALESCE(js,'') AS js, COALESCE(metadata,'{}') AS metadata,
              COALESCE(export_url,'') AS export_url, COALESCE(rev,1) AS rev,
              1 AS content_version
       FROM artifacts WHERE profile_id = ? AND id = ? LIMIT 1`,
      [profileId, artifactId]
    );
  }
  const r = rows[0];
  if (!r) return null;

  const exportUrl = String(r.export_url ?? '');
  const hasExportUrl = exportUrl.trim().length > 0;
  const rev = Number(r.rev ?? 1);
  const cver = Number(r.content_version ?? 1);
  const contentVersion = Math.max(rev, cver);

  // Keys strictly ASCII sorted to match Rust BTreeMap / build_artifact_snapshot_from_db byte-for-byte
  const map = {
    css: normalizeNewlines(String(r.css ?? '')),
    description: normalizeNewlines(String(r.description ?? '')),
    export_sha256: null as string | null,
    export_url: exportUrl,
    html: normalizeNewlines(String(r.html ?? '')),
    id: String(r.id ?? ''),
    js: normalizeNewlines(String(r.js ?? '')),
    metadata: String(r.metadata ?? '{}'),
    name: normalizeNewlines(String(r.name ?? '')),
    slug: String(targetSlug ?? r.slug ?? ''),
    type: String(r.type ?? ''),
  };
  const snapshotJson = JSON.stringify(map);
  return {
    contentVersion,
    snapshotJson,
    sha256: await sha256Hex(snapshotJson),
    hasExportUrl,
  };
}

export async function loadCrmTargetState(
  profileId: string,
  tool: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
  if (tool === 'crm_update_deal_stage') {
    const did = String(args.deal_id ?? args.id ?? '').trim();
    if (!did) return null;
    try {
      const rows = await query<any>(
        `SELECT id, title, stage, COALESCE(value_cents, 0) AS value_cents, COALESCE(currency, 'usd') AS currency
         FROM crm_deals WHERE profile_id = ? AND id = ? LIMIT 1`,
        [profileId, did]
      );
      const r = rows[0];
      if (!r) return null;
      return {
        currency: String(r.currency ?? 'usd'),
        id: String(r.id ?? ''),
        stage: String(r.stage ?? ''),
        title: String(r.title ?? ''),
        value_cents: Number(r.value_cents ?? 0),
      };
    } catch {
      return null;
    }
  }
  if (tool === 'crm_merge_contacts') {
    const pId = String(args.primary_id ?? args.primary_contact_id ?? '').trim();
    const sId = String(args.duplicate_id ?? args.secondary_contact_id ?? '').trim();
    if (!pId || !sId) return null;
    const out: Record<string, unknown> = {};
    for (const [k, cid] of [
      ['primary', pId],
      ['duplicate', sId],
    ] as const) {
      try {
        const rows = await query<any>(
          `SELECT id, COALESCE(first_name,'') AS first_name, COALESCE(last_name,'') AS last_name,
                  COALESCE(email,'') AS email, COALESCE(phone,'') AS phone
           FROM crm_contacts WHERE profile_id = ? AND id = ? LIMIT 1`,
          [profileId, cid]
        );
        const r = rows[0];
        if (r) {
          out[k] = {
            email: String(r.email ?? ''),
            first_name: String(r.first_name ?? ''),
            id: String(r.id ?? ''),
            last_name: String(r.last_name ?? ''),
            phone: String(r.phone ?? ''),
          };
        }
      } catch {
        // ignore
      }
    }
    return out;
  }
  return null;
}

export async function buildProposalSnapshot(
  tool: string,
  args: Record<string, unknown>,
  targetState?: Record<string, unknown> | null
): Promise<{ snapshotJson: string; sha256: string }> {
  const map: Record<string, unknown> = {
    args: canonicalizeValue(args),
  };
  if (targetState) {
    map.target = canonicalizeValue(targetState);
  }
  map.tool = tool.trim();
  const snapshotJson = JSON.stringify(map);
  return { snapshotJson, sha256: await sha256Hex(snapshotJson) };
}
