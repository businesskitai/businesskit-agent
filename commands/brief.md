---
id: "cmd_crm_brief"
name: "Client & Contact Brief"
slash: "/brief"
description: "Compile a concise contact brief with deals, billing, and thread history"
domain_tags: ["crm"]
required_tools: ["crm_search_contacts", "crm_get_contact", "crm_get_client_billing", "crm_add_note"]
---

# Contact Brief (`/brief <contact>`)

Fetch full context (`crm_get_contact`) and billing (`crm_get_client_billing`), then save a concise brief note via `crm_add_note` using only internal mail, notes, and billing records.
