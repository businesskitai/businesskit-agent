---
id: "cmd_inbox_reply"
name: "Draft Reply"
slash: "/reply"
description: "Inspect a thread with CRM/billing context and save an agent draft reply"
domain_tags: ["inbox"]
required_tools: ["inbox_tool_search_threads", "inbox_tool_get_thread", "inbox_tool_draft_reply", "crm_get_contact", "crm_get_client_billing"]
---

# Draft Reply (`/reply`)

Read the thread (`inbox_tool_get_thread`) plus linked CRM/billing context, then save an agent draft using `inbox_tool_draft_reply` (`send_status='draft'`). Never send automatically.
