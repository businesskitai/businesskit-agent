---
id: "cmd_automation_create"
name: "Create Automation"
slash: "/create-automation"
description: "Draft a new inactive cloud automation workflow from plain English"
domain_tags: ["automation"]
required_tools: ["automation_create", "system_get_capabilities"]
---

# Create Automation (`/create-automation`)

Call `system_get_capabilities` if needed to verify valid action tool names, then call `automation_create` (`is_active = 0`) with explicit steps (`action`, `ai`, `filter`, `delay`, `approval_gate`, `branch`) or `flow_steps = null` for a bounded autonomous loop. Remind the user to review & activate the draft in BusinessKit → Automations.
