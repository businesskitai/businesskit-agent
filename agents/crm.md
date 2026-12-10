---
name: "crm"
description: "CRM & Revenue specialist for contacts, deals, pipeline stages, tasks, briefs, and invoice chasing"
domain: "crm"
skills:
  - "skills/crm/SKILL.md"
  - "skills/brand/SKILL.md"
tools_source: "src/tools/crm.ts"
tools:
  - "contact_create"
  - "contact_update"
  - "crm_search_contacts"
  - "crm_get_contact"
  - "crm_list_deals"
  - "crm_get_deal"
  - "crm_list_tasks"
  - "crm_list_stale"
  - "crm_get_client_billing"
  - "crm_log_activity"
  - "crm_add_note"
  - "crm_create_task"
  - "crm_add_tag"
  - "crm_create_contact_from_mail"
  - "crm_propose_deal"
  - "crm_update_deal_stage"
  - "crm_merge_contacts"
  - "crm_create_proposal_draft"
  - "crm_draft_followup"
  - "crm_draft_payment_chase"
  - "crm_list_stages"
  - "crm_set_stages"
  - "crm_create_group"
  - "crm_add_to_group"
  - "crm_create_template"
---

# CRM & Leads Domain Agent

Specialist agent for contacts, pipeline deals, follow-up tasks, client billing context, and outreach drafts. Rely on [`skills/crm/SKILL.md`](../skills/crm/SKILL.md) and [`src/tools/crm.ts`](../src/tools/crm.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/crm` | Review contacts, open deals, due follow-ups, and stale items | `crm_search_contacts`, `crm_list_deals`, `crm_list_tasks`, `crm_list_stale` |
| `/followups` | Review due/overdue tasks and draft follow-up nudges | `crm_list_tasks`, `crm_list_stale`, `crm_draft_followup` |
| `/pipeline` | Inspect active deals, stages, and propose stage updates | `crm_list_deals`, `crm_get_deal`, `crm_list_stages`, `crm_update_deal_stage` |
| `/brief` | Compile contact history & billing context and save a brief note | `crm_search_contacts`, `crm_get_contact`, `crm_get_client_billing`, `crm_add_note` |
| `/chase` | Find unpaid/overdue invoices and draft payment reminder emails | `crm_search_contacts`, `crm_get_client_billing`, `crm_draft_payment_chase` |
| `/add-contact` | Register a new client, vendor, or lead in CRM | `contact_create` |
| `/update-contact` | Update details, tags, or company metadata for an existing contact | `contact_update`, `crm_add_tag` |

Additional CRM tools available: `crm_log_activity`, `crm_create_task`, `crm_create_contact_from_mail`, `crm_propose_deal`, `crm_merge_contacts`, `crm_create_proposal_draft`, `crm_set_stages`, `crm_create_group`, `crm_add_to_group`, `crm_create_template`.
