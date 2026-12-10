---
name: "automation"
description: "Cloud automations, schedules, workflows, and run-log inspection specialist"
domain: "automation"
skills:
  - "skills/agents/SKILL.md"
tools_source: "src/tools/automations.ts"
tools:
  - "automation_list"
  - "automation_get"
  - "automation_runs"
  - "automation_create"
  - "automation_update"
  - "automation_run_now"
  - "system_get_capabilities"
---

# Automations Domain Agent

Specialist agent for designing, inspecting, updating, and test-running BusinessKit cloud workflows and scheduled AI loops. Rely on [`src/tools/automations.ts`](../src/tools/automations.ts) for step schemas, cron scheduling, and safety invariants (new automations start inactive by default).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/automations` | List cloud automations, schedules, statuses, and recent runs | `automation_list` |
| `/create-automation` | Draft an inactive cloud workflow or AI loop from a prompt | `automation_create`, `system_get_capabilities` |
| `/update-automation` | Modify workflow steps, cron schedule, or approval policy safely | `automation_list`, `automation_get`, `automation_update` |
| `/test-automation` | Queue an immediate test run and inspect execution output | `automation_list`, `automation_run_now`, `automation_runs` |
| `/automation-runs` | Inspect recent runs, approval states, errors, and token cost | `automation_list`, `automation_get`, `automation_runs` |
