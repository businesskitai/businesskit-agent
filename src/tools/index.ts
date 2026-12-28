// src/tools/index.ts
// Aggregated BusinessKit MCP Tool Registry

import { shopTools } from './shop.js';
import { crmTools } from './crm.js';
import { contentTools } from './content.js';
import { pagesTools } from './pages.js';
import { formsTools } from './forms.js';
import { domainTools } from './domains.js';
import { inboxTools } from './inbox.js';
import { socialTools } from './social.js';
import { automationTools } from './automations.js';
import { artifactTools } from './artifacts.js';
import { agentTools } from './agents.js';
import { systemTools } from './system.js';
import {
  assertProfileExistsInDb,
  assertValidProfileId,
  getActiveProfileId,
  isDbConfigured,
  isDbReadOnly,
} from '../db.js';
import type { ToolDefinition, ToolContext } from './types.js';

export * from './types.js';

export const allTools: ToolDefinition[] = [
  ...shopTools,
  ...crmTools,
  ...contentTools,
  ...pagesTools,
  ...formsTools,
  ...domainTools,
  ...inboxTools,
  ...socialTools,
  ...automationTools,
  ...artifactTools,
  ...agentTools,
  ...systemTools,
];

const toolMap = new Map<string, ToolDefinition>();
for (const tool of allTools) {
  toolMap.set(tool.name, tool);
}

const WRITE_TOOLS = new Set([
  'inventory_receive_purchase_invoice',
  'product_update_pricing',
  'inventory_add_stock',
  'invoice_create',
  'invoice_send',
  'shop_create_new_bill',
  'contact_create',
  'contact_update',
  'crm_log_activity',
  'crm_add_note',
  'crm_create_task',
  'crm_add_tag',
  'crm_create_contact_from_mail',
  'crm_propose_deal',
  'crm_update_deal_stage',
  'crm_merge_contacts',
  'crm_create_proposal_draft',
  'crm_draft_followup',
  'crm_draft_payment_chase',
  'crm_set_stages',
  'crm_create_group',
  'crm_add_to_group',
  'crm_create_template',
  'blog_post_create',
  'content_update',
  'content_delete',
  'content_reorder',
  'collection_create',
  'collection_update',
  'collection_reorder',
  'collection_delete',
  'page_create',
  'page_update',
  'page_publish',
  'component_create',
  'domain_set_agent_notes',
  'inbox_tool_set_category',
  'inbox_tool_set_state',
  'inbox_tool_add_label',
  'inbox_tool_link_entity',
  'inbox_tool_draft_reply',
  'inbox_tool_schedule_send',
  'inbox_tool_archive',
  'inbox_tool_save_attachments',
  'inbox_tool_remove_label',
  'inbox_tool_mark_read',
  'inbox_tool_snooze',
  'inbox_tool_save_summary',
  'inbox_tool_compose_draft',
  'inbox_tool_propose_send',
  'inbox_tool_create_rule',
  'inbox_tool_add_address_rule',
  'inbox_tool_release_held',
  'inbox_tool_create_mailbox',
  'social_tool_label_post',
  'social_tool_tag_conversation',
  'social_tool_link_crm_contact',
  'social_tool_create_post_draft',
  'social_tool_repurpose',
  'social_tool_save_reply_draft',
  'social_tool_propose_action',
  'social_tool_manage_queue_slot',
  'social_tool_analyze_competitor',
  'social_tool_draft_broadcast',
  'automation_create',
  'automation_update',
  'automation_run_now',
  'artifact_create',
  'artifact_edit',
  'artifact_publish',
  'artifact_unpublish',
  'artifact_render',
  'agent_bot_create',
  'agent_bot_update',
  'agent_command_create',
  'agent_command_update',
  'form_create',
  'form_update',
  'form_submission_to_crm',
  'profile_switch',
  'system_repair_db',
  'system_deploy_site',
]);

export function getToolDefinition(name: string): ToolDefinition | undefined {
  return toolMap.get(name);
}

export function getAllToolDefinitions() {
  return allTools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
}

export async function dispatchTool(name: string, args: Record<string, any>): Promise<any> {
  const tool = toolMap.get(name);
  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  // Tools that don't need database connection
  const offlineTools = ['system_get_capabilities', 'page_get_section_schema'];
  if (offlineTools.includes(name)) {
    return await tool.handler(args, { profileId: 'system' });
  }

  if (!isDbConfigured()) {
    throw new Error(
      `Database connection not configured. To execute '${name}', please set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your .env file or environment variables.`
    );
  }

  // Enforce read-only token on write operations immediately
  if (WRITE_TOOLS.has(name) && isDbReadOnly()) {
    throw new Error(
      `Operation rejected: Database is connected in read-only mode (read-only token). Write tool '${name}' is disabled.`
    );
  }

  const profileId = assertValidProfileId(await getActiveProfileId(), 'profile_id');
  if (WRITE_TOOLS.has(name)) {
    await assertProfileExistsInDb(profileId);
  }
  const ctx: ToolContext = {
    profileId,
  };

  return await tool.handler(args, ctx);
}
