# Email Deliverability, Domain Setup & Reply Handling SOP

Operational playbook for BusinessKit Inbox & Outbound Agents, mapped to BusinessKit's built-in DNS, warmup, blocklist, CRM, and Reply Zero tools.

---

## 1. Domain & DNS Setup (SOP-01)

1. **Isolate Cold Outreach from Primary Brand Domain**: Never launch high-volume cold outreach from a primary corporate domain; use dedicated sending domains/subdomains so reputation stays isolated.
2. **Publish Exactly One SPF Record**: Only one `v=spf1` TXT record may exist per domain (for Cloudflare hosted email: `v=spf1 include:_spf.mx.cloudflare.net ~all`). Duplicate SPF records break authentication.
3. **Verify DKIM & DMARC Before Sending**:
   - Confirm active DKIM (`cf2024-1._domainkey.<domain>` for Cloudflare Email Sending or provider selector) and DMARC (`_dmarc.<domain>` starting at `v=DMARC1; p=none; rua=mailto:dmarc@<domain>`).
   - Never send bulk campaigns with failing SPF, DKIM, or DMARC.
4. **Mailbox Cap & Redirects**: Keep at most ~3 active mailboxes per domain, and ensure custom domains resolve/redirect cleanly to a live website rather than a dead page.
5. **14-Day Warmup Ramp**: Respect `inbox_mailboxes.warmup_day` / `daily_send_cap` (`inbox_tick_warmup`). Never jump from 0 to high volume on day one.

---

## 2. Deliverability / Spam Recovery (SOP-02)

When a domain shows delivery issues, bounces, or spam placement:
1. **Pause Outbound Immediately**: Stop scheduled sends (`inbox_tool_schedule_send` / disable automated outbound on that mailbox) before troubleshooting.
2. **Test Across Multiple Providers**: Verify inbox vs spam placement on both Gmail and Outlook, not a single test inbox.
3. **Audit DNS & Raw Headers**: Check live SPF, DKIM, and DMARC pass status and confirm clean DNS without conflicting SPF/CNAME/MX records.
4. **Check Bounce & Complaint Thresholds**: Keep campaign bounces `< 2%` and spam complaints `< 0.3%`. If a contact list caused bounces, clean the list before resuming.
5. **Strip Risky Copy & Ramp Slowly**: Remove tracking pixels, excess links, and heavy HTML; resume at `10–15` emails/mailbox/day while keeping warmup signals healthy.

---

## 3. List Hygiene & Pre-Send Checks (SOP-03)

Before drafting/scheduling outreach to a batch:
1. **Exclude Existing Customers, Open Deals & Opt-Outs**: Never cold-email active CRM customers/deals or addresses present in `inbox_address_rules` (`action='block'`).
2. **Strip Role & Risky Addresses**: Avoid generic role addresses (`info@`, `sales@`, `support@`, `admin@`) and unverified catch-alls unless explicitly isolated.
3. **Normalize Personalization**: Verify first names and clean legal suffixes (`Inc`, `LLC`, ALL CAPS) out of company names before rendering templates; never allow unresolved `{{...}}` placeholders.
4. **Compliance (GDPR / CASL / CAN-SPAM)**: Confirm opt-out instructions are present and respect regional consent restrictions (e.g. EU, UK, Canada).

---

## 4. Outbound Guardrails (SOP-04)

- Send only from warmed mailboxes within daily send caps (`<= 30/day` per outreach mailbox).
- Match recipient business hours when scheduling via `inbox_tool_schedule_send`.
- Stop follow-up sequences immediately once a recipient replies.
- Require explicit human review (`awaiting_approval`) unless mailbox is explicitly configured for `purpose='agent'`, `agent_access='send_auto'`, and `outbound_policy='allowlist'`.

---

## 5. Reply Handling & Handoff Rules (SOP-05)

1. **Classify Every Reply**: Tag/categorize accurately (`inbox_tool_set_category` / labels / CRM tags):
   - **Interested**: Positive intent ready for sales handoff (`inbox_tool_set_state` → `needs_reply`).
   - **Not interested**: Polite decline (`inbox_tool_set_state` → `done`, stop follow-ups).
   - **Out of office**: Extract return date, snooze/reschedule follow-up (`inbox_tool_snooze` / `inbox_tool_schedule_send`) for after their return.
   - **Unsubscribe / Hostile**: Immediately block further outbound with `inbox_tool_add_address_rule` (`direction='out'`, `action='block'`) and stop follow-ups.
2. **Always Reply in the Same Thread from the Same Mailbox**: Keep `thread_id` and `mailbox_id` intact via `inbox_tool_draft_reply` so full conversation context stays together.
3. **Link & Log Contacts in CRM**: Attach/create CRM contacts (`inbox_tool_link_entity`, `contact_create`) and summarize context (`inbox_tool_save_summary`), including `"talk to X"` referrals as new CRM leads linked to the source thread.
4. **Never Commit Pricing or Contractual Terms Unapproved**: Draft replies for human approval (`inbox_tool_draft_reply` + `inbox_tool_propose_send`) rather than making binding commitments autonomously.
