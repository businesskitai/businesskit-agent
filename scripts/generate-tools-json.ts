// Generates canonical businesskit-agent/tools.json from the live TS registry
// so Rust (`src-tauri`) and JS (`businesskit-agent`, `businesskit-web`) can verify parity.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTools } from '../src/tools/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(__dirname, '..', 'tools.json');

const SEND_TOOLS = new Set([
  'invoice_send',
  'inbox_tool_propose_send',
  'inbox_tool_schedule_send',
  'inbox_tool_compose_draft',
  'crm_draft_payment_chase',
  'social_tool_propose_action',
  'social_tool_draft_broadcast',
  'page_publish',
  'artifact_publish',
  'system_deploy_site',
]);

const CLI_ONLY_TOOLS = new Set(['profile_list', 'profile_switch']);
const APP_AND_REPO_ONLY_TOOLS = new Set([
  'agent_bot_list',
  'agent_bot_create',
  'agent_bot_update',
  'agent_bot_group_list',
  'bot_context_get',
  'session_history_lookup',
  'bot_activity_list',
]);

function classifyRisk(name: string): 'read' | 'draft' | 'write' | 'send' {
  if (SEND_TOOLS.has(name)) return 'send';
  if (name.includes('_draft_') || name.endsWith('_draft') || name.endsWith('_drafts')) return 'draft';
  if (
    name.includes('_list') ||
    name.includes('_get') ||
    name.includes('_search') ||
    name.endsWith('_runs') ||
    name === 'system_get_capabilities' ||
    name === 'page_get_section_schema' ||
    name === 'inventory_get_levels' ||
    name === 'domain_list_expiring' ||
    name === 'content_list' ||
    name === 'content_get' ||
    name === 'page_list' ||
    name === 'component_list' ||
    name === 'component_get' ||
    name === 'artifact_list' ||
    name === 'artifact_get' ||
    name === 'profile_list' ||
    name === 'session_history_lookup' ||
    name === 'bot_activity_list' ||
    name === 'agent_bot_group_list' ||
    name === 'inbox_tool_find_thread' ||
    name === 'inbox_tool_extract_verification_code' ||
    name === 'inbox_tool_summarize_unread' ||
    name === 'inbox_tool_triage_digest' ||
    name === 'inbox_tool_check_replies' ||
    name === 'social_tool_check_engagement' ||
    name === 'social_tool_trending_topics'
  ) {
    return 'read';
  }
  return 'write';
}

const payload = {
  version: 1,
  count: allTools.length,
  cli_only_tools: [...CLI_ONLY_TOOLS],
  tools: allTools.map((t) => ({
    name: t.name,
    domain: t.domain,
    description: t.description,
    risk: classifyRisk(t.name),
    surfaces: CLI_ONLY_TOOLS.has(t.name)
      ? ['repo']
      : APP_AND_REPO_ONLY_TOOLS.has(t.name)
        ? ['app', 'repo']
        : ['app', 'repo', 'worker'],
    input_schema: t.inputSchema,
  })),
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Generated ${outPath} (${payload.count} tools)`);
