---
id: "cmd_automation_test"
name: "Test Run Automation"
slash: "/test-automation"
description: "Queue an immediate test run and inspect workflow execution output"
domain_tags: ["automation"]
required_tools: ["automation_list", "automation_run_now", "automation_runs"]
---

# Test Run Automation (`/test-automation`)

Resolve the automation ID with `automation_list` if needed, trigger an on-demand test run using `automation_run_now`, and check `automation_runs` for status (`completed`, `awaiting_approval`, `failed`), step logs, and token usage.
