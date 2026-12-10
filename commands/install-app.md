---
id: "cmd_install_app"
name: "Install App Schema"
slash: "/install-app"
description: "Install or repair a BusinessKit app module (shop, tax, accounts, inbox, social, etc.)"
domain_tags: ["system"]
required_tools: ["system_get_db_status", "system_repair_db"]
---

# Install App Schema (`/install-app`)

Install or repair a BusinessKit app module's UserDB tables and migrations.

## Available Tools
- `system_get_db_status()`: Inspects currently installed apps and schema state.
- `system_repair_db(args)`: Installs/provisions the specified `app_id` and runs migrations.

## Execution Protocol

### Step 1: Inspect Installed Apps
Call `system_get_db_status({})`.

### Step 2: Install / Repair App
Call `system_repair_db({ "app_id": "<slug>", "run_migrations": true })` for the requested app slug.
