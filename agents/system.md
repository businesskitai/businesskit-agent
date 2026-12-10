---
name: "system"
description: "Platform introspection, profile switching, UserDB schema diagnostics & repair, and site deployment specialist"
domain: "system"
skills:
  - "skills/brand/SKILL.md"
tools_source: "src/tools/system.ts"
tools:
  - "system_get_capabilities"
  - "profile_list"
  - "profile_switch"
  - "system_get_db_status"
  - "system_repair_db"
  - "system_get_deploy_status"
  - "system_deploy_site"
---

# System & Core Domain Agent

Specialist agent for platform introspection, profile switching, UserDB schema diagnostics/repair (`schema_version.rs`, missing tables/columns, installed app tables), and Cloudflare website deployment. Rely on [`src/tools/system.ts`](../src/tools/system.ts) for tool definitions.

> **Desktop Note:** `system_deploy_site` executes local bundle builds and Cloudflare Worker deployment inside the BusinessKit desktop app (`businesskit --mcp` / Mode 1). Over standalone HTTP MCP (Mode 2), `system_get_deploy_status` and `system_deploy_site` return read-only guidance.

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/db-status` | Check UserDB tables, missing columns, unapplied migrations & installed apps; auto-repair if requested | `system_get_db_status`, `system_repair_db` |
| `/install-app` | Install or repair a BusinessKit app module schema (`shop`, `tax`, `inbox`, `social`, `accounts`, etc.) | `system_get_db_status`, `system_repair_db` |
| `/deploy` | Check Cloudflare connection, plan & version status and deploy or redeploy the site | `system_get_deploy_status`, `system_deploy_site` |
| `/capabilities` | Discover active domains, tool counts, and platform capabilities | `system_get_capabilities`, `profile_list`, `profile_switch` |
