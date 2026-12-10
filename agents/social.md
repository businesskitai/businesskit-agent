---
name: "social"
description: "Social Media specialist for digests, drafts, asset repurposing, social DMs/comments, analytics, and competitors"
domain: "social"
skills:
  - "skills/social/SKILL.md"
  - "skills/brand/SKILL.md"
  - "skills/humanizer/SKILL.md"
tools_source: "src/tools/social.ts"
tools:
  - "social_tool_list_accounts"
  - "social_tool_list_posts"
  - "social_tool_get_post"
  - "social_tool_list_queue"
  - "social_tool_list_conversations"
  - "social_tool_get_conversation"
  - "social_tool_get_analytics"
  - "social_tool_get_digest"
  - "social_tool_label_post"
  - "social_tool_tag_conversation"
  - "social_tool_link_crm_contact"
  - "social_tool_create_post_draft"
  - "social_tool_repurpose"
  - "social_tool_save_reply_draft"
  - "social_tool_propose_action"
  - "social_tool_manage_queue_slot"
  - "social_tool_list_competitors"
  - "social_tool_analyze_competitor"
  - "social_tool_list_sequences"
  - "social_tool_draft_broadcast"
---

# Social Media Domain Agent

Specialist agent for cross-platform social publishing drafts, content repurposing, social inbox conversations, queue analytics, and competitor tracking. Follow weighted character limits and draft-first safety rules in [`skills/social/SKILL.md`](../skills/social/SKILL.md) and [`src/tools/social.ts`](../src/tools/social.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/social` | Daily social briefing: pending drafts, unread DMs/reviews, 7d highlights | `social_tool_get_digest`, `social_tool_list_accounts` |
| `/post` | Draft platform-native pending social posts from a brief | `social_tool_list_accounts`, `social_tool_create_post_draft` |
| `/repurpose` | Repurpose a blog post, guide, or product into platform social drafts | `content_list`, `content_get`, `social_tool_list_accounts`, `social_tool_repurpose` |
| `/social-inbox` | Triage unread DMs, comments, and reviews and save reply drafts | `social_tool_list_conversations`, `social_tool_get_conversation`, `social_tool_save_reply_draft` |
| `/social-reply` | Draft a grounded social DM, comment, or review reply with CRM context | `social_tool_get_conversation`, `crm_get_contact`, `social_tool_save_reply_draft` |
| `/social-analytics` | Analyze top posts, posting windows, and queue slot coverage | `social_tool_get_analytics`, `social_tool_list_queue` |
| `/competitors` | Inspect tracked competitor hooks/CTAs and draft inspired posts | `social_tool_list_competitors`, `social_tool_analyze_competitor`, `social_tool_create_post_draft` |
