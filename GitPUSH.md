# BusinessKit Agent — Git Push & Release Playbook (`GitPUSH.md`)

This guide provides fast, foolproof instructions for committing changes, bumping `@businesskit/agent` versions, and pushing releases to GitHub and the MCP Registry (and npm).

---

## ⚡ Fast Cheat-Sheet

### 1. Everyday Fast Push (Snapshots & Quick Fixes)

For normal feature development, bug fixes, and daily work without bumping the release version:

```bash
# Check status
git status

# Stage, commit, and push
git add .
git commit -m "fix(inbox): update triage classification rule"
git push origin main
```

---

### 2. Automated Release & Version Bump (One Command)

`@businesskit/agent` includes an automated release runner [`scripts/release.js`](scripts/release.js). It automatically updates all 9 version manifests across npm, MCP Registry, TypeScript source, and IDE plugins, verifies TypeScript types, rebuilds `dist/server.js`, runs contract tests, commits, tags, and pushes in a single step:

```bash
# Bump to 1.0.10, run tsc + build + tests, publish to npm (using NPM_ACCESS_TOKEN), commit, tag, and push:
npm run release 1.0.10 --npm --push

# Or bump the patch/minor/major segment automatically:
npm run release patch --npm --push
```

> [!IMPORTANT]
> **Publish to npm BEFORE pushing the `v*` tag!**  
> The MCP Registry verifies that `@businesskit/agent@<version>` already exists on npm. Passing `--npm --push` publishes to npm first and pushes the tag right after.

#### Other Handy Modes

```bash
# Update all version files and run verification (without auto-pushing):
npm run release 1.0.8

# Quick dry-run bump (skipping typecheck/build/test steps):
npm run release 1.0.8 --skip-build
```

---

### 3. Manual Tagged Release Push

If you prefer running Git commands manually:

```bash
# 1. Update version across all 9 files (or run: npm run release 1.0.8 --skip-build)
# 2. Verify everything compiles and tests pass:
npx tsc --noEmit
npm run build
npm test

# 3. Stage and commit:
git add .
git commit -m "chore(release): v1.0.8"

# 4. Create tag:
git tag v1.0.8

# 5. Push both branch and tag to origin:
git push origin main
git push origin v1.0.8
```

> [!IMPORTANT]
> **Never forget to push the tag (`git push origin v1.0.8`)!**  
> GitHub Actions MCP Registry publishing in [`.github/workflows/publish-mcp.yml`](.github/workflows/publish-mcp.yml) is triggered **only** when a `v*` tag is pushed.

---

## 📋 The 9 Version Bump Files Checklist

Whenever bumping versions (e.g. from `1.0.7` to `1.0.8`), all 9 version files below (plus rebuilt `dist/server.js`) must stay synchronized:

| # | File Path | Field / Variable | Value Format |
| --- | ----------- | ------------------ | -------------- |
| **1** | [`package.json`](package.json) | `"version"` | `"1.0.8"` |
| **2** | [`package-lock.json`](package-lock.json) | `"version"` (root & `packages[""]`) | `"1.0.8"` |
| **3** | [`server.json`](server.json) | `"version"` & `packages[0].version` | `"1.0.8"` |
| **4** | [`src/server.ts`](src/server.ts) | `Server` `version` | `'1.0.8'` |
| **5** | [`dist/server.js`](dist/server.js) | Bundled server output | Rebuilt via `npm run build` |
| **6** | [`plugin.json`](plugin.json) | `"version"` | `"1.0.8"` |
| **7** | [`.cursor-plugin/plugin.json`](.cursor-plugin/plugin.json) | `"version"` | `"1.0.8"` |
| **8** | [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json) | `"version"` | `"1.0.8"` |
| **9** | [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) | `plugins[0].version` | `"1.0.8"` |
| **10** | [`.superconsole-plugin/plugin.json`](.superconsole-plugin/plugin.json) | `"version"` | `"1.0.8"` |

---

## 📦 npm Package Publishing (`@businesskit/agent`)

Publish to npm **before** pushing the `v*` tag (otherwise `.github/workflows/publish-mcp.yml` fails with 404 when the MCP Registry checks npm):

- **Automated (recommended)**: `npm run release 1.0.10 --npm --push` reads `NPM_ACCESS_TOKEN` from `.env` or `../.env` (no `npm login` needed), publishes to npm first, and then commits, tags, and pushes.
- **Manual**:
  ```bash
  # Verify npm authentication (or set NPM_ACCESS_TOKEN in .env / ../.env)
  npm whoami

  # Publish public package (runs prepack -> npm run build automatically)
  npm publish --access public
  ```

- **Note**: `package.json` `"files"` controls what is shipped (`bin`, `dist`, `src`, `commands`, `skills`, `templates`, `scripts`, `rules`, `assets`, plugin manifests, and docs). Never commit `.env` or `memory/`.

---

## 🛡️ Pre-Push Verification Standard

Per repository guidelines:  
> *"Note: always test and verify all the changes then we can say its done"*

Before committing any release or refactor, always execute:

1. **TypeScript Type Check**:

   ```bash
   npx tsc --noEmit
   ```

   Ensures all server, database, and tool modules type-check cleanly with zero errors.

2. **Bundle Build Check**:

   ```bash
   npm run build
   ```

   Bundles `src/server.ts` into `dist/server.js` via `esbuild`.

3. **Contract Test Suite**:

   ```bash
   npm test
   ```

   Runs `tsx --test test/inbox-contract.test.ts test/social-contract.test.ts` and ensures all contract tests pass.

---

## 🚀 What Happens After Pushing a Release Tag?

Pushing `git push origin v1.0.8` triggers [`.github/workflows/publish-mcp.yml`](.github/workflows/publish-mcp.yml) on GitHub Actions:

```mermaid
flowchart LR
    A["git push origin v1.0.8"] --> B["GitHub Actions CI"]
    B --> C["Download mcp-publisher"]
    C --> D["Validate server.json"]
    D --> E["Authenticate via GitHub OIDC"]
    E --> F["Publish io.github.businesskitai/agent to MCP Registry"]
```

1. **MCP Registry (`io.github.businesskitai/agent`)**:
   - Downloads `mcp-publisher` (`v1.8.12`), validates [`server.json`](server.json), authenticates via GitHub OIDC (`id-token: write`), and publishes the updated version to the official Model Context Protocol Registry.
2. **GitHub Tag & `npx @businesskit/agent update`**:
   - Users running `npx @businesskit/agent update` or `/update-agent` pull the latest release from `main` / npm.

---

## 🔄 Emergency Fixes & Rollback Reference

### Delete a Mistagged Release Locally and Remotely

If a tag was created with a typo or before a fix was committed:

```bash
# Delete local tag
git tag -d v1.0.8

# Delete remote tag on origin
git push origin :refs/tags/v1.0.8
```

### Undo Last Commit (Keep Changes in Working Tree)

```bash
git reset --soft HEAD~1
```

### Discard All Uncommitted Local Changes

```bash
git restore .
git clean -fd
```
