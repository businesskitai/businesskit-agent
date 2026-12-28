---
name: changelog
description: Author, structure, and publish Conductor-style product release notes and changelogs via BusinessKit Changelog CMS tools.
---

# Changelog & Release Notes Skill

Use this skill when writing, editing, or publishing product changelogs (`content_type = "changelog"`).

---

## 1. Writing Style & Tone (Conductor Style)

Write release notes for customers and founders in the direct, concrete, no-fluff voice of [conductor.build/changelog](https://www.conductor.build/changelog):

- **End-User Language Only (No Internal Jargon)**: Write strictly from the perspective of someone using the product. **NEVER** mention internal database IDs (`cat_52`), database table/column names (`agent_tasks`, `last_provisioned_at`), file names (`Cargo.toml`, `build.rs`), framework hooks (`useTask$`, `useVisibleTask$`), internal cache/variable names (`appsSessionCache`, `SCHEMA_VERSION`), or internal MCP tool/function names (`crm_propose_deal`, `artifact_create`).
  - Bad: `Decoupled database SCHEMA_VERSION from Cargo.toml so seed migrations run on existing profiles.`
  - Bad: `Added Changelog (cat_52), Use Cases (cat_53), and Solutions (cat_54) hubs.`
  - Good: `Added Changelog, Use Cases, and Solutions hubs so you can publish release notes, customer stories, and industry pages.`
- **Concrete, Plain Sentences**: Describe what changed in plain English. Never use marketing fluff ("revolutionary", "seamless", "lightning-fast") or bold-label prefixes like `**Feature Name:** Description`.
  - Good: `Profile switches skip setup checks after first launch.`
  - Bad: `**Instant Provisioning:** Lightning-fast database setup with zero overhead.`
- **Specific Fixes**: Every bullet under `Fixes` starts with `Fixed ...` and describes the exact user-visible issue.
  - Good: `Fixed installed apps briefly flashing "Install" before showing "Open" on launch.`
  - Good: `Fixed dashboard links bouncing back to /dashboard on desktop builds.`
- **No Filler Bullets**: Never write generic padding like `General performance and UI polish` or `Minor bug fixes`. Omit any section that has no real items.
- **Short, Punchy Titles**: 2–5 words with **no version prefix** (use `First class artifacts`, **not** `0.0.28 — First Class Artifacts`).
- **Brief Lead**: Start with 1–2 plain sentences summarizing what the release unlocks, using inline code only for user-facing shortcuts, URLs, or settings paths (`Settings → Automations`, `Cmd+Shift+N`, `.md`).

---

## 2. Format & Metadata Rules

- **Category & Type**: `content_type = "changelog"`.
- **Version as Slug**: Use the dashed version as `slug` (e.g. `0-0-4` for `0.0.4`). The sidebar automatically renders dots (`0.0.4`) and sorts highest version first.
- **Metadata (`additional_details`)**: Always pass the version and ISO release date so the sidebar and mobile header display the date below the version pill:
  ```json
  [
    { "key": "Version", "value": "0.0.4" },
    { "key": "Released", "value": "2026-06-18" }
  ]
  ```
- **Exact Section Order**:
  1. Lead `<p>` summary (1–2 concise sentences).
  2. `<h2>Improvements</h2>` — speed, UX, and workflow enhancements.
  3. `<h2>Fixes</h2>` — concrete bug fixes starting with `Fixed ...`.
  4. `<h2>Misc</h2>` — platform support, bundled engine updates, or housekeeping.
  5. `<h2>New in <version></h2>` — headline new capabilities introduced in this release.
- **Media (Images & Videos)**: Include screenshots, GIFs, or demo videos whenever available via `hero_image_url` or inline `<img>`, `<video>`, or `<div data-youtube-video="">` blocks right after the lead summary or inside `New in <version>`.
- **HTML Contract**:
  - Pure semantic HTML — never Markdown syntax (`##`, `*`, `` ``` ``).
  - Never emit `<h1>` (the title renders as `<h1>`). Body headings start at `<h2>`.
  - For supported HTML blocks, read [`../cms/references/html-blocks.md`](../cms/references/html-blocks.md).

---

## 3. Tool Workflow

```json
call_tool("blog_post_create", {
  "content_type": "changelog",
  "title": "Modular app marketplace",
  "slug": "0-0-4",
  "excerpt": "Browse and install only the business apps your workspace uses.",
  "additional_details": [
    { "key": "Version", "value": "0.0.4" },
    { "key": "Released", "value": "2026-06-18" }
  ],
  "body_html": "<p>Install only the apps your business uses instead of cluttering the sidebar with unused modules.</p><h2>Improvements</h2><ul><li>Added grid and list view switching with instant search on <code>/apps</code>.</li></ul><h2>Fixes</h2><ul><li>Fixed installed apps briefly flashing \"Install\" before showing \"Open\" on launch.</li></ul><h2>Misc</h2><ul><li>Made Link in Bio available immediately on free workspaces.</li></ul><h2>New in 0.0.4</h2><ul><li>Launched the modular App Marketplace at <code>/apps</code>.</li></ul>",
  "status": "published",
  "published": true
})
```
