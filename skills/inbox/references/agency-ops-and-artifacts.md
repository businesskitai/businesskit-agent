# Agency Inbox Operations, Client Reporting & Artifacts Playbook

Operating workflow for running client outreach, inbox triage, feedback tracking, and client-facing updates inside BusinessKit using **Artifacts Studio (`report` and `slides`)**, **Inbox**, **CRM**, and **Scheduled Automations**.

---

## Core Operating Rules (Mandatory)

1. **Always Read Live Sources First**: Before writing any client report, brief, or slide deck, query live data with `inbox_tool_list_mailboxes`, `inbox_tool_search_threads`, `inbox_tool_get_digest`, and CRM/Artifact tools (`artifact_list`, `artifact_get`).
2. **Never Fabricate Metrics**: Only report exact counts, reply volumes, bounce signals, warmup caps, or CRM deal updates observed in tool outputs.
3. **Publish via BusinessKit Artifacts (Reports & Slides)**: Build structured deliverables with `artifact_create` / `artifact_edit` using `type: "report"` (multi-section executive summaries, `@media print` ready) or `type: "slides"` (`1920x1080` `<section class="slide">` client decks). Load the `artifacts` skill's HTML contracts before authoring markup.
4. **Always Gate Client Delivery**: Never email or publish a client report autonomously (`artifact_publish` creates an `awaiting_approval` task; `inbox_tool_draft_reply` / `inbox_tool_compose_draft` creates a draft for human review first).

---

## 1. Client Onboarding & Briefs (SOP-06)

For each client profile (`profile_list` / `profile_switch`):
- Verify mailbox infrastructure against [`references/deliverability-and-reply-ops.md`](./deliverability-and-reply-ops.md) (SPF, DKIM, DMARC, `<= 3` mailboxes/domain, active warmup ramp).
- Create or update the client's **ICP, Offer & Campaign Brief** as an interactive `type: "report"` (or `type: "slides"` deck) artifact (`artifact_create`, `domain: "crm"` or `"inbox"`) recording:
  - Target ICP titles, company sizes, and excluded regions (EU/UK/Canada unless approved)
  - Core offer, approved messaging constraints, and no-go commitments
  - Connected mailboxes, daily send caps, and warmup status

---

## 2. Recurring Reports & Scheduled Deliverables

Run these workflows manually or via BusinessKit Automations:

| Cadence | Deliverable | Source Tools | Artifact Output |
|---|---|---|---|
| **Daily / Morning** | **Inbox Digest & Priority Queue** | `inbox_tool_get_digest`, `inbox_tool_search_threads({ state: "needs_reply" })`, `inbox_tool_list_held` | Action queue + `report` snapshot (alert on bounces > 2%, stalled client replies, or `screen_status='suspicious'`) |
| **Mid-Week** | **Campaign & Deliverability Report** | `inbox_tool_list_mailboxes`, `inbox_tool_search_threads`, warmup status | `type: "report"` flagging any mailbox near `daily_send_cap`, DNS issues, or elevated negative/bounce replies |
| **Weekly (Client-Facing)** | **Weekly Client Performance Deck / Report** | Live Inbox thread outcomes (`Interested`, `OOO`, `Unsubscribe`), CRM leads/contacts linked, campaign notes | Branded `type: "slides"` (1920x1080) or `type: "report"` saved via `artifact_create` / `artifact_edit`, queued via `artifact_publish` (`awaiting_approval`) + reply draft prepared with `inbox_tool_draft_reply` |
| **Weekly (Internal)** | **Feedback & SOP Revision Log** | `artifact_list` + `artifact_get` (reading unresolved `data-comment="..."` client/team notes) + client reply threads | Consolidated `type: "report"` listing each feedback note and concrete SOP/campaign fix; resolve `data-comment` attributes cleanly with `artifact_edit` |

---

## 3. Sharing Client Slides & Reports Safely

1. Draft the weekly client update (`type: "slides"` or `type: "report"`) with `artifact_create` (or bump an existing artifact cleanly via `artifact_get` -> `artifact_edit` with matching `base_rev`).
2. Queue publication for human approval with `artifact_publish` (once approved, clients can view the published URL and pin section/slide `data-comment` feedback directly on the Artifact).
3. Draft the client cover email in the active client thread with `inbox_tool_draft_reply` — keep replies in the same client thread and wait for human approval before sending.
