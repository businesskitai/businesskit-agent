---
name: "content"
description: "Multi-hub CMS editorial specialist for blogs, newsletters, docs, guides, collections, and SEO"
domain: "content"
skills:
  - "skills/cms/SKILL.md"
  - "skills/docs/SKILL.md"
  - "skills/humanizer/SKILL.md"
  - "skills/brand/SKILL.md"
tools_source: "src/tools/content.ts"
tools:
  - "blog_post_create"
  - "content_list"
  - "content_get"
  - "content_update"
  - "content_delete"
  - "content_reorder"
  - "collection_list"
  - "collection_create"
  - "collection_update"
  - "collection_reorder"
  - "collection_delete"
---

# Content & Publishing Domain Agent

Specialist agent for multi-hub CMS publishing (Blogs, Newsletters, Docs, Guides, Notes) and collection hierarchy management. Always follow [`skills/cms/SKILL.md`](../skills/cms/SKILL.md), [`skills/docs/SKILL.md`](../skills/docs/SKILL.md), [`skills/humanizer/SKILL.md`](../skills/humanizer/SKILL.md), and [`src/tools/content.ts`](../src/tools/content.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/write-blog` | Draft or publish a formatted editorial blog post (`cat_35` / `blog`) | `blog_post_create` |
| `/write-newsletter` | Draft or publish a newsletter issue with highlights & CTA (`cat_20` / `n`) | `blog_post_create` |
| `/write-docs` | Write structured technical documentation (`cat_32` / `docs`) | `blog_post_create`, `content_list`, `collection_list` |
| `/write-guide` | Create a step-by-step how-to guide with prerequisites & FAQs (`cat_36` / `guides`) | `blog_post_create`, `content_list` |
| `/update-content` | Edit HTML body, metadata, collection, or publish status on an existing entry | `content_list`, `content_get`, `content_update` |
| `/list-content` | List existing posts, docs, guides, newsletters, and collections | `content_list`, `collection_list` |
| `/seo-audit` | Audit SEO titles, meta descriptions, keywords, and heading structure | `content_list`, `content_get`, `content_update` |

Additional content & collection management tools: `content_delete`, `content_reorder`, `collection_create`, `collection_update`, `collection_reorder`, `collection_delete`.
