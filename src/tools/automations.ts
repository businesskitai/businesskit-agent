// src/tools/automations.ts
// Cloud Automation CRUD & manual test-run MCP tools (§7b: "Build in your agent, run in BusinessKit").
// Rules:
// - Agents can draft & edit ONLY paused/inactive automations (`is_active = 0`).
// - Agents can NEVER activate an automation or mint/read/rotate webhook tokens.
// - All writes enforce profile_id isolation on UserDB only.

import { query, execute, generateId } from '../db.js';
import type { ToolDefinition, ToolContext } from './types.js';

function nowTs(): number {
  return Math.floor(Date.now() / 1000);
}

function normalizeTriggerType(raw?: string): string {
  const t = String(raw || '').trim().toLowerCase();
  if (t === 'cron' || t === 'schedule') return 'cron';
  if (t === 'event') return 'event';
  if (t === 'handoff') return 'handoff';
  return 'manual';
}

function normalizeApprovalMode(raw?: string): string {
  const m = String(raw || '').trim().toLowerCase();
  if (m === 'auto' || m === 'always_ask') return m;
  return 'ask';
}

function redactTriggerConfig(raw?: string | null): Record<string, any> {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const copy: Record<string, any> = { ...obj };
    if ('webhook_token_hash' in copy) {
      copy.webhook_token_configured = true;
      delete copy.webhook_token_hash;
    }
    return copy;
  } catch {
    return {};
  }
}

function sanitizeTriggerConfigInput(input: any): string {
  if (!input) return '{}';
  let obj: Record<string, any> = {};
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
    } catch {
      obj = {};
    }
  } else if (typeof input === 'object' && !Array.isArray(input)) {
    obj = { ...input };
  }
  // §7b: Agents cannot mint, read or set webhook token hashes or activation timestamps
  delete obj.webhook_token_hash;
  delete obj.activated_at;
  return JSON.stringify(obj);
}

function validateFlowSteps(steps: any): any[] {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error('flow_steps must be a non-empty array of step objects');
  }
  const allowed = new Set(['action', 'ai', 'filter', 'delay', 'approval_gate', 'branch']);
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || typeof s !== 'object') {
      throw new Error(`Step ${i + 1} must be an object`);
    }
    if (!s.id || typeof s.id !== 'string' || !s.id.trim()) {
      throw new Error(`Step ${i + 1} must have a non-empty string id`);
    }
    if (!allowed.has(String(s.type))) {
      throw new Error(`Step ${i + 1} has invalid type '${s.type}'`);
    }
    if (s.type === 'branch') {
      if (s.thenSteps) validateFlowSteps(s.thenSteps);
      if (s.elseSteps) validateFlowSteps(s.elseSteps);
    }
  }
  return steps;
}

async function resolveProfileTimezone(profileId: string): Promise<string> {
  try {
    const rows = await query<{ timezone?: string }>(
      'SELECT timezone FROM settings WHERE profile_id = ? LIMIT 1',
      [profileId],
    );
    const tz = rows[0]?.timezone?.trim();
    if (tz) return tz;
  } catch {
    // fallback below
  }
  return 'UTC';
}

export const automationTools: ToolDefinition[] = [
  {
    name: 'automation_list',
    domain: 'automation',
    description:
      'List Cloud Automations configured for this business profile (read-only). Shows status (active/paused), trigger type, cron/timezone, runs, and cost.',
    inputSchema: {
      type: 'object',
      properties: {
        active_only: { type: 'boolean', description: 'When true, return only active automations.' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const sql = args.active_only
        ? `SELECT id, name, description, domain, mode, approval_mode, trigger_type, schedule_cron, schedule_tz,
                  trigger_config, is_active, COALESCE(is_published, 0) AS is_published, total_runs, total_tokens, total_cost, last_run_at, next_run_at, updated_at
           FROM agents
           WHERE profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0 AND is_active = 1
             AND (flow_steps IS NOT NULL OR role = 'Automation' OR trigger_type IN ('cron','event','webhook','inbound_mail','handoff'))
           ORDER BY updated_at DESC`
        : `SELECT id, name, description, domain, mode, approval_mode, trigger_type, schedule_cron, schedule_tz,
                  trigger_config, is_active, COALESCE(is_published, 0) AS is_published, total_runs, total_tokens, total_cost, last_run_at, next_run_at, updated_at
           FROM agents
           WHERE profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0
             AND (flow_steps IS NOT NULL OR role = 'Automation' OR trigger_type IN ('cron','event','webhook','inbound_mail','handoff'))
           ORDER BY updated_at DESC`;
      const rows = await query<any>(sql, [ctx.profileId]);
      return {
        automations: rows.map((r) => ({
          ...r,
          is_active: Number(r.is_active) === 1,
          trigger_config: redactTriggerConfig(r.trigger_config),
        })),
        total: rows.length,
      };
    },
  },
  {
    name: 'automation_get',
    domain: 'automation',
    description:
      'Fetch full details and parsed flow_steps for one Cloud Automation by id. Redacts webhook secrets.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation agent id (e.g. auto_...)' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const rows = await query<any>(
        `SELECT id, profile_id, name, description, role, domain, mode, approval_mode, flow_steps,
                trigger_type, schedule_cron, schedule_tz, trigger_config, is_active, total_runs,
                total_tokens, total_cost, last_run_at, next_run_at, created_at, updated_at
         FROM agents
         WHERE id = ? AND profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0 LIMIT 1`,
        [id, ctx.profileId],
      );
      const row = rows[0];
      if (!row) throw new Error(`Automation '${id}' not found`);
      let parsedSteps: any = null;
      if (row.flow_steps) {
        try {
          parsedSteps = JSON.parse(row.flow_steps);
        } catch {
          parsedSteps = row.flow_steps;
        }
      }
      return {
        ...row,
        is_active: Number(row.is_active) === 1,
        flow_steps: parsedSteps,
        trigger_config: redactTriggerConfig(row.trigger_config),
      };
    },
  },
  {
    name: 'automation_runs',
    domain: 'automation',
    description:
      'List recent execution runs and step logs from agent_tasks for a Cloud Automation (or all automations).',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Optional automation id filter.' },
        limit: { type: 'number', description: 'Max rows to return (default 20, max 100).' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const limit = Math.min(Math.max(Number(args.limit || 20), 1), 100);
      const agentId = args.agent_id ? String(args.agent_id).trim() : null;
      const rows = await query<any>(
        `SELECT id, agent_id, workflow_instance_id, title, status, task_type, output, error,
                tokens_in, tokens_out, cost, started_at, completed_at, created_at
         FROM agent_tasks
         WHERE profile_id = ?
           AND task_type IN ('automation', 'automation_approval')
           AND (? IS NULL OR agent_id = ?)
         ORDER BY created_at DESC LIMIT ?`,
        [ctx.profileId, agentId, agentId, limit],
      );
      return { runs: rows, total: rows.length };
    },
  },
  {
    name: 'automation_create',
    domain: 'automation',
    description:
      'Create a new Cloud Automation draft (ALWAYS created inactive is_active=0 for human review & activation in the BusinessKit app). For recurring or scheduled work, call automation_create; do not schedule this yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Human-readable automation name' },
        description: { type: 'string', description: 'Summary of what the automation does' },
        domain: { type: 'string', description: 'crm | shop | inbox | content | general' },
        trigger_type: { type: 'string', enum: ['manual', 'cron', 'schedule', 'event'] },
        schedule_cron: { type: 'string', description: '5-field cron expression when trigger_type is cron' },
        schedule_tz: { type: 'string', description: 'IANA timezone (defaults to profile settings.timezone)' },
        trigger_config: { type: 'object', description: 'Optional event metadata, e.g. {"event":"invoice_created"}' },
        approval_mode: { type: 'string', enum: ['ask', 'always_ask', 'auto'] },
        flow_steps: {
          type: 'array',
          description: 'Ordered steps ({id, type: "action"|"ai"|"filter"|"delay"|"approval_gate"|"branch", ...})',
          items: { type: 'object' },
        },
        idempotency_key: { type: 'string', description: 'Optional dedupe key / automation suffix' },
      },
      required: ['name', 'flow_steps'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required');
      const steps = validateFlowSteps(args.flow_steps);
      const triggerType = normalizeTriggerType(args.trigger_type);
      const approvalMode = normalizeApprovalMode(args.approval_mode);
      const tz =
        String(args.schedule_tz || '').trim() || (await resolveProfileTimezone(ctx.profileId));
      const triggerCfg = sanitizeTriggerConfigInput(args.trigger_config);
      const scheduleCron = args.schedule_cron ? String(args.schedule_cron).trim() : null;

      if (args.idempotency_key) {
        const existing = await query<{ id: string }>(
          `SELECT id FROM agents WHERE profile_id = ? AND name = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0 LIMIT 1`,
          [ctx.profileId, name],
        );
        if (existing[0]) {
          return {
            id: existing[0].id,
            status: 'paused_awaiting_review',
            is_active: 0,
            deduped: true,
          };
        }
      }

      const id = generateId('auto');
      const now = nowTs();
      await execute(
        `INSERT INTO agents
           (id, profile_id, name, description, role, domain, mode, provider, model, allowed_tools,
            approval_mode, max_steps, handoff_targets, flow_steps, trigger_type, schedule_cron,
            schedule_tz, trigger_config, is_active, is_archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Automation', ?, 'chat', 'openrouter', 'google/gemini-3.5-flash-lite', '[]',
                 ?, 8, '[]', ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        [
          id,
          ctx.profileId,
          name,
          args.description ? String(args.description) : null,
          String(args.domain || 'general'),
          approvalMode,
          JSON.stringify(steps),
          triggerType,
          scheduleCron,
          tz,
          triggerCfg,
          now,
          now,
        ],
      );

      return {
        id,
        name,
        trigger_type: triggerType,
        schedule_tz: tz,
        is_active: 0,
        status: 'paused_awaiting_review',
        message: 'Created paused automation. Review steps and tap Activate in BusinessKit.',
      };
    },
  },
  {
    name: 'automation_update',
    domain: 'automation',
    description:
      'Update an inactive/paused Cloud Automation draft only (`is_active = 0`). Cannot modify active automations, activate them, or touch webhook tokens.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation id' },
        name: { type: 'string' },
        description: { type: 'string' },
        trigger_type: { type: 'string', enum: ['manual', 'cron', 'schedule', 'event'] },
        schedule_cron: { type: 'string' },
        schedule_tz: { type: 'string' },
        trigger_config: { type: 'object' },
        approval_mode: { type: 'string', enum: ['ask', 'always_ask', 'auto'] },
        flow_steps: { type: 'array', items: { type: 'object' } },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const existing = await query<{ is_active: number }>(
        `SELECT is_active FROM agents WHERE id = ? AND profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0 LIMIT 1`,
        [id, ctx.profileId],
      );
      if (!existing[0]) throw new Error(`Automation '${id}' not found`);
      if (Number(existing[0].is_active) === 1) {
        throw new Error(
          'Cannot edit an active automation. Pause it in BusinessKit first before updating.',
        );
      }

      const flowStepsJson = args.flow_steps
        ? JSON.stringify(validateFlowSteps(args.flow_steps))
        : null;
      const trigType = args.trigger_type ? normalizeTriggerType(args.trigger_type) : null;
      const approvalMode = args.approval_mode ? normalizeApprovalMode(args.approval_mode) : null;
      const trigCfg =
        args.trigger_config !== undefined ? sanitizeTriggerConfigInput(args.trigger_config) : null;

      await execute(
        `UPDATE agents SET
           name = COALESCE(?, name),
           description = COALESCE(?, description),
           flow_steps = COALESCE(?, flow_steps),
           trigger_type = COALESCE(?, trigger_type),
           schedule_cron = COALESCE(?, schedule_cron),
           schedule_tz = COALESCE(?, schedule_tz),
           trigger_config = COALESCE(?, trigger_config),
           approval_mode = COALESCE(?, approval_mode),
           is_active = 0,
           is_published = 0,
           updated_at = ?
         WHERE id = ? AND profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_active = 0`,
        [
          args.name ? String(args.name).trim() : null,
          args.description !== undefined ? String(args.description) : null,
          flowStepsJson,
          trigType,
          args.schedule_cron !== undefined ? String(args.schedule_cron) : null,
          args.schedule_tz !== undefined ? String(args.schedule_tz) : null,
          trigCfg,
          approvalMode,
          nowTs(),
          id,
          ctx.profileId,
        ],
      );

      return { ok: true, id, is_active: 0, status: 'paused_awaiting_review' };
    },
  },
  {
    name: 'automation_run_now',
    domain: 'automation',
    description:
      'Queue a manual test run (`manual-<uuid>`) for an automation. Rate-capped at 30 runs/hour per automation. Send-class steps still pause at approval gates.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation id' },
        trigger_payload: { type: 'object', description: 'Optional test trigger payload' },
      },
      required: ['id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const id = String(args.id || '').trim();
      if (!id) throw new Error('id is required');
      const rows = await query<{ name: string; mode: string }>(
        `SELECT name, mode FROM agents WHERE id = ? AND profile_id = ? AND COALESCE(is_bot, 0) = 0 AND is_archived = 0 LIMIT 1`,
        [id, ctx.profileId],
      );
      if (!rows[0]) throw new Error(`Automation '${id}' not found`);
      if (String(rows[0].mode || '') === 'cli') {
        throw new Error('CLI agents cannot run on Cloudflare Cloud Workers');
      }

      const oneHourAgo = nowTs() - 3600;
      const countRows = await query<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM agent_tasks
         WHERE profile_id = ? AND agent_id = ? AND id LIKE 'manual-%' AND created_at >= ?`,
        [ctx.profileId, id, oneHourAgo],
      );
      const cnt = Number(countRows[0]?.cnt || 0);
      if (cnt >= 30) {
        throw new Error('Rate limit reached: max 30 manual runs per hour per automation');
      }

      const taskId = `manual-${crypto.randomUUID()}`;
      const now = nowTs();
      const trigObj =
        args.trigger_payload && typeof args.trigger_payload === 'object'
          ? args.trigger_payload
          : { kind: 'manual', source: 'mcp_run_now' };

      await execute(
        `INSERT INTO agent_tasks
           (id, agent_id, profile_id, workflow_instance_id, wait_event_type, title, input,
            status, task_type, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'human-approval', ?, ?, 'pending', 'automation', ?, ?, ?)`,
        [taskId, id, ctx.profileId, taskId, rows[0].name || 'Manual Run', JSON.stringify(trigObj), taskId, now, now],
      );

      return {
        ok: true,
        task_id: taskId,
        agent_id: id,
        status: 'pending',
        message: 'Manual run claimed in agent_tasks (if using remote /mcp or app, workflow dispatch runs immediately).',
      };
    },
  },
];
