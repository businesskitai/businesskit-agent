---
id: "cmd_crm_pipeline"
name: "CRM Pipeline Review"
slash: "/pipeline"
description: "Inspect deals, pipeline stages, and propose stage updates"
domain_tags: ["crm"]
required_tools: ["crm_list_deals", "crm_get_deal", "crm_list_stages", "crm_update_deal_stage"]
---

# CRM Pipeline (`/pipeline`)

List configured stages (`crm_list_stages`) and open deals (`crm_list_deals`).
Stage changes use `crm_update_deal_stage` to queue human approval.
