# Agents, Bots, Commands & Cost Analytics Skill

Manage custom AI bots (`@slug`), user-created `/slash` commands, and workspace AI spend & token analytics via BusinessKit's `agents` MCP domain.

## When to Use

- Creating, updating, pausing, or listing custom AI bots (`/create-bot`, `/bots`)
- Creating, updating, or listing user `/slash` commands (`/create-command`, `/commands`)
- Reporting AI spend, token usage, period trends, model/provider/tool breakdowns, or per-bot costs (`/agent-analytics`)

## Tools

| Tool | Purpose |
| :--- | :--- |
| `agent_bot_list` | List custom bots (`is_bot = 1`) with role, domain, model, `allowed_tools`, runs, tokens, and cost |
| `agent_bot_create` | Create a new custom bot with auto-deduped `@slug`, scoped tools, and approval policy |
| `agent_bot_update` | Update bot prompt, model, tools, memory, active status, or schedule by id or `@slug` |
| `agent_command_list` | List built-in and custom `/slash` commands filtered by domain |
| `agent_command_create` | Create a custom `/slash` command with prompt template and auto-resolved or explicit `required_tools` |
| `agent_command_update` | Update a user-created custom command (built-in commands are read-only) |
| `agent_analytics_get` | Inspect total cost, prompt/completion/reasoning tokens, period series (`7d`/`30d`/`12m`/`lifetime`), model/provider/tool breakdowns, per-bot spend, and recent sessions |

## Guardrails

1. Always call `system_get_capabilities` before specifying explicit tool names in `allowed_tools` or `required_tools` so only real BusinessKit tools are bound.
2. Scheduled bots (`trigger_type: "cron"`) stay unpublished (`is_published = 0`) on creation so the business owner reviews them in the Agents UI before cloud activation.
3. Built-in slash commands (`is_builtin = true`) cannot be overwritten via `agent_command_update`; create a new custom `/slash` trigger instead.
4. When summarizing cost analytics, highlight total USD cost, top models/providers, top tools, and highest-cost bots or sessions accurately from tool output.
