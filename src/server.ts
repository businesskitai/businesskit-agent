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
import { assertValidProfileId, isDbConfigured, setActiveProfileId } from './db.js';
import { runOffDeviceInboxTick, runOffDeviceSocialTick } from './worker-tick.js';

// Pass argv explicitly so --profile is honored in both CLI and stdio MCP modes
export async function startServer(argv: string[] = process.argv.slice(2)): Promise<void> {
  resolveProfileFlag(argv);

  const server = new Server(
    {
      name: 'io.github.businesskitai/agent',
      version: '1.0.17',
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

/**
 * Parses `--profile <id>` or `--profile=<id>` from argv and locks `currentProfileId`.
 * Fails closed if `--profile` is empty or disagrees with `PROFILE_ID` / `BK_PROFILE_ID`.
 */
export function resolveProfileFlag(argv: string[]): string | undefined {
  let flagProfile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--profile') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('--profile requires a non-empty profile ID.');
      }
      flagProfile = assertValidProfileId(next, '--profile');
      i++;
    } else if (a.startsWith('--profile=')) {
      flagProfile = assertValidProfileId(a.slice('--profile='.length), '--profile');
    }
  }

  const hasEnvPid =
    Object.prototype.hasOwnProperty.call(process.env, 'PROFILE_ID') &&
    process.env.PROFILE_ID !== undefined;
  const hasEnvBkPid =
    Object.prototype.hasOwnProperty.call(process.env, 'BK_PROFILE_ID') &&
    process.env.BK_PROFILE_ID !== undefined;

  const envProfile = hasEnvPid
    ? assertValidProfileId(process.env.PROFILE_ID, 'PROFILE_ID')
    : hasEnvBkPid
      ? assertValidProfileId(process.env.BK_PROFILE_ID, 'BK_PROFILE_ID')
      : '';

  if (flagProfile && envProfile && flagProfile !== envProfile) {
    throw new Error(
      `Profile mismatch: --profile '${flagProfile}' does not match PROFILE_ID '${envProfile}'. One clone per client.`
    );
  }

  const chosen = flagProfile || envProfile || undefined;
  if (flagProfile) {
    setActiveProfileId(flagProfile);
  }
  return chosen;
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
    const flagProfile = resolveProfileFlag(rest);
    const cleaned: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--profile') {
        i++;
      } else if (!rest[i].startsWith('--profile=')) {
        cleaned.push(rest[i]);
      }
    }
    const toolName = cleaned[0];
    if (!toolName) {
      throw new Error('Usage: bk call [--profile <id>] <tool_name> [json_args]');
    }
    const rawArgs = cleaned[1] ? JSON.parse(cleaned[1]) : {};
    if (flagProfile) setActiveProfileId(flagProfile);
    const res = await dispatchTool(toolName, rawArgs);
    console.log(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
    return true;
  }
  if (cmd === 'tick-inbox') {
    const profileId = resolveProfileFlag(rest);
    const summary = await runOffDeviceInboxTick(profileId);
    console.log(JSON.stringify(summary, null, 2));
    return true;
  }
  if (cmd === 'tick-social') {
    const profileId = resolveProfileFlag(rest);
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
