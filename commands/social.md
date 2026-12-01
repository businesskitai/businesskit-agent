---
id: "cmd_social_today"
name: "Social Digest"
slash: "/social"
description: "Social digest: pending drafts, unread DMs/comments/reviews, upcoming schedule, and 7d highlights"
domain_tags: ["social"]
required_tools: ["social_tool_get_digest", "social_tool_list_accounts"]
---

# Social Digest (`/social`)

Call `social_tool_get_digest` and `social_tool_list_accounts`, then summarize pending post/reply approvals, unread social DMs/comments/reviews, unhealthy tokens, and upcoming scheduled posts concisely.
