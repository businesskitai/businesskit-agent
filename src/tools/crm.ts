// src/tools/crm.ts
// WHAT:  CRM MCP Tools for BusinessKit (1:1 parity with src-tauri/src/commands/agents/tools/crm.ts).
// HOW:   Executes parameterized LibSQL queries scoped by ctx.profileId against UserDB.
//        Approval-gated writes queue structured proposals in agent_tasks (status='awaiting_approval').
//        Draft tools save outbound drafts (author='agent', send_status='draft') in inbox_messages.

import { execute, generateId, query } from '../db.js';
import {
  buildProposalSnapshot,
  loadCrmTargetState,
  recordApprovalHistorySafe,
} from './approval-audit.js';
import type { ToolDefinition, ToolContext } from './types.js';

function nowTs(): number {
  return Math.floor(Date.now() / 1000);
}

function parseTsOrDate(val: any): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 20_000_000_000 ? Math.floor(val / 1000) : Math.floor(val);
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 20_000_000_000 ? Math.floor(n / 1000) : n;
  }
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : Math.floor(parsed / 1000);
}

async function resolveContactId(
  profileId: string,
  ref: string
): Promise<{ id: string; name: string; email: string | null; company: string | null }> {
  const r = ref.trim();
  if (!r) throw new Error('Missing contact identifier');

  const exact = await query<any>(
    `SELECT id, first_name, last_name, email, company FROM crm_contacts
     WHERE profile_id = ? AND archived = 0 AND (id = ? OR LOWER(email) = LOWER(?)) LIMIT 1`,
    [profileId, r, r]
  );
  if (exact.length > 0) {
    const row = exact[0];
    return {
      id: row.id,
      name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      email: row.email ?? null,
      company: row.company ?? null,
    };
  }

  const like = `%${r}%`;
  const fuzzy = await query<any>(
    `SELECT id, first_name, last_name, email, company FROM crm_contacts
     WHERE profile_id = ? AND archived = 0
       AND (LOWER(first_name || ' ' || COALESCE(last_name,'')) LIKE LOWER(?) OR LOWER(first_name) LIKE LOWER(?))
     LIMIT 2`,
    [profileId, like, like]
  );
  if (fuzzy.length === 1) {
    const row = fuzzy[0];
    return {
      id: row.id,
      name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      email: row.email ?? null,
      company: row.company ?? null,
    };
  }
  if (fuzzy.length > 1) {
    throw new Error(`Multiple contacts matched '${r}'; pass exact contact_id or email`);
  }
  throw new Error(`Contact not found: ${r}`);
}

async function getCrmConfigVal(profileId: string, key: string): Promise<string | null> {
  const rows = await query<{ config_val: string }>(
    'SELECT config_val FROM crm_config WHERE profile_id = ? AND config_key = ? LIMIT 1',
    [profileId, key]
  );
  return rows[0]?.config_val ?? null;
}

async function queueApprovalItem(
  profileId: string,
  tool: string,
  title: string,
  args: Record<string, any>,
  reason: string,
  sources: string[],
  sourceId: string | null,
  idemKey: string | null
) {
  if (idemKey) {
    const cooldownRaw = await getCrmConfigVal(profileId, 'crm.rejected_cooldowns');
    if (cooldownRaw) {
      try {
        const map = JSON.parse(cooldownRaw);
        if (typeof map[idemKey] === 'number' && map[idemKey] > nowTs()) {
          return {
            status: 'skipped_cooldown',
            action: tool,
            title,
            reason: 'Previously rejected within cooldown window',
          };
        }
      } catch {
        // ignore invalid JSON
      }
    }

    const existing = await query<{ id: string }>(
      "SELECT id FROM agent_tasks WHERE profile_id = ? AND idempotency_key = ? AND status = 'awaiting_approval' LIMIT 1",
      [profileId, idemKey]
    );
    if (existing.length > 0) {
      return {
        approval_id: existing[0].id,
        status: 'awaiting_approval',
        action: tool,
        title,
        deduped: true,
      };
    }
  }

  const taskId = generateId('apr');
  const now = nowTs();
  const targetState = await loadCrmTargetState(profileId, tool, args);
  const { snapshotJson, sha256 } = await buildProposalSnapshot(tool, args, targetState);
  const reqHistoryId = await recordApprovalHistorySafe({
    profileId,
    approvalType: 'crm_approval',
    sourceTaskId: taskId,
    entityTable: 'agent_tasks',
    entityId: sourceId || taskId,
    actorName: 'CRM MCP Agent',
    contentVersion: 1,
    contentSha256: sha256,
    snapshotJson,
    reason,
    sourceChannel: 'mcp_agent',
  });
  const payload = JSON.stringify({
    tool,
    args,
    reason,
    sources,
    cooldown_key: idemKey,
    content_version: 1,
    request_sha256: sha256,
    request_history_id: reqHistoryId,
  });

  await execute(
    `INSERT OR IGNORE INTO agent_tasks
     (id, agent_id, profile_id, title, input, status, task_type, source_id, idempotency_key, created_at, updated_at)
     VALUES (?, 'crm', ?, ?, ?, 'awaiting_approval', 'crm_approval', ?, ?, ?, ?)`,
    [taskId, profileId, title, payload, sourceId, idemKey, now, now]
  );

  return {
    approval_id: taskId,
    status: 'awaiting_approval',
    action: tool,
    title,
    reason,
    sources,
    content_version: 1,
    request_sha256: sha256,
  };
}

async function loadBrandVoice(profileId: string): Promise<string | null> {
  let voice: string | null = null;
  try {
    const bf = await query<any>(
      'SELECT brand_voice, about_me, working_style FROM brand_foundation WHERE profile_id = ? LIMIT 1',
      [profileId]
    );
    if (bf.length > 0) {
      const parts = [bf[0].brand_voice, bf[0].about_me, bf[0].working_style]
        .map((x) => (x ? String(x).trim() : ''))
        .filter(Boolean);
      if (parts.length > 0) voice = parts.join(' | ');
    }
  } catch {
    // optional table
  }
  return voice;
}

async function saveInboxDraftForContact(
  profileId: string,
  contactId: string,
  toEmail: string,
  threadIdOpt: string | undefined,
  mailboxIdOpt: string | undefined,
  subject: string,
  body: string
) {
  if (!toEmail.trim()) {
    throw new Error('Contact has no email address — cannot create email draft');
  }

  let mailboxId = '';
  let fromAddr = '';
  if (mailboxIdOpt) {
    const mb = await query<any>(
      'SELECT id, address FROM inbox_mailboxes WHERE id = ? AND profile_id = ? LIMIT 1',
      [mailboxIdOpt, profileId]
    );
    if (mb.length === 0) throw new Error(`Mailbox not found: ${mailboxIdOpt}`);
    mailboxId = mb[0].id;
    fromAddr = mb[0].address || '';
  } else {
    const mb = await query<any>(
      `SELECT id, address FROM inbox_mailboxes WHERE profile_id = ? AND is_active = 1
       ORDER BY CASE WHEN purpose = 'general' THEN 0 ELSE 1 END, created_at ASC LIMIT 1`,
      [profileId]
    );
    if (mb.length === 0) throw new Error('No active mailbox configured in Inbox — connect a mailbox first');
    mailboxId = mb[0].id;
    fromAddr = mb[0].address || '';
  }

  const checkHeld = async (tid: string) => {
    const held = await query<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM inbox_messages
       WHERE thread_id = ? AND profile_id = ? AND direction = 'in'
         AND screen_status IN ('suspicious', 'blocked')`,
      [tid, profileId]
    );
    if (Number(held[0]?.cnt || 0) > 0) {
      throw new Error('Refusing to draft on thread with suspicious/blocked inbound messages');
    }
  };

  let threadId = threadIdOpt || '';
  if (threadId) {
    await checkHeld(threadId);
  } else {
    const existingThreads = await query<{ id: string }>(
      `SELECT id FROM inbox_threads
       WHERE profile_id = ? AND linked_entity_type = 'contact' AND linked_entity_id = ?
       ORDER BY last_message_at DESC LIMIT 1`,
      [profileId, contactId]
    );
    if (existingThreads.length > 0) {
      threadId = existingThreads[0].id;
      await checkHeld(threadId);
    } else {
      threadId = generateId('th');
      const now = nowTs();
      await execute(
        `INSERT INTO inbox_threads
         (id, profile_id, mailbox_id, thread_key, subject, last_message_at,
          message_count, is_unread, state, linked_entity_type, linked_entity_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, 'awaiting', 'contact', ?, ?, ?)`,
        [threadId, profileId, mailboxId, `crm-draft-${threadId}`, subject, now, contactId, now, now]
      );
    }
  }

  const msgId = generateId('msg');
  const now = nowTs();
  const msgHeader = `<${msgId}@businesskit.app>`;
  const toAddrs = JSON.stringify([toEmail.trim()]);
  const snippet = body.slice(0, 120);

  await execute(
    `INSERT INTO inbox_messages
     (id, profile_id, thread_id, mailbox_id, source_mailbox_id,
      provider_message_id, message_id_header, direction, author, from_addr,
      to_addrs, subject, snippet, body_text, body_status, send_status, screen_status,
      is_read, has_attachments, received_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'out', 'agent', ?, ?, ?, ?, ?, 'ready', 'draft', 'clean', 1, 0, ?, ?)`,
    [msgId, profileId, threadId, mailboxId, mailboxId, msgId, msgHeader, fromAddr, toAddrs, subject, snippet, body, now, now]
  );

  return {
    message_id: msgId,
    thread_id: threadId,
    mailbox_id: mailboxId,
    to: toEmail.trim(),
    subject,
    send_status: 'draft',
    author: 'agent',
    status: 'draft_saved',
  };
}

export const crmTools: ToolDefinition[] = [
  {
    name: 'contact_create',
    domain: 'crm',
    description: 'Create a new contact or lead in the CRM.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Full name of the contact' },
        email: { type: 'string', description: 'Email address' },
        phone: { type: 'string', description: 'Phone number' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['name'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const name = String(args.name || '').trim();
      const email = String(args.email || '').trim().toLowerCase() || null;
      const phone = String(args.phone || '').trim() || null;
      const company = String(args.company || '').trim() || null;
      const jobTitle = String(args.job_title || '').trim() || null;
      const notes = String(args.notes || '').trim() || null;
      const status = String(args.status || 'lead');
      const source = String(args.source || 'manual');
      const tags = JSON.stringify(args.tags || []);

      if (email) {
        const existing = await query<{ id: string }>(
          'SELECT id FROM crm_contacts WHERE profile_id = ? AND LOWER(email) = LOWER(?) LIMIT 1',
          [profileId, email]
        );
        if (existing.length > 0) {
          return { contact_id: existing[0].id, name, email, status: 'already_exists' };
        }
      }

      const parts = name.split(/\s+/);
      const firstName = parts[0] || name;
      const lastName = parts.length > 1 ? parts.slice(1).join(' ') : null;
      const contactId = generateId('ct');

      await execute(
        `INSERT INTO crm_contacts
         (id, profile_id, first_name, last_name, email, phone, company, job_title, notes, tags,
          status, outreach_status, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, strftime('%s','now'), strftime('%s','now'))`,
        [contactId, profileId, firstName, lastName, email, phone, company, jobTitle, notes, tags, status, source]
      );

      return { contact_id: contactId, name, email, phone, status: 'created' };
    },
  },
  {
    name: 'contact_update',
    domain: 'crm',
    description: 'Update fields on an existing CRM contact.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email address' },
        fields: {
          type: 'object',
          description: 'Partial fields to update, e.g. { "email": "...", "phone": "...", "company": "..." }',
        },
      },
      required: ['contact_id', 'fields'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const ref = String(args.contact_id).trim();
      const fields = args.fields || {};

      const contacts = await query<{ id: string }>(
        'SELECT id FROM crm_contacts WHERE profile_id = ? AND (id = ? OR LOWER(email) = LOWER(?)) LIMIT 1',
        [profileId, ref, ref]
      );
      if (contacts.length === 0) throw new Error(`Contact not found with identifier: ${ref}`);

      const contactId = contacts[0].id;
      const allowedTextCols = new Set([
        'first_name', 'last_name', 'email', 'phone', 'company', 'job_title',
        'website', 'bio', 'status', 'outreach_status', 'notes', 'agent_notes',
        'tags', 'next_action', 'icp_match', 'urgency', 'buying_intent',
      ]);
      const allowedNumCols = new Set(['lead_score', 'next_follow_up_at']);

      const updates: string[] = [];
      const params: any[] = [];
      for (const [k, v] of Object.entries(fields)) {
        if (v === null || v === undefined) continue;
        if (allowedTextCols.has(k)) {
          updates.push(`${k} = ?`);
          params.push(typeof v === 'object' ? JSON.stringify(v) : String(v));
        } else if (allowedNumCols.has(k) && !Number.isNaN(Number(v))) {
          updates.push(`${k} = ?`);
          params.push(Number(v));
        }
      }

      if (updates.length === 0) return { contact_id: contactId, status: 'no_changes' };
      updates.push("updated_at = strftime('%s','now')");
      params.push(contactId, profileId);

      await execute(`UPDATE crm_contacts SET ${updates.join(', ')} WHERE id = ? AND profile_id = ?`, params);
      return { contact_id: contactId, status: 'updated', updated_fields: Object.keys(fields) };
    },
  },
  {
    name: 'crm_search_contacts',
    domain: 'crm',
    description: 'Search CRM contacts by name, email, company, tag, status, or last-contacted timestamp range.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text search across name, email, or company' },
        email: { type: 'string', description: 'Filter by email substring' },
        company: { type: 'string', description: 'Filter by company substring' },
        tag: { type: 'string', description: 'Filter by tag name' },
        status: { type: 'string', enum: ['lead', 'prospect', 'customer', 'churned'], description: 'Lifecycle status filter' },
        last_contacted_before: { type: 'string', description: 'Unix timestamp or YYYY-MM-DD' },
        last_contacted_after: { type: 'string', description: 'Unix timestamp or YYYY-MM-DD' },
        limit: { type: 'number', description: 'Max contacts to return (default 20, max 50)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const conds = ['profile_id = ?', 'archived = 0'];
      const params: any[] = [ctx.profileId];
      if (args.query) {
        conds.push("(LOWER(first_name || ' ' || COALESCE(last_name,'')) LIKE LOWER(?) OR LOWER(COALESCE(email,'')) LIKE LOWER(?) OR LOWER(COALESCE(company,'')) LIKE LOWER(?))");
        const q = `%${String(args.query).trim()}%`;
        params.push(q, q, q);
      }
      if (args.email) {
        conds.push("LOWER(COALESCE(email,'')) LIKE LOWER(?)");
        params.push(`%${String(args.email).trim()}%`);
      }
      if (args.company) {
        conds.push("LOWER(COALESCE(company,'')) LIKE LOWER(?)");
        params.push(`%${String(args.company).trim()}%`);
      }
      if (args.tag) {
        conds.push('LOWER(tags) LIKE LOWER(?)');
        params.push(`%"${String(args.tag).trim()}%`);
      }
      if (args.status) {
        conds.push('status = ?');
        params.push(String(args.status));
      }
      const lcBefore = parseTsOrDate(args.last_contacted_before);
      if (lcBefore !== null) {
        conds.push('COALESCE(last_contacted_at, last_activity_at, 0) < ?');
        params.push(lcBefore);
      }
      const lcAfter = parseTsOrDate(args.last_contacted_after);
      if (lcAfter !== null) {
        conds.push('COALESCE(last_contacted_at, last_activity_at, 0) >= ?');
        params.push(lcAfter);
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
      params.push(limit);

      const rows = await query<any>(
        `SELECT id, first_name, last_name, email, phone, company, status, outreach_status,
                tags, lead_score, last_contacted_at, last_activity_at
         FROM crm_contacts WHERE ${conds.join(' AND ')}
         ORDER BY COALESCE(last_contacted_at, last_activity_at, updated_at) DESC LIMIT ?`,
        params
      );
      const contacts = rows.map((r) => ({
        id: r.id,
        name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        email: r.email ?? null,
        phone: r.phone ?? null,
        company: r.company ?? null,
        status: r.status,
        outreach_status: r.outreach_status,
        tags: r.tags || '[]',
        lead_score: r.lead_score || 0,
        last_contacted_at: r.last_contacted_at ?? null,
        last_activity_at: r.last_activity_at ?? null,
      }));
      return { count: contacts.length, contacts };
    },
  },
  {
    name: 'crm_get_contact',
    domain: 'crm',
    description: 'Get full contact context: profile, deals, recent activities, notes, open tasks, linked shop customer/vendor, recent Inbox threads, and open invoices.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID, email, or full name' },
        email: { type: 'string', description: 'Alternative email lookup if contact_id is omitted' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const refVal = args.contact_id || args.email;
      if (!refVal) throw new Error('Missing required field: contact_id (or email)');
      const resolved = await resolveContactId(ctx.profileId, String(refVal));
      const contactId = resolved.id;

      const cRows = await query<any>(
        `SELECT id, first_name, last_name, email, phone, company, job_title, website,
                status, outreach_status, tags, notes, agent_notes, lead_score, icp_match,
                urgency, next_action, next_follow_up_at, last_contacted_at, last_activity_at,
                total_spent_cents, total_purchases
         FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1`,
        [contactId, ctx.profileId]
      );
      const c = cRows[0];
      const deals = await query<any>(
        'SELECT id, title, value_cents, currency, stage, probability, expected_close_at FROM crm_deals WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 10',
        [ctx.profileId, contactId]
      );
      const activities = await query<any>(
        'SELECT id, type, direction, sender as author, subject, body as summary, outcome, source_thread_id, occurred_at FROM crm_activities WHERE profile_id = ? AND contact_id = ? ORDER BY occurred_at DESC LIMIT 15',
        [ctx.profileId, contactId]
      );
      const notes = await query<any>(
        'SELECT id, deal_id, body, pinned, created_at FROM crm_notes WHERE profile_id = ? AND contact_id = ? ORDER BY pinned DESC, created_at DESC LIMIT 10',
        [ctx.profileId, contactId]
      );
      const openTasks = await query<any>(
        "SELECT id, title, due_at, priority, status FROM crm_tasks WHERE profile_id = ? AND contact_id = ? AND status = 'open' ORDER BY due_at ASC LIMIT 10",
        [ctx.profileId, contactId]
      );
      const linkedCustomerRows = await query<any>(
        'SELECT id, name, credit_used, total_orders, total_spent FROM shop_customers WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1',
        [ctx.profileId, contactId, c.email, c.email]
      );
      const linkedVendorRows = await query<any>(
        'SELECT id, name, credit_used, payment_terms FROM shop_vendors WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1',
        [ctx.profileId, contactId, c.email, c.email]
      );
      const threads = await query<any>(
        `SELECT t.id, t.subject, t.state, t.category, t.last_message_at, t.agent_summary
         FROM inbox_threads t
         WHERE t.profile_id = ? AND t.linked_entity_type = 'contact' AND t.linked_entity_id = ?
           AND NOT EXISTS (SELECT 1 FROM inbox_messages m WHERE m.thread_id = t.id AND m.screen_status IN ('suspicious','blocked'))
         ORDER BY t.last_message_at DESC LIMIT 8`,
        [ctx.profileId, contactId]
      );
      const openInvoices = await query<any>(
        "SELECT id, invoice_number as number, status, total_cents, currency, due_at FROM crm_invoices WHERE profile_id = ? AND contact_id = ? AND status IN ('draft','sent','viewed','overdue') ORDER BY created_at DESC LIMIT 10",
        [ctx.profileId, contactId]
      );

      return {
        contact: {
          ...c,
          name: `${c.first_name || ''} ${c.last_name || ''}`.trim(),
        },
        deals,
        activities,
        notes,
        open_tasks: openTasks,
        linked_customer: linkedCustomerRows[0] ?? null,
        linked_vendor: linkedVendorRows[0] ?? null,
        recent_threads: threads,
        open_invoices: openInvoices,
      };
    },
  },
  {
    name: 'crm_list_deals',
    domain: 'crm',
    description: 'List CRM pipeline deals, optionally filtered by contact, stage, or open_only.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Optional contact ID filter' },
        stage: { type: 'string', description: 'Optional pipeline stage filter' },
        open_only: { type: 'boolean', description: 'Exclude won/lost deals when true' },
        limit: { type: 'number', description: 'Max deals to return (default 25, max 50)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const conds = ['d.profile_id = ?'];
      const params: any[] = [ctx.profileId];
      if (args.contact_id) {
        conds.push('d.contact_id = ?');
        params.push(String(args.contact_id));
      }
      if (args.stage) {
        conds.push('d.stage = ?');
        params.push(String(args.stage));
      }
      if (args.open_only) {
        conds.push("d.stage NOT IN ('won', 'lost')");
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 25));
      params.push(limit);

      const rows = await query<any>(
        `SELECT d.id, d.contact_id, d.title, d.value_cents, d.currency, d.stage,
                d.probability, d.expected_close_at, d.updated_at,
                c.first_name, c.last_name, c.company
         FROM crm_deals d
         LEFT JOIN crm_contacts c ON c.id = d.contact_id AND c.profile_id = d.profile_id
         WHERE ${conds.join(' AND ')} ORDER BY d.updated_at DESC LIMIT ?`,
        params
      );
      const deals = rows.map((r) => ({
        id: r.id,
        contact_id: r.contact_id,
        contact_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        company: r.company ?? null,
        title: r.title,
        value_cents: r.value_cents || 0,
        currency: r.currency || 'usd',
        stage: r.stage,
        probability: r.probability || 0,
        expected_close_at: r.expected_close_at ?? null,
        updated_at: r.updated_at,
      }));
      return { count: deals.length, deals };
    },
  },
  {
    name: 'crm_get_deal',
    domain: 'crm',
    description: 'Get a single deal with its linked activities and proposals.',
    inputSchema: {
      type: 'object',
      properties: {
        deal_id: { type: 'string', description: 'Deal ID' },
      },
      required: ['deal_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const dealId = String(args.deal_id || '');
      const deals = await query<any>('SELECT * FROM crm_deals WHERE id = ? AND profile_id = ? LIMIT 1', [dealId, ctx.profileId]);
      if (deals.length === 0) throw new Error(`Deal not found: ${dealId}`);
      const activities = await query<any>(
        'SELECT id, type, direction, sender as author, subject, body as summary, occurred_at FROM crm_activities WHERE profile_id = ? AND deal_id = ? ORDER BY occurred_at DESC LIMIT 10',
        [ctx.profileId, dealId]
      );
      const proposals = await query<any>(
        'SELECT id, title, status, payment_amount_cents, sent_at, signed_at FROM crm_proposals WHERE profile_id = ? AND deal_id = ? ORDER BY created_at DESC LIMIT 5',
        [ctx.profileId, dealId]
      );
      return { deal: deals[0], activities, proposals };
    },
  },
  {
    name: 'crm_list_tasks',
    domain: 'crm',
    description: 'List CRM follow-up tasks (due, overdue, or by contact).',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'done', 'all'], description: "Task status filter (default 'open')" },
        contact_id: { type: 'string', description: 'Optional contact ID filter' },
        overdue_only: { type: 'boolean', description: 'Only tasks past due_at' },
        due_before: { type: 'string', description: 'Unix timestamp or YYYY-MM-DD' },
        limit: { type: 'number', description: 'Max tasks to return (default 25)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const now = nowTs();
      const status = String(args.status || 'open');
      const conds = ['t.profile_id = ?'];
      const params: any[] = [ctx.profileId];
      if (status !== 'all') {
        conds.push('t.status = ?');
        params.push(status);
      }
      if (args.contact_id) {
        conds.push('t.contact_id = ?');
        params.push(String(args.contact_id));
      }
      const dueBefore = parseTsOrDate(args.due_before);
      if (args.overdue_only) {
        conds.push('t.due_at IS NOT NULL AND t.due_at < ?');
        params.push(now);
      } else if (dueBefore !== null) {
        conds.push('t.due_at IS NOT NULL AND t.due_at <= ?');
        params.push(dueBefore);
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 25));
      params.push(limit);

      const rows = await query<any>(
        `SELECT t.id, t.contact_id, t.deal_id, t.title, t.description, t.due_at, t.priority, t.status,
                c.first_name, c.last_name, c.email
         FROM crm_tasks t
         LEFT JOIN crm_contacts c ON c.id = t.contact_id AND c.profile_id = t.profile_id
         WHERE ${conds.join(' AND ')} ORDER BY COALESCE(t.due_at, 9999999999) ASC LIMIT ?`,
        params
      );
      const tasks = rows.map((r) => ({
        id: r.id,
        contact_id: r.contact_id ?? null,
        contact_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        contact_email: r.email ?? null,
        deal_id: r.deal_id ?? null,
        title: r.title,
        description: r.description ?? null,
        due_at: r.due_at ?? null,
        is_overdue: typeof r.due_at === 'number' && r.due_at < now,
        priority: r.priority,
        status: r.status,
      }));
      return { count: tasks.length, tasks };
    },
  },
  {
    name: 'crm_list_stale',
    domain: 'crm',
    description: 'List contacts and open deals that have gone quiet (no activity for N days, default 14).',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Silence threshold in days (defaults to crm.stale_days or 14)' },
        include_deals: { type: 'boolean', description: 'Include stale open deals (default true)' },
        limit: { type: 'number', description: 'Max rows per list (default 20)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const cfgDays = await getCrmConfigVal(ctx.profileId, 'crm.stale_days');
      const days = Math.max(1, Number(args.days) || (cfgDays ? Number(cfgDays) : 14));
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
      const now = nowTs();
      const cutoff = now - days * 86_400;

      const cRows = await query<any>(
        `SELECT id, first_name, last_name, email, company, status,
                COALESCE(last_contacted_at, last_activity_at, updated_at) AS last_ts
         FROM crm_contacts
         WHERE profile_id = ? AND archived = 0
           AND COALESCE(last_contacted_at, last_activity_at, updated_at) < ?
         ORDER BY last_ts ASC LIMIT ?`,
        [ctx.profileId, cutoff, limit]
      );
      const staleContacts = cRows.map((r) => ({
        id: r.id,
        name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        email: r.email ?? null,
        company: r.company ?? null,
        status: r.status,
        last_activity_at: r.last_ts,
        days_silent: Math.floor(Math.max(0, now - Number(r.last_ts || 0)) / 86_400),
      }));

      let staleDeals: any[] = [];
      if (args.include_deals !== false) {
        const dRows = await query<any>(
          `SELECT d.id, d.contact_id, d.title, d.stage, d.value_cents, d.currency, d.updated_at,
                  c.first_name, c.last_name
           FROM crm_deals d
           LEFT JOIN crm_contacts c ON c.id = d.contact_id AND c.profile_id = d.profile_id
           WHERE d.profile_id = ? AND d.stage NOT IN ('won','lost') AND d.updated_at < ?
           ORDER BY d.updated_at ASC LIMIT ?`,
          [ctx.profileId, cutoff, limit]
        );
        staleDeals = dRows.map((r) => ({
          id: r.id,
          contact_id: r.contact_id,
          contact_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
          title: r.title,
          stage: r.stage,
          value_cents: r.value_cents || 0,
          currency: r.currency || 'usd',
          days_silent: Math.floor(Math.max(0, now - Number(r.updated_at || 0)) / 86_400),
        }));
      }

      return { threshold_days: days, stale_contacts: staleContacts, stale_deals: staleDeals };
    },
  },
  {
    name: 'crm_get_client_billing',
    domain: 'crm',
    description: 'Read-only client billing summary across crm_invoices, crm_proposals, and linked shop_documents.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        email: { type: 'string', description: 'Alternative email lookup' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const refVal = args.contact_id || args.email;
      if (!refVal) throw new Error('Missing required field: contact_id (or email)');
      const resolved = await resolveContactId(ctx.profileId, String(refVal));
      const now = nowTs();

      const crmInvRows = await query<any>(
        'SELECT id, invoice_number, status, total_cents, currency, issued_at, due_at, paid_at FROM crm_invoices WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 25',
        [ctx.profileId, resolved.id]
      );
      let crmPaidCents = 0;
      let crmUnpaidCents = 0;
      let crmOverdueCount = 0;
      const crmInvoices = crmInvRows.map((r) => {
        const isPaid = r.status === 'paid' || r.paid_at !== null;
        const isVoid = ['cancelled', 'refunded', 'draft'].includes(r.status);
        const isOverdue = !isPaid && !isVoid && (r.status === 'overdue' || (typeof r.due_at === 'number' && r.due_at < now));
        if (isPaid) crmPaidCents += Number(r.total_cents || 0);
        else if (!isVoid) crmUnpaidCents += Number(r.total_cents || 0);
        if (isOverdue) crmOverdueCount += 1;
        return { source: 'crm_invoices', id: r.id, number: r.invoice_number, status: isOverdue ? 'overdue' : r.status, total_cents: r.total_cents, currency: r.currency, due_at: r.due_at, paid_at: r.paid_at };
      });

      const proposals = await query<any>(
        'SELECT id, title, status, payment_amount_cents, payment_currency as currency, sent_at, signed_at, paid_at FROM crm_proposals WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 15',
        [ctx.profileId, resolved.id]
      );

      let shopDocs: any[] = [];
      let shopPaid = 0;
      let shopUnpaid = 0;
      const cust = await query<{ id: string }>(
        'SELECT id FROM shop_customers WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1',
        [ctx.profileId, resolved.id, resolved.email, resolved.email]
      );
      if (cust.length > 0) {
        shopDocs = await query<any>(
          "SELECT id, doc_type, doc_number as number, status, currency, grand_total, amount_paid, amount_due, doc_date, due_date FROM shop_documents WHERE profile_id = ? AND customer_id = ? AND doc_type IN ('invoice','sales_order','estimate') ORDER BY doc_date DESC LIMIT 25",
          [ctx.profileId, cust[0].id]
        );
        for (const d of shopDocs) {
          if (!['cancelled', 'void'].includes(d.status)) {
            shopPaid += Number(d.amount_paid || 0);
            shopUnpaid += Number(d.amount_due || 0);
          }
        }
      }

      return {
        contact_id: resolved.id,
        contact_name: resolved.name,
        crm_invoices: crmInvoices,
        crm_proposals: proposals,
        shop_documents: shopDocs,
        summary: {
          crm_paid_cents: crmPaidCents,
          crm_unpaid_cents: crmUnpaidCents,
          crm_overdue_count: crmOverdueCount,
          shop_paid_amount: shopPaid,
          shop_unpaid_amount: shopUnpaid,
        },
      };
    },
  },
  {
    name: 'crm_log_activity',
    domain: 'crm',
    description: "Log an activity summary (email, call, meeting, note, dm) on a contact timeline attributed author='agent'. Never stores raw email bodies.",
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        deal_id: { type: 'string', description: 'Optional deal ID' },
        activity_type: { type: 'string', enum: ['email', 'call', 'meeting', 'note', 'dm', 'task_done', 'agent_action'] },
        direction: { type: 'string', enum: ['inbound', 'outbound'] },
        subject: { type: 'string', description: 'Short subject or headline' },
        summary: { type: 'string', description: 'Short summary (capped at 1000 chars)' },
        outcome: { type: 'string', description: 'Optional outcome' },
        source_thread_id: { type: 'string', description: 'Optional Inbox thread ID' },
        idempotency_key: { type: 'string', description: 'Optional dedupe key' },
      },
      required: ['contact_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const actId = generateId('act');
      const now = nowTs();
      const activityType = String(args.activity_type || 'note');
      const direction = String(args.direction || 'outbound');
      const summary = args.summary ?? args.body ?? null;
      const bodyStr = summary ? String(summary).slice(0, 1000) : null;
      const meta = JSON.stringify({ author: 'agent', source_thread_id: args.source_thread_id ?? null });

      await execute(
        `INSERT OR IGNORE INTO crm_activities
         (id, profile_id, contact_id, deal_id, type, direction, sender, subject, body, outcome,
          metadata, approval_status, occurred_at, created_at, idempotency_key, source_thread_id)
         VALUES (?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, ?, 'auto_sent', ?, ?, ?, ?)`,
        [
          actId, ctx.profileId, resolved.id, args.deal_id ?? null, activityType, direction,
          args.subject ?? null, bodyStr, args.outcome ?? null, meta, now, now,
          args.idempotency_key ?? null, args.source_thread_id ?? null,
        ]
      );

      if (['email', 'call', 'dm', 'meeting'].includes(activityType)) {
        await execute(
          'UPDATE crm_contacts SET last_activity_at = ?, last_contacted_at = ?, updated_at = ? WHERE id = ? AND profile_id = ?',
          [now, now, now, resolved.id, ctx.profileId]
        );
      } else {
        await execute(
          'UPDATE crm_contacts SET last_activity_at = ?, updated_at = ? WHERE id = ? AND profile_id = ?',
          [now, now, resolved.id, ctx.profileId]
        );
      }
      return { activity_id: actId, contact_id: resolved.id, type: activityType, author: 'agent', status: 'logged' };
    },
  },
  {
    name: 'crm_add_note',
    domain: 'crm',
    description: 'Add a CRM note on a contact (and optionally a deal).',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        deal_id: { type: 'string', description: 'Optional deal ID' },
        body: { type: 'string', description: 'Note content' },
        pinned: { type: 'boolean', description: 'Pin note to top (default false)' },
        idempotency_key: { type: 'string', description: 'Optional dedupe key' },
      },
      required: ['contact_id', 'body'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const body = String(args.body || '').trim();
      if (!body) throw new Error('Missing required field: body');
      const noteId = generateId('note');
      const now = nowTs();
      await execute(
        `INSERT OR IGNORE INTO crm_notes (id, profile_id, contact_id, deal_id, body, pinned, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [noteId, ctx.profileId, resolved.id, args.deal_id ?? null, body, args.pinned ? 1 : 0, args.idempotency_key ?? null, now, now]
      );
      return { note_id: noteId, contact_id: resolved.id, author: 'agent', status: 'created' };
    },
  },
  {
    name: 'crm_create_task',
    domain: 'crm',
    description: 'Create a follow-up task in crm_tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title' },
        contact_id: { type: 'string', description: 'Optional contact ID or email' },
        deal_id: { type: 'string', description: 'Optional deal ID' },
        description: { type: 'string', description: 'Task details' },
        due_at: { type: 'string', description: 'Due date (YYYY-MM-DD or Unix timestamp)' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        idempotency_key: { type: 'string', description: 'Optional dedupe key' },
      },
      required: ['title'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const title = String(args.title || '').trim();
      if (!title) throw new Error('Missing required field: title');
      const contactId = args.contact_id ? (await resolveContactId(ctx.profileId, String(args.contact_id))).id : null;
      const dueAt = parseTsOrDate(args.due_at);
      const priority = ['low', 'high'].includes(String(args.priority)) ? String(args.priority) : 'medium';
      const taskId = generateId('tsk');
      const now = nowTs();

      await execute(
        `INSERT OR IGNORE INTO crm_tasks
         (id, profile_id, contact_id, deal_id, title, description, due_at, priority, status, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        [taskId, ctx.profileId, contactId, args.deal_id ?? null, title, args.description ?? null, dueAt, priority, args.idempotency_key ?? null, now, now]
      );
      return { task_id: taskId, contact_id: contactId, title, due_at: dueAt, priority, author: 'agent', status: 'created' };
    },
  },
  {
    name: 'crm_add_tag',
    domain: 'crm',
    description: 'Append a tag to a CRM contact idempotently.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        tag: { type: 'string', description: 'Tag name to add' },
      },
      required: ['contact_id', 'tag'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const tag = String(args.tag || '').trim();
      if (!tag) throw new Error('Missing required field: tag');
      const rows = await query<{ tags: string }>('SELECT tags FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1', [resolved.id, ctx.profileId]);
      let tags: string[] = [];
      try {
        tags = JSON.parse(rows[0]?.tags || '[]');
      } catch {
        tags = [];
      }
      if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
      await execute('UPDATE crm_contacts SET tags = ?, updated_at = ? WHERE id = ? AND profile_id = ?', [
        JSON.stringify(tags), nowTs(), resolved.id, ctx.profileId,
      ]);
      return { contact_id: resolved.id, tag, tags, status: 'updated' };
    },
  },
  {
    name: 'crm_create_contact_from_mail',
    domain: 'crm',
    description: 'Propose creating a new CRM contact from an Inbox sender. Queues an approval item for the human instead of auto-creating.',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Sender email address' },
        name: { type: 'string', description: 'Display name' },
        company: { type: 'string', description: 'Optional company name' },
        thread_id: { type: 'string', description: 'Source Inbox thread ID' },
        reason: { type: 'string', description: 'One-line context why this contact should be added' },
        sources: { type: 'array', items: { type: 'string' } },
      },
      required: ['email'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const email = String(args.email || '').trim().toLowerCase();
      if (!email) throw new Error('Missing required field: email');
      const existing = await query<{ id: string }>(
        'SELECT id FROM crm_contacts WHERE profile_id = ? AND LOWER(email) = LOWER(?) LIMIT 1',
        [ctx.profileId, email]
      );
      if (existing.length > 0) return { contact_id: existing[0].id, email, status: 'already_exists' };
      const name = String(args.name || '').trim() || email;
      const threadId = args.thread_id ? String(args.thread_id) : null;
      const sources = Array.isArray(args.sources) ? args.sources.map(String) : threadId ? [`thread:${threadId}`] : [];
      return queueApprovalItem(
        ctx.profileId,
        'crm_create_contact_from_mail',
        `New contact: ${name} (${email})`,
        args,
        String(args.reason || 'New sender spotted in Inbox email'),
        sources,
        threadId,
        `new_contact:${ctx.profileId}:${email}`
      );
    },
  },
  {
    name: 'crm_propose_deal',
    domain: 'crm',
    description: 'Propose a new pipeline deal for human approval (does not create the deal until approved).',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        title: { type: 'string', description: 'Deal title' },
        value_cents: { type: 'number', description: 'Deal value in minor units (cents)' },
        currency: { type: 'string', description: "Currency code (default 'usd')" },
        stage: { type: 'string', description: "Initial stage (default 'new')" },
        expected_close_at: { type: 'string', description: 'Expected close date (YYYY-MM-DD or Unix timestamp)' },
        notes: { type: 'string', description: 'Deal context' },
        reason: { type: 'string', description: 'Why this deal is proposed' },
        sources: { type: 'array', items: { type: 'string' } },
      },
      required: ['contact_id', 'title'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const title = String(args.title || '').trim();
      if (!title) throw new Error('Missing required field: title');
      return queueApprovalItem(
        ctx.profileId,
        'crm_propose_deal',
        `Create deal "${title}" for ${resolved.name}`,
        { ...args, contact_id: resolved.id },
        String(args.reason || 'Deal signal detected'),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        resolved.id,
        `propose_deal:${ctx.profileId}:${resolved.id}:${title.toLowerCase()}`
      );
    },
  },
  {
    name: 'crm_update_deal_stage',
    domain: 'crm',
    description: 'Propose moving a deal to a new pipeline stage (queued for human approval).',
    inputSchema: {
      type: 'object',
      properties: {
        deal_id: { type: 'string', description: 'Deal ID' },
        stage: { type: 'string', description: 'Target stage' },
        lost_reason: { type: 'string', description: "Required when stage is 'lost'" },
        reason: { type: 'string', description: 'Why the stage change is proposed' },
        sources: { type: 'array', items: { type: 'string' } },
      },
      required: ['deal_id', 'stage'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const dealId = String(args.deal_id || '');
      const stage = String(args.stage || '');
      const deals = await query<{ title: string; stage: string }>(
        'SELECT title, stage FROM crm_deals WHERE id = ? AND profile_id = ? LIMIT 1',
        [dealId, ctx.profileId]
      );
      if (deals.length === 0) throw new Error(`Deal not found: ${dealId}`);
      return queueApprovalItem(
        ctx.profileId,
        'crm_update_deal_stage',
        `Move deal "${deals[0].title}" (${deals[0].stage} -> ${stage})`,
        args,
        String(args.reason || 'Pipeline stage update proposed by agent'),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        dealId,
        `deal_stage:${ctx.profileId}:${dealId}:${stage}`
      );
    },
  },
  {
    name: 'crm_merge_contacts',
    domain: 'crm',
    description: 'Propose merging a duplicate contact into a primary contact (queued for human approval).',
    inputSchema: {
      type: 'object',
      properties: {
        primary_contact_id: { type: 'string', description: 'Contact ID to keep' },
        duplicate_contact_id: { type: 'string', description: 'Duplicate contact ID to archive and merge' },
        reason: { type: 'string', description: 'Why these are duplicates' },
        sources: { type: 'array', items: { type: 'string' } },
      },
      required: ['primary_contact_id', 'duplicate_contact_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const primary = await resolveContactId(ctx.profileId, String(args.primary_contact_id));
      const dup = await resolveContactId(ctx.profileId, String(args.duplicate_contact_id));
      if (primary.id === dup.id) throw new Error('Cannot merge a contact with itself');
      return queueApprovalItem(
        ctx.profileId,
        'crm_merge_contacts',
        `Merge contact "${dup.name}" into "${primary.name}"`,
        { ...args, primary_contact_id: primary.id, duplicate_contact_id: dup.id },
        String(args.reason || 'Duplicate contact merge proposed'),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        primary.id,
        `merge:${ctx.profileId}:${primary.id}:${dup.id}`
      );
    },
  },
  {
    name: 'crm_create_proposal_draft',
    domain: 'crm',
    description: 'Propose creating a client proposal draft in crm_proposals (queued for human approval).',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        deal_id: { type: 'string', description: 'Optional deal ID' },
        title: { type: 'string', description: 'Proposal title' },
        body: { type: 'string', description: 'Proposal body text or HTML' },
        excerpt: { type: 'string', description: 'Short summary' },
        payment_amount_cents: { type: 'number', description: 'Optional payment amount in cents' },
        currency: { type: 'string', description: "Currency code (default 'usd')" },
        expires_days: { type: 'number', description: 'Days until expiry (default 14)' },
        reason: { type: 'string', description: 'Context for approval queue' },
        sources: { type: 'array', items: { type: 'string' } },
      },
      required: ['contact_id', 'title', 'body'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const title = String(args.title || '').trim();
      const body = String(args.body || '').trim();
      if (!title || !body) throw new Error('Missing required fields: title and body');
      return queueApprovalItem(
        ctx.profileId,
        'crm_create_proposal_draft',
        `Create proposal draft "${title}" for ${resolved.name}`,
        { ...args, contact_id: resolved.id },
        String(args.reason || 'Proposal draft prepared for review'),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        resolved.id,
        `proposal_draft:${ctx.profileId}:${resolved.id}:${title.toLowerCase()}`
      );
    },
  },
  {
    name: 'crm_draft_followup',
    domain: 'crm',
    description: "Save an email follow-up draft for a contact in Inbox (author='agent', send_status='draft'). Never sends email. For recurring or scheduled work, call automation_create; do not schedule this yourself.",
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        thread_id: { type: 'string', description: 'Optional existing Inbox thread ID' },
        mailbox_id: { type: 'string', description: 'Optional Inbox mailbox ID' },
        subject: { type: 'string', description: 'Email subject' },
        body: { type: 'string', description: 'Draft email body' },
        goal: { type: 'string', description: 'Goal/topic if body is generated' },
      },
      required: ['contact_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      if (!resolved.email) throw new Error('Contact does not have an email address');
      const voice = await loadBrandVoice(ctx.profileId);
      const subject = args.subject ? String(args.subject) : `Following up — ${resolved.name}`;
      const goal = String(args.goal || args.context || 'checking in on our next steps');
      const co = resolved.company ? ` (${resolved.company})` : '';
      const body =
        args.body && String(args.body).trim()
          ? String(args.body)
          : `Hi ${resolved.name}${co},\n\nJust following up regarding ${goal}.\n\nLet me know what works best for you this week.\n\nBest,`;

      const res = await saveInboxDraftForContact(
        ctx.profileId,
        resolved.id,
        resolved.email,
        args.thread_id,
        args.mailbox_id,
        subject,
        body
      );
      return { ...res, contact_id: resolved.id, brand_voice_used: voice };
    },
  },
  {
    name: 'crm_draft_payment_chase',
    domain: 'crm',
    description: "Save an unpaid/overdue invoice payment reminder draft in Inbox (author='agent', send_status='draft'). Never sends email. For recurring or scheduled work, call automation_create; do not schedule this yourself.",
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        invoice_id: { type: 'string', description: 'Optional invoice ID or number' },
        thread_id: { type: 'string', description: 'Optional Inbox thread ID' },
        mailbox_id: { type: 'string', description: 'Optional Inbox mailbox ID' },
        subject: { type: 'string', description: 'Optional custom subject' },
        body: { type: 'string', description: 'Optional custom body' },
      },
      required: ['contact_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      if (!resolved.email) throw new Error('Contact does not have an email address');
      const now = nowTs();
      const invFilter = args.invoice_id ? String(args.invoice_id) : null;

      let invNumber = '';
      let amountDisplay = '';
      let daysPastDue = 0;

      const crmRows = await query<any>(
        `SELECT id, invoice_number, total_cents, currency, due_at FROM crm_invoices
         WHERE profile_id = ? AND contact_id = ? AND (? IS NULL OR id = ? OR invoice_number = ?)
           AND status IN ('sent','viewed','overdue') AND paid_at IS NULL
         ORDER BY COALESCE(due_at, created_at) ASC LIMIT 1`,
        [ctx.profileId, resolved.id, invFilter, invFilter, invFilter]
      );
      if (crmRows.length > 0) {
        const r = crmRows[0];
        invNumber = r.invoice_number;
        amountDisplay = `${String(r.currency || 'usd').toUpperCase()} ${(Number(r.total_cents || 0) / 100).toFixed(2)}`;
        if (typeof r.due_at === 'number') daysPastDue = Math.floor(Math.max(0, now - r.due_at) / 86_400);
      } else {
        const shopRows = await query<any>(
          `SELECT d.doc_number, d.amount_due, d.currency, d.due_date
           FROM shop_documents d
           JOIN shop_customers c ON c.id = d.customer_id AND c.profile_id = d.profile_id
           WHERE d.profile_id = ? AND (c.contact_id = ? OR LOWER(c.email) = LOWER(?))
             AND d.doc_type = 'invoice' AND d.amount_due > 0 AND d.status NOT IN ('paid','cancelled','void')
             AND (? IS NULL OR d.id = ? OR d.doc_number = ?)
           ORDER BY d.doc_date ASC LIMIT 1`,
          [ctx.profileId, resolved.id, resolved.email, invFilter, invFilter, invFilter]
        );
        if (shopRows.length > 0) {
          const r = shopRows[0];
          invNumber = r.doc_number;
          amountDisplay = `${String(r.currency || 'INR').toUpperCase()} ${Number(r.amount_due || 0).toFixed(2)}`;
          if (typeof r.due_date === 'number') daysPastDue = Math.floor(Math.max(0, now - r.due_date) / 86_400);
        }
      }

      if (!invNumber) throw new Error('No unpaid invoice found for this contact');
      const voice = await loadBrandVoice(ctx.profileId);
      const subject = args.subject ? String(args.subject) : `Reminder: Invoice ${invNumber} (${amountDisplay})`;
      const body =
        args.body && String(args.body).trim()
          ? String(args.body)
          : daysPastDue > 0
            ? `Hi ${resolved.name},\n\nFriendly reminder that invoice ${invNumber} for ${amountDisplay} is ${daysPastDue} day(s) past due.\n\nCould you let us know when payment is scheduled or if anything is needed from our side?\n\nThanks,`
            : `Hi ${resolved.name},\n\nChecking in on invoice ${invNumber} for ${amountDisplay}. Let us know if you need a fresh copy or payment link.\n\nThanks,`;

      const res = await saveInboxDraftForContact(
        ctx.profileId,
        resolved.id,
        resolved.email,
        args.thread_id,
        args.mailbox_id,
        subject,
        body
      );
      return { ...res, invoice_number: invNumber, amount: amountDisplay, days_past_due: daysPastDue, brand_voice_used: voice };
    },
  },
  {
    name: 'crm_list_stages',
    domain: 'crm',
    description: 'List configured CRM deal pipeline stages.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args: Record<string, any>, ctx: ToolContext) => {
      const rows = await query<{ pipeline_stages: string }>(
        'SELECT pipeline_stages FROM settings WHERE profile_id = ? LIMIT 1',
        [ctx.profileId]
      );
      let stages = ['new', 'contacted', 'proposal', 'negotiation', 'won', 'lost'];
      if (rows[0]?.pipeline_stages) {
        try {
          const parsed = JSON.parse(rows[0].pipeline_stages);
          if (Array.isArray(parsed) && parsed.length > 0) stages = parsed;
        } catch {
          // keep default
        }
      }
      return { stages };
    },
  },
  {
    name: 'crm_set_stages',
    domain: 'crm',
    description: 'Configure the CRM deal pipeline stages in settings.pipeline_stages.',
    inputSchema: {
      type: 'object',
      properties: {
        stages: { type: 'array', items: { type: 'string' }, description: 'Ordered stage names' },
      },
      required: ['stages'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const stages = (Array.isArray(args.stages) ? args.stages : [])
        .map((s: any) => String(s).trim())
        .filter(Boolean);
      if (stages.length === 0) throw new Error('stages must contain at least one stage name');
      const sid = generateId('set');
      await execute(
        "INSERT OR IGNORE INTO settings (id, profile_id, timezone, language, theme, updated_at) VALUES (?, ?, 'UTC', 'en', 'system', strftime('%s','now'))",
        [sid, ctx.profileId]
      );
      await execute(
        "UPDATE settings SET pipeline_stages = ?, updated_at = strftime('%s','now') WHERE profile_id = ?",
        [JSON.stringify(stages), ctx.profileId]
      );
      return { stages, status: 'updated' };
    },
  },
  {
    name: 'crm_create_group',
    domain: 'crm',
    description: 'Create a named CRM contact group (e.g. Clients, VIP, Retainers).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Group name' },
        icon: { type: 'string', description: 'Optional emoji/icon' },
        color: { type: 'string', description: 'Optional hex color' },
      },
      required: ['name'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('Missing required field: name');
      const existing = await query<{ id: string }>(
        'SELECT id FROM crm_groups WHERE profile_id = ? AND LOWER(name) = LOWER(?) LIMIT 1',
        [ctx.profileId, name]
      );
      if (existing.length > 0) return { group_id: existing[0].id, name, status: 'already_exists' };
      const groupId = generateId('grp');
      await execute(
        "INSERT INTO crm_groups (id, profile_id, name, icon, color, contact_count, created_at) VALUES (?, ?, ?, ?, ?, 0, strftime('%s','now'))",
        [groupId, ctx.profileId, name, args.icon ?? null, args.color ?? null]
      );
      return { group_id: groupId, name, status: 'created' };
    },
  },
  {
    name: 'crm_add_to_group',
    domain: 'crm',
    description: 'Add a CRM contact to a contact group.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string', description: 'Contact ID or email' },
        group_id: { type: 'string', description: 'Group ID or name' },
        group_name: { type: 'string', description: 'Alternative group name' },
      },
      required: ['contact_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const groupRef = String(args.group_id || args.group_name || '').trim();
      if (!groupRef) throw new Error('Missing required field: group_id or group_name');
      const groups = await query<{ id: string; name: string }>(
        'SELECT id, name FROM crm_groups WHERE profile_id = ? AND (id = ? OR LOWER(name) = LOWER(?)) LIMIT 1',
        [ctx.profileId, groupRef, groupRef]
      );
      if (groups.length === 0) throw new Error(`Group not found: ${groupRef}`);
      const group = groups[0];

      await execute(
        "INSERT OR IGNORE INTO crm_contact_groups (contact_id, group_id, added_at) VALUES (?, ?, strftime('%s','now'))",
        [resolved.id, group.id]
      );
      const cRows = await query<{ groups: string }>('SELECT groups FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1', [
        resolved.id, ctx.profileId,
      ]);
      let arr: string[] = [];
      try {
        arr = JSON.parse(cRows[0]?.groups || '[]');
      } catch {
        arr = [];
      }
      if (!arr.includes(group.id)) {
        arr.push(group.id);
        await execute("UPDATE crm_contacts SET groups = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?", [
          JSON.stringify(arr), resolved.id, ctx.profileId,
        ]);
      }
      await execute(
        'UPDATE crm_groups SET contact_count = (SELECT COUNT(*) FROM crm_contact_groups WHERE group_id = ?) WHERE id = ?',
        [group.id, group.id]
      );
      return { contact_id: resolved.id, group_id: group.id, group_name: group.name, status: 'added' };
    },
  },
  {
    name: 'crm_create_template',
    domain: 'crm',
    description: 'Create a reusable outreach or follow-up template in crm_templates.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Template name' },
        template_type: { type: 'string', enum: ['email', 'dm', 'follow_up', 'proposal'] },
        subject: { type: 'string', description: 'Subject template' },
        body: { type: 'string', description: 'Body template' },
        platform: { type: 'string', description: 'Optional platform' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'body'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const name = String(args.name || '').trim();
      const body = String(args.body || '').trim();
      if (!name || !body) throw new Error('Missing required fields: name and body');
      const tplId = generateId('tpl');
      const templateType = String(args.template_type || 'email');
      const tags = JSON.stringify(args.tags || []);
      const now = nowTs();
      await execute(
        `INSERT INTO crm_templates (id, profile_id, name, type, subject, body, platform, tags, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tplId, ctx.profileId, name, templateType, args.subject ?? null, body, args.platform ?? null, tags, now, now]
      );
      return { template_id: tplId, name, template_type: templateType, status: 'created' };
    },
  },
];
