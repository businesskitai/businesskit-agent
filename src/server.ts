// src/server.ts
// BusinessKit Model Context Protocol (MCP) stdio server

import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { allTools, getAllToolDefinitions, dispatchTool } from './tools/index.js';
import { isDbConfigured } from './db.js';
import { runOffDeviceInboxTick, runOffDeviceSocialTick } from './worker-tick.js';

export async function startServer(): Promise<void> {
  const server = new Server(
    {
      name: 'io.github.businesskitai/agent',
      version: '1.0.11',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // List all available tools
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: getAllToolDefinitions(),
    };
  });

  // Handle tool execution
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: args } = request.params;
    try {
      const result = await dispatchTool(name, args || {});
      return {
        content: [
          {
            type: 'text',
            text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
          },
        ],
        isError: false,
      };
    } catch (err: any) {
      console.error(`[MCP Error] tool '${name}' failed:`, err);
      return {
        content: [
          {
            type: 'text',
            text: err?.message || String(err),
          },
        ],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error('[BusinessKit MCP] Server listening on stdio transport.');
  console.error(`[BusinessKit MCP] Database connection status: ${isDbConfigured() ? 'CONFIGURED' : 'NOT CONFIGURED (set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env)'}`);
}

// Direct CLI dispatcher (`bk tools`, `bk call <tool> [json]`, `bk tick-inbox`, `bk tick-social`)
export async function runCliCommand(argv: string[]): Promise<boolean> {
  const [cmd, ...rest] = argv;
  if (cmd === 'tools') {
    const domainIdx = rest.indexOf('--domain');
    const domainFilter = domainIdx >= 0 ? rest[domainIdx + 1]?.toLowerCase() : undefined;
    const list = allTools.filter(
      (t) => !domainFilter || t.domain === domainFilter || t.name.startsWith(domainFilter)
    );
    console.log(JSON.stringify(list.map((t) => ({ name: t.name, domain: t.domain, description: t.description })), null, 2));
    return true;
  }
  if (cmd === 'call') {
    const toolName = rest[0];
    if (!toolName) {
      throw new Error('Usage: bk call <tool_name> [json_args]');
    }
    const rawArgs = rest[1] ? JSON.parse(rest[1]) : {};
    const res = await dispatchTool(toolName, rawArgs);
    console.log(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
    return true;
  }
  if (cmd === 'tick-inbox') {
    const profIdx = rest.indexOf('--profile');
    const profileId = profIdx >= 0 ? rest[profIdx + 1] : undefined;
    const summary = await runOffDeviceInboxTick(profileId);
    console.log(JSON.stringify(summary, null, 2));
    return true;
  }
  if (cmd === 'tick-social') {
    const profIdx = rest.indexOf('--profile');
    const profileId = profIdx >= 0 ? rest[profIdx + 1] : undefined;
    const summary = await runOffDeviceSocialTick(profileId);
    console.log(JSON.stringify(summary, null, 2));
    return true;
  }
  return false;
}

// Auto-run if executed directly
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('server.js') || process.argv[1]?.endsWith('server.ts')) {
  runCliCommand(process.argv.slice(2))
    .then((handled) => {
      if (!handled) return startServer();
    })
    .catch((err) => {
      console.error('[BusinessKit CLI/MCP] Fatal error:', err);
      process.exit(1);
    });
}
