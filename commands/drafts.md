---
id: "cmd_inbox_drafts"
name: "Review Drafts"
slash: "/drafts"
description: "Review pending agent drafts and propose sends for Reply Zero approval"
domain_tags: ["inbox"]
required_tools: ["inbox_tool_list_drafts", "inbox_tool_propose_send"]
---

# Review Drafts (`/drafts`)

List outbound pending drafts via `inbox_tool_list_drafts` and queue Reply Zero send approvals with `inbox_tool_propose_send` when requested.
