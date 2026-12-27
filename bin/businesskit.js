#!/usr/bin/env node
// bin/businesskit.js — BusinessKit MCP Server & CLI entrypoint

import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { spawn } from 'child_process';
import { existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const arg1 = process.argv[2];

if (arg1 === 'update' || arg1 === 'upgrade' || arg1 === '--update') {
  const proc = spawn('bash', [join(root, 'scripts', 'update.sh'), ...process.argv.slice(3)], {
    stdio: 'inherit',
    cwd: root,
    env: { ...process.env },
  });
  proc.on('exit', (code) => process.exit(code ?? 0));
} else if (arg1 === 'setup' || arg1 === '--setup') {
  const proc = spawn('bash', [join(root, 'scripts', 'setup.sh'), ...process.argv.slice(3)], {
    stdio: 'inherit',
    cwd: root,
    env: { ...process.env },
  });
  proc.on('exit', (code) => process.exit(code ?? 0));
} else {
  // Start CLI subcommand (`tools`, `call`, `tick-inbox`) or stdio MCP server
  const distServer = join(root, 'dist', 'server.js');
  if (existsSync(distServer)) {
    import(distServer).then(async (mod) => {
      try {
        if (typeof mod.runCliCommand === 'function') {
          const handled = await mod.runCliCommand(process.argv.slice(2));
          if (handled) return;
        }
        if (typeof mod.startServer === 'function') {
          await mod.startServer(process.argv.slice(2));
        }
      } catch (err) {
        console.error('[BusinessKit CLI/MCP] Error:', err);
        process.exit(1);
      }
    });
  } else {
    // Development fallback using tsx
    const tsServer = join(root, 'src', 'server.ts');
    const proc = spawn('npx', ['tsx', tsServer, ...process.argv.slice(2)], {
      stdio: 'inherit',
      cwd: root,
      env: { ...process.env },
    });
    proc.on('exit', (code) => process.exit(code ?? 0));
  }
}
