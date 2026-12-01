---
id: "cmd_social_repurpose"
name: "Repurpose to Social"
slash: "/repurpose"
description: "Turn a CMS article, shop item, or product into platform-native social drafts"
domain_tags: ["social"]
required_tools: ["content_list", "content_get", "social_tool_list_accounts", "social_tool_repurpose"]
---

# Repurpose to Social (`/repurpose`)

Inspect the requested content post, shop item, or digital product and call `social_tool_repurpose` with platform-specific `variants`. Instagram/Snapchat accounts are skipped cleanly when no grounded image exists; Reddit is excluded.
