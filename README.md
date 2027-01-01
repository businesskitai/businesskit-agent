# BusinessKit MCP Server & Agent Kit

The official **Model Context Protocol (MCP)** server and autonomous agent toolbelt for **BusinessKit**. Operate, manage, and automate your business from any MCP-compatible AI client—including **Claude Desktop**, **Claude Code**, **Cursor**, **Antigravity**, **OpenAI Codex**, **VS Code**, and **Glama**.

[![npm version](https://img.shields.io/npm/v/@businesskit/agent.svg)](https://www.npmjs.com/package/@businesskit/agent)
[![MCP Compatible](https://img.shields.io/badge/MCP-2024--11--05-blue.svg)](https://modelcontextprotocol.io)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## Two Connection Modes

### Mode 1: With BusinessKit App (macOS, Windows, Linux) — Zero Config
If the BusinessKit desktop app is installed on your machine, **you do not need a `.env` file**. Run the universal setup:

```bash
npx @businesskit/agent setup <profile_id>
# or: npm run setup -- <profile_id>
# (if exactly 1 profile exists on the machine, <profile_id> can be omitted)
```

The setup wizard locates the installed app binary and writes MCP configs locked to **one** client via `--mcp --profile <profile_id>` (one clone = one client; `--all` is disabled).

---

### Mode 2: Standalone / Cloud / Headless (No Desktop App)
> **Recommended for desktop users:** Use **Mode 1 (`npx @businesskit/agent setup`)** whenever the BusinessKit desktop app is installed. Mode 1 uses your local encrypted desktop credentials (no plaintext `TURSO_AUTH_TOKEN` in `.env` or IDE MCP JSON files) and supports desktop-native operations like building/deploying your site to Cloudflare (`system_deploy_site`). Reserve Mode 2 for headless servers, Docker, CI, cloud MCP hosts, or read-only token setups (`TURSO_READ_ONLY_TOKEN`).
>
> **Security warning (Mode 2 write token):** A coding agent with shell access that can read `TURSO_AUTH_TOKEN` from `.env` or an IDE MCP config can call Turso directly and **bypass every approval gate, `WRITE_TOOLS` check, and `PROFILE_ID` lock**. Only use a Mode 2 write token inside a sandbox where the agent cannot read `.env` or reach Turso directly; otherwise use Mode 1 (no token on disk) or `TURSO_READ_ONLY_TOKEN`.
>
> **Antigravity (`agy`) global config limit:** `agy` stores MCP configuration globally in `~/.gemini/config/mcp_config.json` (no per-workspace scope). The desktop app guards and re-registers `businesskit` per active profile for app-launched `agy` chats and PTY terminals, **but an IDE or external `agy` session outside the app follows whichever client registered last.**

Run anywhere Node.js is available (remote server, VPS, Glama, Docker, or machine without the desktop app):

1. **Configure `.env`** (see [`.env.example`](./.env.example)):
   ```env
   TURSO_DATABASE_URL=libsql://your-database.turso.io
   TURSO_AUTH_TOKEN=your-turso-auth-token
   PROFILE_ID=your-profile-id
   ```

2. **Read-Only Mode Option**:
   To grant your AI agent safe read-only access (query inventory, check stock, inspect pages, and read CMS content without permitting writes), supply a read-only token instead:
   ```env
   TURSO_DATABASE_URL=libsql://your-database.turso.io
   TURSO_READ_ONLY_TOKEN=your-read-only-token
   PROFILE_ID=your-profile-id
   ```

> **Note**: Tool discovery (`initialize` and `tools/list`) succeeds out-of-the-box even before `.env` is configured, allowing MCP registries (Glama, Smithery) and IDE clients to inspect schemas immediately.

---

## MCP Client Configuration

#### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "businesskit": {
      "command": "npx",
      "args": ["-y", "@businesskit/agent", "--profile", "your-profile-id"],
      "env": {
        "TURSO_DATABASE_URL": "libsql://your-database.turso.io",
        "TURSO_AUTH_TOKEN": "your-turso-auth-token",
        "PROFILE_ID": "your-profile-id"
      }
    }
  }
}
```

#### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "businesskit": {
      "command": "npx",
      "args": ["-y", "@businesskit/agent", "--profile", "your-profile-id"],
      "env": {
        "TURSO_DATABASE_URL": "libsql://your-database.turso.io",
        "TURSO_AUTH_TOKEN": "your-turso-auth-token",
        "PROFILE_ID": "your-profile-id"
      }
    }
  }
}
```

#### Claude Code
```bash
claude mcp add businesskit -- npx -y @businesskit/agent --profile your-profile-id
```

#### Antigravity / Gemini CLI (`.gemini/mcp_config.json`)
```json
{
  "mcpServers": {
    "businesskit": {
      "command": "npx",
      "args": ["-y", "@businesskit/agent", "--profile", "your-profile-id"],
      "env": {
        "TURSO_DATABASE_URL": "libsql://your-database.turso.io",
        "TURSO_AUTH_TOKEN": "your-turso-auth-token",
        "PROFILE_ID": "your-profile-id"
      }
    }
  }
}
```

---

## Documentation & References

Capabilities and workflows are organized in modular reference files:

- **Official Documentation**: [businesskit.io/docs](https://businesskit.io/docs/) — Full BusinessKit docs, guides, setup walkthroughs, and API references.
- **Agent Operating Rules & Directives**: [`AGENTS.md`](./AGENTS.md) — One-clone-per-client isolation, human-only approvals, ledger invariants, and draft-first safeguards.
- **Workflow Skills**: [`skills/`](./skills/)
  - [`skills/billing/SKILL.md`](./skills/billing/SKILL.md) — POS bills, B2B invoices, and payment tracking.
  - [`skills/inventory/SKILL.md`](./skills/inventory/SKILL.md) — Stock levels, purchase invoices, and price lists.
  - [`skills/cms/SKILL.md`](./skills/cms/SKILL.md) — Multi-hub CMS publishing (Blog, Newsletter, Guides, Notes).
  - [`skills/pages/SKILL.md`](./skills/pages/SKILL.md) — Visual site builder, section schemas, and custom components.
  - [`skills/forms/SKILL.md`](./skills/forms/SKILL.md) — Form builder, submissions, analytics, and CRM lead sync.
  - [`skills/artifacts/SKILL.md`](./skills/artifacts/SKILL.md) — Self-contained HTML reports, 1920x1080 slide decks, social carousels, and HyperFrames videos.
  - [`skills/crm/SKILL.md`](./skills/crm/SKILL.md) — Contact cards, lead tracking, and tags.
  - [`skills/inbox/SKILL.md`](./skills/inbox/SKILL.md) — Thread triage, 2FA OTP code extraction, and reply drafting.
  - [`skills/domains/SKILL.md`](./skills/domains/SKILL.md) — Expiry horizons and renewal reminders.
- **Domain Agents**: [`agents/`](./agents/) — One specialist agent reference per domain (`agents/<domain>.md`) listing all related `/slash` commands while relying on [`skills/`](./skills/) and [`src/tools/`](./src/tools/).
- **Universal Slash Commands**: [`commands/`](./commands/) — Ready-to-run command prompts (`/create-new-bill`, `/write-docs`, `/create-page`, `/db-status`, `/deploy`, etc.).
- **MCP Server Source**: [`src/server.ts`](./src/server.ts) and [`src/tools/`](./src/tools/) — Typed tool implementations and schemas.

- If you have a big idea you'd like us to consider, feel free to [open a discussion](https://github.com/businesskitai/businesskit-agent/discussions) about it.

---

## Updating

Update the local agent workspace to the latest release while keeping your custom `context/`, `memory/`, and custom skills intact:

```bash
npx @businesskit/agent update
# or inside agent chat:
/update-agent
```

---

## License

[MIT](LICENSE) © BusinessKit AI
