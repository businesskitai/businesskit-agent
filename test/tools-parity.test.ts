// Contract parity test between `businesskit-agent/tools.json`, live TS `allTools`,
// and Rust `src-tauri/src/commands/agents/tools/mod.rs::registry()`.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTools } from '../src/tools/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(agentDir, '..');

test('tools.json matches live TS allTools registry (run npm run tools:json if stale)', () => {
  const toolsJsonPath = path.join(agentDir, 'tools.json');
  assert.ok(fs.existsSync(toolsJsonPath), 'tools.json missing; run npm run tools:json');
  const parsed = JSON.parse(fs.readFileSync(toolsJsonPath, 'utf8'));
  const mcpTools = parsed.tools.filter(
    (t: any) => !(Array.isArray(t.surfaces) && t.surfaces.length === 1 && t.surfaces[0] === 'app')
  );
  assert.equal(mcpTools.length, allTools.length, 'tools.json non-app tool count matches live TS allTools');
  const jsonByName = new Map<string, any>(mcpTools.map((t: any) => [t.name, t]));
  assert.equal(jsonByName.size, mcpTools.length, 'duplicate tool names in tools.json');

  for (const t of allTools) {
    const entry = jsonByName.get(t.name);
    assert.ok(entry, `Missing '${t.name}' in tools.json — regenerate with npm run tools:json`);
    assert.equal(entry.domain, t.domain, `Domain mismatch in tools.json for '${t.name}'`);
    assert.deepEqual(entry.input_schema, t.inputSchema, `Schema drift in tools.json for '${t.name}'`);
  }
});

test('TS allTools covers 100% of Rust desktop registry() tools without drift', () => {
  const rustModPath = path.join(repoRoot, 'src-tauri/src/commands/agents/tools/mod.rs');
  const rustSrc = fs.readFileSync(rustModPath, 'utf8');
  const registryStart = rustSrc.indexOf('pub fn registry() -> Vec<ToolSpec>');
  const botMemIdx = rustSrc.indexOf('pub fn bot_memory_update_spec', registryStart);
  const registryEnd =
    botMemIdx !== -1 ? botMemIdx : rustSrc.indexOf('pub fn registry_for_tools', registryStart);
  assert.ok(registryStart !== -1 && registryEnd > registryStart, 'Could not locate registry() in mod.rs');

  const blocks = rustSrc.slice(registryStart, registryEnd).split(/ToolSpec\s*\{/).slice(1);
  const rustTools = new Map<string, string>();
  for (const b of blocks) {
    const nm = b.match(/name:\s*"([^"]+)"/)?.[1];
    const dom = b.match(/domain:\s*"([^"]+)"/)?.[1];
    if (nm && dom) rustTools.set(nm, dom);
  }
  assert.equal(rustTools.size, 100, `Expected 100 ToolSpecs in Rust registry(), found ${rustTools.size}`);

  const tsByName = new Map(allTools.map((t) => [t.name, t]));
  const missingInTs = [...rustTools.keys()].filter((name) => !tsByName.has(name));
  assert.deepEqual(missingInTs, [], `Rust tools missing from businesskit-agent: ${missingInTs.join(', ')}`);

  for (const [name, domain] of rustTools) {
    assert.equal(tsByName.get(name)?.domain, domain, `Domain mismatch for '${name}'`);
  }

  // Only repo-local profile switcher tools are intentionally TS-only
  const allowedTsOnly = new Set(['profile_list', 'profile_switch']);
  const unexpectedTsOnly = allTools.map((t) => t.name).filter((n) => !rustTools.has(n) && !allowedTsOnly.has(n));
  assert.deepEqual(unexpectedTsOnly, [], `Unexpected TS-only tools not in Rust registry(): ${unexpectedTsOnly.join(', ')}`);
});
