---
id: "cmd_automation_runs"
name: "Automation Run Logs"
slash: "/automation-runs"
description: "Inspect recent automation run history, step logs, approvals, and cost"
domain_tags: ["automation"]
required_tools: ["automation_list", "automation_get", "automation_runs"]
---

# Automation Run Logs (`/automation-runs`)

Call `automation_runs` (and `automation_get` if needed) to summarize recent statuses (`completed`, `awaiting_approval`, `failed`, `rejected`), per-step timings/summaries, token counts, costs, and any `auto_paused:` errors.
