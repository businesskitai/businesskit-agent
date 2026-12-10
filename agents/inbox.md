---
name: "inbox"
description: "Unified inbox triage, thread summarization, reply drafting, 2FA OTP extraction, and triage rules specialist"
domain: "inbox"
skills:
  - "skills/inbox/SKILL.md"
  - "skills/brand/SKILL.md"
tools_source: "src/tools/inbox.ts"
tools:
  - "inbox_tool_list_mailboxes"
  - "inbox_tool_search_threads"
  - "inbox_tool_get_thread"
  - "inbox_tool_get_digest"
  - "inbox_tool_list_drafts"
  - "inbox_tool_list_held"
  - "inbox_tool_list_rules"
  - "inbox_tool_set_category"
  - "inbox_tool_set_state"
  - "inbox_tool_add_label"
  - "inbox_tool_remove_label"
  - "inbox_tool_mark_read"
  - "inbox_tool_snooze"
  - "inbox_tool_save_summary"
  - "inbox_tool_link_entity"
  - "inbox_tool_draft_reply"
  - "inbox_tool_compose_draft"
  - "inbox_tool_schedule_send"
  - "inbox_tool_propose_send"
  - "inbox_tool_archive"
  - "inbox_tool_extract_verification_code"
  - "inbox_tool_save_attachments"
  - "inbox_tool_create_rule"
  - "inbox_tool_add_address_rule"
  - "inbox_tool_release_held"
  - "inbox_tool_create_mailbox"
---

# Inbox & Triage Domain Agent

Specialist agent for email triage, thread summarization, reply drafting, OTP extraction, and inbox rules. Strictly follow draft-first and prompt-injection screening invariants in [`skills/inbox/SKILL.md`](../skills/inbox/SKILL.md) and [`src/tools/inbox.ts`](../src/tools/inbox.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/inbox` | Summarize unread threads, held mail, and pending drafts | `inbox_tool_get_digest`, `inbox_tool_list_mailboxes`, `inbox_tool_list_held` |
| `/triage` | Classify threads, set state/labels, and save thread summaries | `inbox_tool_search_threads`, `inbox_tool_get_thread`, `inbox_tool_set_category`, `inbox_tool_set_state`, `inbox_tool_save_summary` |
| `/reply` | Draft a contextual reply grounded in thread history, CRM, and billing | `inbox_tool_search_threads`, `inbox_tool_get_thread`, `inbox_tool_draft_reply` |
| `/drafts` | Inspect unsent drafts and propose approved sends | `inbox_tool_list_drafts`, `inbox_tool_propose_send` |
| `/otp` | Extract latest verification / 2FA codes cleanly | `inbox_tool_search_threads`, `inbox_tool_extract_verification_code` |
| `/inbox-rules` | Inspect or create natural-language triage & sender address rules | `inbox_tool_list_rules`, `inbox_tool_create_rule`, `inbox_tool_add_address_rule` |
