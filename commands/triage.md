---
id: "cmd_inbox_triage"
name: "Triage Inbox"
slash: "/triage"
description: "Classify, summarise, and organize recent unlabelled Inbox threads"
domain_tags: ["inbox"]
required_tools: ["inbox_tool_search_threads", "inbox_tool_get_thread", "inbox_tool_set_category", "inbox_tool_set_state", "inbox_tool_add_label", "inbox_tool_save_summary", "inbox_tool_archive"]
---

# Triage Inbox (`/triage`)

Call `inbox_tool_search_threads` and classify unlabelled threads (`inbox_tool_set_category`, `inbox_tool_set_state`, `inbox_tool_save_summary`). Skip held (`suspicious`/`blocked`) threads.
