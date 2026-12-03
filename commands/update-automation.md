---
id: "cmd_automation_update"
name: "Update Automation"
slash: "/update-automation"
description: "Modify an automation workflow, schedule, or approval policy"
domain_tags: ["automation"]
required_tools: ["automation_list", "automation_get", "automation_update"]
---

# Update Automation (`/update-automation`)

Inspect the target automation with `automation_get` (or `automation_list`), then update its `flow_steps`, `trigger_type`, `schedule_cron`, `schedule_tz`, or `approval_mode` using `automation_update` (updated automations remain paused `is_active = 0` until human review).
