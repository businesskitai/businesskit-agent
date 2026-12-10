---
id: "cmd_db_status"
name: "Check DB Status & Repair"
slash: "/db-status"
description: "Inspect tables, missing columns, and installed app schemas; repair missing tables or migrations"
domain_tags: ["system"]
required_tools: ["system_get_db_status", "system_repair_db"]
---

# Check DB Status & Repair (`/db-status`)

Inspect the active profile's UserDB schema health and automatically repair missing tables, missing columns, or missing installed app schemas.

## Available Tools
- `system_get_db_status()`: Inspects live tables, columns, indexes, triggers, views, and `profile_apps`.
- `system_repair_db(args)`: Provisions core + installed app schemas and runs additive column migrations.

## Execution Protocol

### Step 1: Inspect Schema Health
Call `system_get_db_status({})`.

### Step 2: Repair If Needed
If `missing_table_count > 0`, `missing_column_count > 0`, or `apps_missing_tables` is non-empty, call:
```json
{ "repair_all": true, "run_migrations": true }
```

### Step 3: Report Results
Summarize schema counts, any missing tables or columns detected, and what was repaired.
