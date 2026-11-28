---
id: "cmd_crm_followups"
name: "Due Follow-ups & Nudges"
slash: "/followups"
description: "Review due/overdue tasks and silent leads, and save follow-up drafts"
domain_tags: ["crm"]
required_tools: ["crm_list_tasks", "crm_list_stale", "crm_draft_followup"]
---

# CRM Follow-ups (`/followups`)

Check due/overdue CRM tasks (`crm_list_tasks`) and quiet contacts (`crm_list_stale`).
Save follow-up email drafts via `crm_draft_followup` (always saved as drafts, never sent).
