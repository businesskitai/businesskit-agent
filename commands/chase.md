---
id: "cmd_crm_chase"
name: "Chase Unpaid Invoices"
slash: "/chase"
description: "Find unpaid/overdue client invoices and save payment reminder drafts"
domain_tags: ["crm"]
required_tools: ["crm_search_contacts", "crm_get_client_billing", "crm_draft_payment_chase"]
---

# Payment Chase (`/chase <contact>`)

Inspect unpaid/overdue invoices via `crm_get_client_billing` and save a draft reminder using `crm_draft_payment_chase` (draft only, never sent).
