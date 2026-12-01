---
id: "cmd_social_post"
name: "Draft Social Post"
slash: "/post"
description: "Draft a brand-voiced post or cross-platform post group (pending approval)"
domain_tags: ["social"]
required_tools: ["social_tool_list_accounts", "social_tool_create_post_draft"]
---

# Draft Social Post (`/post`)

Call `social_tool_list_accounts` first (exclude Reddit; verify media for Instagram/Snapchat), craft platform-native copy within weighted character limits, and save via `social_tool_create_post_draft` (`approval_status='pending'`). Never live-publish automatically.
