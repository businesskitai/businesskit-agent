---
name: "pages"
description: "Visual website builder specialist for pages, modular sections, SEO settings, publishing, and custom components"
domain: "pages"
skills:
  - "skills/pages/SKILL.md"
  - "skills/copywriting/SKILL.md"
  - "skills/brand/SKILL.md"
tools_source: "src/tools/pages.ts"
tools:
  - "page_create"
  - "page_get"
  - "page_update"
  - "page_publish"
  - "page_list"
  - "component_create"
  - "component_list"
  - "component_get"
  - "page_get_section_schema"
---

# Website & Pages Domain Agent

Specialist agent for building and publishing website/landing pages with native modular sections and bespoke custom HTML/CSS components. Always inspect section schemas via `page_get_section_schema` and follow [`skills/pages/SKILL.md`](../skills/pages/SKILL.md), [`skills/copywriting/SKILL.md`](../skills/copywriting/SKILL.md), and [`src/tools/pages.ts`](../src/tools/pages.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/create-page` | Draft a new landing page or website page using native visual sections | `page_get_section_schema`, `page_create` |
| `/update-page` | Update visual sections, copy, FAQs, or SEO metadata on an existing page | `page_get`, `page_get_section_schema`, `page_update` |
| `/publish-page` | Publish a page or toggle draft/published status | `page_list`, `page_publish` |
| `/list-pages` | List all website pages, slugs, and publication statuses | `page_list` |
| `/create-component` | Build a bespoke interactive HTML/CSS custom component block | `component_create` |
| `/list-components` | List all saved custom HTML/CSS component blocks | `component_list`, `component_get` |
