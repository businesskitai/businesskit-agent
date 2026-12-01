---
id: "cmd_social_reply"
name: "Draft Social Reply"
slash: "/social-reply"
description: "Draft a grounded social reply for a DM, comment, or Google Business review"
domain_tags: ["social"]
required_tools: ["social_tool_get_conversation", "crm_get_contact", "social_tool_save_reply_draft"]
---

# Draft Social Reply (`/social-reply`)

Read the conversation via `social_tool_get_conversation` and linked CRM record (`crm_get_contact` if linked), then save a helpful, concise pending reply draft via `social_tool_save_reply_draft`. Never send live without human approval.
