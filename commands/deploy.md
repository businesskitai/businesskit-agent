---
id: "cmd_deploy_site"
name: "Deploy Website"
slash: "/deploy"
description: "Check Cloudflare connection and deploy or redeploy your website"
domain_tags: ["system"]
required_tools: ["system_get_deploy_status", "system_deploy_site"]
---

# Deploy Website (`/deploy`)

Check Cloudflare connection and deployment status, then deploy or redeploy the active profile's website & Worker.

## Available Tools
- `system_get_deploy_status()`: Checks Cloudflare credentials, current deployment URL, version, and plan eligibility.
- `system_deploy_site(args)`: Triggers the Cloudflare deployment pipeline.

## Execution Protocol

### Step 1: Check Deploy Status
Call `system_get_deploy_status({})`.

### Step 2: Deploy When Ready
If `upgrade_required` is true or `cloudflare_connected` is false (and not attached to a shared worker), tell the user what needs to be configured. Otherwise, when the user asked to deploy, call `system_deploy_site({})` and share the live URL and deployed version.
