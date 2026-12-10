---
name: "domains"
description: "Domain portfolio, RDAP expiry horizons, and registrar renewal notes specialist"
domain: "domains"
tools_source: "src/tools/domains.ts"
tools:
  - "domain_list_expiring"
  - "domain_set_agent_notes"
---

# Domains Domain Agent

Specialist agent for monitoring domain expirations, RDAP sync state, and agent notes on registered domains. Rely on [`src/tools/domains.ts`](../src/tools/domains.ts).

## Domain Workflows & Commands

| Workflow / Trigger | Description | Primary Tools |
| :--- | :--- | :--- |
| Expiring domains check | List domains expiring within N days along with registrar & renewal links | `domain_list_expiring` |
| Save domain notes | Attach renewal reminders, DNS context, or transfer notes to a domain | `domain_set_agent_notes` |
