// src/tools/system.ts
// Platform Introspection & Profile Management MCP Tools

import { getActiveProfileId, setActiveProfileId, query, isDbConfigured } from '../db.js';
import { getAllToolDefinitions } from './index.js';
import type { ToolDefinition, ToolContext } from './types.js';

export const systemTools: ToolDefinition[] = [
  {
    name: 'system_get_capabilities',
    domain: 'system',
    description:
      'Discover all available BusinessKit platform capabilities, domains, tool counts, and features. Call when the user asks what abilities, tools, or domains exist.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: "Optional domain filter (e.g. 'shop', 'crm', 'content', 'pages', 'domains')" },
      },
    },
    handler: async (args: Record<string, any>, _ctx: ToolContext) => {
      const filter = args.domain?.toLowerCase()?.trim();
      const domains = [
        { name: 'shop', description: 'Shop, inventory restock, purchase invoices, billing, and stock ledger' },
        { name: 'crm', description: 'Customer relationship management, leads, contacts, and outreach' },
        {
          name: 'content',
          description: 'Multi-hub CMS content publishing (blog, docs, guides, notes, newsletter) with rich HTML',
        },
        { name: 'pages', description: 'Website pages, landing pages, site content, and publishing' },
        { name: 'forms', description: 'Forms builder, questions, submissions, funnel & question analytics, and CRM lead sync' },
        { name: 'domains', description: 'Domain portfolio management, RDAP status, expiry tracking, and renewal reminders' },
        { name: 'inbox', description: 'Unified inbox — thread triage, labelling, reply drafting, scheduling, and archiving' },
        { name: 'social', description: 'Social media accounts, content repurposing, draft composer, inbox conversations, and analytics' },
        { name: 'agents', description: 'AI Agents, custom bots (@slug), custom /slash commands, and agent spend/token cost analytics' },
        { name: 'automation', description: 'Cloud automations — draft/inspect workflows, check run logs, and queue test runs' },
        { name: 'artifacts', description: 'Artifacts studio — create, edit, render, and publish interactive slides, reports, and HyperFrames videos' },
        { name: 'system', description: 'Platform introspection, profile switching, and agent system utilities' },
      ];

      const matchingDomains = filter && filter !== 'all' ? domains.filter((d) => d.name === filter) : domains;

      return {
        platform: 'BusinessKit',
        architecture: 'Model Context Protocol (MCP) stdio JSON-RPC server',
        active_domains: matchingDomains,
        database_connected: isDbConfigured(),
        total_tools: getAllToolDefinitions().length,
      };
    },
  },
  {
    name: 'profile_list',
    domain: 'system',
    description: 'List all business/organization profiles available in the active database and check which one is active.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args: Record<string, any>, ctx: ToolContext) => {
      let profiles: any[] = [];
      if (isDbConfigured()) {
        try {
          profiles = await query<{ id: string; title?: string; slug?: string }>('SELECT id, title, slug FROM profiles LIMIT 50');
        } catch (err) {
          console.error('[Profile] Profiles query error:', err);
        }
      }

      return {
        active_profile: ctx.profileId,
        available_profiles: profiles.length > 0 ? profiles : [{ id: ctx.profileId, title: 'Default Business' }],
        total: profiles.length > 0 ? profiles.length : 1,
      };
    },
  },
  {
    name: 'profile_switch',
    domain: 'system',
    description:
      'Disabled in per-client clones: each businesskit-agent clone is locked to one client. Use a separate clone per client with its own PROFILE_ID in .env.',
    inputSchema: {
      type: 'object',
      properties: {
        profile_id: { type: 'string', description: 'The profile ID to switch to' },
      },
      required: ['profile_id'],
    },
    handler: async (_args: Record<string, any>, ctx: ToolContext) => {
      throw new Error(
        `profile_switch is disabled: this businesskit-agent clone is locked to one client (active: '${ctx.profileId}'). Use a separate clone per client with its own PROFILE_ID in .env.`
      );
    },
  },
  {
    name: 'system_get_db_status',
    domain: 'system',
    description:
      'Inspect active profile UserDB schema health: installed apps in profile_apps, missing tables, missing columns per table, and missing indexes/triggers/views. Call before repairing DB or when troubleshooting missing tables/columns.',
    inputSchema: {
      type: 'object',
      properties: {
        include_all: {
          type: 'boolean',
          description:
            'Set true to return full tables/indexes/triggers/views arrays instead of just missing items & counts. Defaults to false.',
        },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const includeAll = Boolean(args.include_all);
      const schemaRows = await query<{ kind: string; name: string }>(
        `SELECT 'table' AS kind, name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_bk_%'
         UNION ALL
         SELECT 'index' AS kind, name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'sqlite_autoindex_%'
         UNION ALL
         SELECT 'trigger' AS kind, name FROM sqlite_master WHERE type = 'trigger' AND name NOT LIKE 'sqlite_%'
         UNION ALL
         SELECT 'view' AS kind, name FROM sqlite_master WHERE type = 'view' AND name NOT LIKE 'sqlite_%'`
      );

      const tables: string[] = [];
      const indexes: string[] = [];
      const triggers: string[] = [];
      const views: string[] = [];
      for (const row of schemaRows) {
        if (row.kind === 'table') tables.push(row.name);
        else if (row.kind === 'index') indexes.push(row.name);
        else if (row.kind === 'trigger') triggers.push(row.name);
        else if (row.kind === 'view') views.push(row.name);
      }

      let installedApps: string[] = [];
      try {
        const appRows = await query<{ installed: string }>(
          'SELECT installed FROM profile_apps WHERE profile_id = ? LIMIT 1',
          [ctx.profileId]
        );
        if (appRows[0]?.installed) {
          const parsed = JSON.parse(appRows[0].installed);
          if (Array.isArray(parsed)) installedApps = parsed.map((s) => String(s));
        }
      } catch {
        // profile_apps may not exist yet
      }

      let columnCounts: Record<string, number> = {};
      try {
        const colRows = await query<{ tbl: string; col: string }>(
          `SELECT m.name AS tbl, p.name AS col
           FROM sqlite_master m
           JOIN pragma_table_info(m.name) p
           WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_bk_%'`
        );
        for (const r of colRows) {
          const k = String(r.tbl || '');
          if (k) columnCounts[k] = (columnCounts[k] || 0) + 1;
        }
      } catch {
        columnCounts = {};
      }

      return {
        profile_id: ctx.profileId,
        installed_apps: installedApps,
        table_count: tables.length,
        index_count: indexes.length,
        trigger_count: triggers.length,
        view_count: views.length,
        column_counts_by_table: columnCounts,
        ...(includeAll ? { tables, indexes, triggers, views } : {}),
        note: 'Full Rust schema DDL diffing & auto-provisioning run inside the BusinessKit desktop app.',
      };
    },
  },
  {
    name: 'system_repair_db',
    domain: 'system',
    description:
      "Install an app module schema (e.g. 'shop', 'tax', 'accounts', 'inbox', 'social') or repair core + all installed apps' missing tables and run additive column migrations.",
    inputSchema: {
      type: 'object',
      properties: {
        app_id: {
          type: 'string',
          description:
            "Optional app slug to install or repair (e.g. 'shop', 'tax', 'accounts', 'inbox', 'social', 'domains', 'store', 'links').",
        },
        repair_all: {
          type: 'boolean',
          description:
            'Provision core schema and all installed apps from profile_apps (defaults to true when app_id is omitted).',
        },
        run_migrations: {
          type: 'boolean',
          description: 'Run pending additive column migrations across UserDB tables (defaults to true).',
        },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const appId = typeof args.app_id === 'string' ? args.app_id.trim() : '';
      return {
        success: false,
        profile_id: ctx.profileId,
        app_id: appId || null,
        desktop_repair_required: true,
        error:
          'Full schema provisioning and additive migrations require the BusinessKit desktop app (run /db-status in the in-app Agent Chat or open Settings -> DB Status).',
      };
    },
  },
  {
    name: 'system_get_deploy_status',
    domain: 'system',
    description:
      'Check Cloudflare connection status, current deployment URL, deployed version, latest release version, and whether deployment or update is available.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args: Record<string, any>, ctx: ToolContext) => {
      let cfConnected = false;
      let cfAccountId: string | null = null;
      try {
        const rows = await query<{ extra?: string; is_active?: number }>(
          `SELECT extra, is_active FROM connections
           WHERE (profile_id = ? OR profile_id = '' OR profile_id IS NULL)
             AND LOWER(service) = 'cloudflare'
           ORDER BY updated_at DESC, created_at DESC
           LIMIT 1`,
          [ctx.profileId]
        );
        if (rows[0]) {
          cfConnected = (rows[0].is_active ?? 1) !== 0;
          cfAccountId = rows[0].extra?.trim() || null;
        }
      } catch {
        // connections table may not be provisioned yet
      }

      return {
        profile_id: ctx.profileId,
        cloudflare_connected: cfConnected,
        cf_account_id: cfAccountId,
        desktop_deploy_available: false,
        message:
          'Full deployment history and live Cloudflare Worker deployment require the BusinessKit desktop app (Settings -> Deploy or in-app Agent Chat).',
      };
    },
  },
  {
    name: 'system_deploy_site',
    domain: 'system',
    description:
      'Deploy or redeploy the active profile\'s website & unified Worker to Cloudflare using the saved Cloudflare connection. Always call system_get_deploy_status first to verify Cloudflare is connected.',
    inputSchema: {
      type: 'object',
      properties: {
        deploy_mode: {
          type: 'string',
          enum: ['isolated', 'shared_worker'],
          description:
            "Optional deploy mode ('isolated' for dedicated worker, 'shared_worker' when attaching to deployment_id).",
        },
        deployment_id: {
          type: 'string',
          description: 'Optional parent deployment ID when attaching to an existing shared worker.',
        },
      },
    },
    handler: async (_args: Record<string, any>, ctx: ToolContext) => {
      return {
        success: false,
        profile_id: ctx.profileId,
        desktop_deploy_available: false,
        error:
          'Live Cloudflare Worker deployment requires the BusinessKit desktop app (run /deploy in the in-app Agent Chat or open Settings -> Deploy).',
      };
    },
  },
];
