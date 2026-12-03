#!/usr/bin/env node
/**
 * BusinessKit Agent — Release & Version Bump Automation
 *
 * Usage:
 *   node scripts/release.js <new-version|patch|minor|major> [--push] [--npm] [--skip-build]
 *
 * Examples:
 *   node scripts/release.js 1.0.10
 *   node scripts/release.js 1.0.10 --npm --push
 *   node scripts/release.js patch --npm --push
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const flags = new Set(process.argv.slice(2).filter((arg) => arg.startsWith('--')));

const shouldPush = flags.has('--push') || process.env.npm_config_push === 'true';
const shouldPublishNpm = flags.has('--npm') || process.env.npm_config_npm === 'true';
const skipBuild = flags.has('--skip-build') || process.env.npm_config_skip_build === 'true';

function readNpmToken() {
  if (process.env.NPM_ACCESS_TOKEN) return process.env.NPM_ACCESS_TOKEN.trim();
  for (const candidate of [path.join(ROOT_DIR, '.env'), path.resolve(ROOT_DIR, '..', '.env')]) {
    if (!fs.existsSync(candidate)) continue;
    const text = fs.readFileSync(candidate, 'utf8');
    const match = text.match(/^NPM_ACCESS_TOKEN=(.+)$/m);
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return null;
}

if (args.length === 0) {
  console.error(`\x1b[31mError: Missing new version argument.\x1b[0m`);
  console.log(`\nUsage:`);
  console.log(`  node scripts/release.js <new-version|patch|minor|major> [--push] [--skip-build]`);
  console.log(`\nExample:`);
  console.log(`  node scripts/release.js 1.0.8 --push\n`);
  process.exit(1);
}

const pkgPath = path.join(ROOT_DIR, 'package.json');
const currentPkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const currentVersion = currentPkg.version;

function resolveVersion(input, current) {
  const trimmed = input.trim();
  if (trimmed === 'patch' || trimmed === 'minor' || trimmed === 'major') {
    const parts = current.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 3 || parts.some(Number.isNaN)) {
      throw new Error(`Current version "${current}" is not valid semver`);
    }
    if (trimmed === 'major') return `${parts[0] + 1}.0.0`;
    if (trimmed === 'minor') return `${parts[0]}.${parts[1] + 1}.0`;
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  const clean = trimmed.startsWith('v') ? trimmed.slice(1) : trimmed;
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(clean)) {
    throw new Error(`Invalid semver version "${input}"`);
  }
  return clean;
}

const newVersion = resolveVersion(args[0], currentVersion);
const newTag = `v${newVersion}`;

console.log(`\x1b[34m==============================================\x1b[0m`);
console.log(`\x1b[1;36m @businesskit/agent Version Bump: ${currentVersion} -> ${newTag}\x1b[0m`);
console.log(`\x1b[34m==============================================\x1b[0m\n`);

// 1. package.json
let pkgContent = fs.readFileSync(pkgPath, 'utf8');
pkgContent = pkgContent.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
fs.writeFileSync(pkgPath, pkgContent, 'utf8');
console.log(`\x1b[32m✓\x1b[0m package.json (${newVersion})`);

// 2. package-lock.json
const pkgLockPath = path.join(ROOT_DIR, 'package-lock.json');
if (fs.existsSync(pkgLockPath)) {
  let pkgLockContent = fs.readFileSync(pkgLockPath, 'utf8');
  let replacedCount = 0;
  pkgLockContent = pkgLockContent.replace(/"version":\s*"[^"]+"/g, (match) => {
    if (replacedCount < 2) {
      replacedCount++;
      return `"version": "${newVersion}"`;
    }
    return match;
  });
  fs.writeFileSync(pkgLockPath, pkgLockContent, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m package-lock.json (${newVersion})`);
}

// 3. server.json (MCP Registry manifest — top-level version & packages[].version)
const serverJsonPath = path.join(ROOT_DIR, 'server.json');
if (fs.existsSync(serverJsonPath)) {
  const serverJson = JSON.parse(fs.readFileSync(serverJsonPath, 'utf8'));
  if (typeof serverJson.description === 'string' && serverJson.description.length > 100) {
    console.error(`\x1b[31mError: server.json description exceeds 100 characters (${serverJson.description.length}).\x1b[0m`);
    process.exit(1);
  }
  if (typeof serverJson.title === 'string' && serverJson.title.length > 100) {
    console.error(`\x1b[31mError: server.json title exceeds 100 characters (${serverJson.title.length}).\x1b[0m`);
    process.exit(1);
  }
  serverJson.version = newVersion;
  if (Array.isArray(serverJson.packages)) {
    for (const pkg of serverJson.packages) {
      if (pkg && typeof pkg === 'object' && 'version' in pkg) {
        pkg.version = newVersion;
      }
    }
  }
  fs.writeFileSync(serverJsonPath, `${JSON.stringify(serverJson, null, 2)}\n`, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m server.json (${newVersion})`);
}

// 4. src/server.ts (MCP server handshake ServerInfo version)
const serverTsPath = path.join(ROOT_DIR, 'src', 'server.ts');
if (fs.existsSync(serverTsPath)) {
  let serverTs = fs.readFileSync(serverTsPath, 'utf8');
  serverTs = serverTs.replace(
    /(name:\s*'io\.github\.businesskitai\/agent',\s*\n\s*version:\s*')[^']+(')/,
    `$1${newVersion}$2`
  );
  fs.writeFileSync(serverTsPath, serverTs, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m src/server.ts (${newVersion})`);
}

// 5. plugin.json (Antigravity plugin manifest)
const pluginJsonPath = path.join(ROOT_DIR, 'plugin.json');
if (fs.existsSync(pluginJsonPath)) {
  let content = fs.readFileSync(pluginJsonPath, 'utf8');
  content = content.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
  fs.writeFileSync(pluginJsonPath, content, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m plugin.json (${newVersion})`);
}

// 6. .cursor-plugin/plugin.json
const cursorPluginPath = path.join(ROOT_DIR, '.cursor-plugin', 'plugin.json');
if (fs.existsSync(cursorPluginPath)) {
  let content = fs.readFileSync(cursorPluginPath, 'utf8');
  content = content.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
  fs.writeFileSync(cursorPluginPath, content, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m .cursor-plugin/plugin.json (${newVersion})`);
}

// 7. .claude-plugin/plugin.json
const claudePluginPath = path.join(ROOT_DIR, '.claude-plugin', 'plugin.json');
if (fs.existsSync(claudePluginPath)) {
  let content = fs.readFileSync(claudePluginPath, 'utf8');
  content = content.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
  fs.writeFileSync(claudePluginPath, content, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m .claude-plugin/plugin.json (${newVersion})`);
}

// 8. .claude-plugin/marketplace.json
const claudeMarketplacePath = path.join(ROOT_DIR, '.claude-plugin', 'marketplace.json');
if (fs.existsSync(claudeMarketplacePath)) {
  let content = fs.readFileSync(claudeMarketplacePath, 'utf8');
  content = content.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
  fs.writeFileSync(claudeMarketplacePath, content, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m .claude-plugin/marketplace.json (${newVersion})`);
}

// 9. .superconsole-plugin/plugin.json
const superconsolePluginPath = path.join(ROOT_DIR, '.superconsole-plugin', 'plugin.json');
if (fs.existsSync(superconsolePluginPath)) {
  let content = fs.readFileSync(superconsolePluginPath, 'utf8');
  content = content.replace(/"version":\s*"[^"]+"/, `"version": "${newVersion}"`);
  fs.writeFileSync(superconsolePluginPath, content, 'utf8');
  console.log(`\x1b[32m✓\x1b[0m .superconsole-plugin/plugin.json (${newVersion})`);
}

if (!skipBuild) {
  console.log(`\n\x1b[33mRunning verification (tsc --noEmit, npm run build, npm test)...\x1b[0m`);
  try {
    console.log(`  > npx tsc --noEmit`);
    execSync('npx tsc --noEmit', { cwd: ROOT_DIR, stdio: 'inherit' });
    console.log(`  > npm run build (updates dist/server.js)`);
    execSync('npm run build', { cwd: ROOT_DIR, stdio: 'inherit' });
    console.log(`  > npm test`);
    execSync('npm test', { cwd: ROOT_DIR, stdio: 'inherit' });
    console.log(`\x1b[32m✓\x1b[0m Verification passed successfully.\n`);
  } catch (err) {
    console.error(`\x1b[31mVerification failed! Please fix the errors before committing.\x1b[0m`);
    process.exit(1);
  }
} else {
  console.log(`\x1b[33mSkipping verification builds (--skip-build specified).\x1b[0m\n`);
}

if (shouldPublishNpm) {
  console.log(`\x1b[33mPublishing ${currentPkg.name}@${newVersion} to npm (before pushing git tag)...\x1b[0m`);
  const token = readNpmToken();
  let tmpRc = null;
  const npmEnv = { ...process.env };
  if (token) {
    tmpRc = path.join(os.tmpdir(), `npmrc-release-${process.pid}`);
    fs.writeFileSync(tmpRc, `//registry.npmjs.org/:_authToken=${token}\n`, { mode: 0o600 });
    npmEnv.NPM_CONFIG_USERCONFIG = tmpRc;
  }
  try {
    execFileSync('npm', ['publish', '--access', 'public'], {
      cwd: ROOT_DIR,
      env: npmEnv,
      stdio: 'inherit',
    });
    console.log(`\x1b[32m✓\x1b[0m Published ${currentPkg.name}@${newVersion} to npm.\n`);
  } finally {
    if (tmpRc && fs.existsSync(tmpRc)) fs.unlinkSync(tmpRc);
  }
}

if (shouldPush) {
  console.log(`\x1b[33mExecuting Git commit, tag, and push...\x1b[0m`);
  execSync('git add .', { cwd: ROOT_DIR, stdio: 'inherit' });
  const commitMsg = `chore(release): ${newTag}`;
  execSync(`git commit -m "${commitMsg}"`, { cwd: ROOT_DIR, stdio: 'inherit' });
  execSync(`git tag ${newTag}`, { cwd: ROOT_DIR, stdio: 'inherit' });
  execSync('git push origin main', { cwd: ROOT_DIR, stdio: 'inherit' });
  execSync(`git push origin ${newTag}`, { cwd: ROOT_DIR, stdio: 'inherit' });
  console.log(`\n\x1b[1;32m🎉 Successfully released and pushed ${newTag} to origin!\x1b[0m\n`);
} else {
  console.log(`\x1b[1;32m✓ All files updated successfully to ${newTag}.\x1b[0m`);
  console.log(`\nNext steps to publish to npm & push:\n`);
  if (!shouldPublishNpm) {
    console.log(`  npm publish --access public   # publish to npm BEFORE pushing the v* tag!`);
  }
  console.log(`  git add .`);
  console.log(`  git commit -m "chore(release): ${newTag}"`);
  console.log(`  git tag ${newTag}`);
  console.log(`  git push origin main`);
  console.log(`  git push origin ${newTag}`);
  console.log(`\n(Or run with --npm --push next time to automate everything)\n`);
}
