---
id: "cmd_inbox_rules"
name: "Inbox Rules"
slash: "/inbox-rules"
description: "Inspect or create plain-English Inbox triage and sender rules"
domain_tags: ["inbox"]
required_tools: ["inbox_tool_list_rules", "inbox_tool_create_rule", "inbox_tool_add_address_rule"]
---

# Inbox Rules (`/inbox-rules`)

Call `inbox_tool_list_rules` to review rules and address filters, or create new ones via `inbox_tool_create_rule` and `inbox_tool_add_address_rule`.
