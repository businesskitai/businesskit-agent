---
name: pages
description: Assemble, update, and publish visual landing pages, storefront pages, native sections, and bespoke HTML/CSS components.
---

# Pages & Visual Builder Skill

Use this skill to design website pages, assemble modular sections, create bespoke custom components in `user_components`, and manage site publication.

---

## 1. Operating Rules & Design System

1. **Native Sections (Default)**: Assemble high-converting pages using battle-tested native section components.
2. **Design Tokens**: All pages and native sections adapt to the active profile theme:
   - Backgrounds: `var(--surface-1, #09090b)` and `var(--surface-2, #18181b)`
   - Accent / Brand: `var(--accent, #38bdf8)`
   - Text: `var(--text-primary, #ffffff)` and `var(--text-secondary, #a1a1aa)`
   - Borders: `var(--border, rgba(255, 255, 255, 0.12))`
3. **Category-Aligned Learning**:
   - When building custom components, **always inspect native blueprints in that exact category first** via `page_get_section_schema(category: "<Category>")` or by reading `references/sections-catalog.json`.
   - Never build a custom FAQ by copying Hero structure; never build Pricing without inspecting tier card structures.

---

## 2. Native Sections Catalog

The canonical blueprints and field schemas are located in:
📁 [`references/sections-catalog.json`](./references/sections-catalog.json)

| Category | Native Section Types | Description |
| :--- | :--- | :--- |
| **Navigation** | `sc_navbar` | Sticky responsive navigation bar with brand title, links, and CTA button. |
| **Hero** | `sc_hero`, `hero_section` | Primary landing banner with headline, subhead, primary/secondary action buttons, and note. |
| **Features** | `sc_use_cases` | Interactive feature tab cards with icons, headlines, descriptions, and terminal previews. |
| **Showcase** | `sc_workspace`, `sc_under_the_hood` | Split product demo with stats, accordion tabs, and terminal/background previews. |
| **Conversion** | `pricing`, `cta_section` | Tiered pricing cards, feature pairs, and purchase/call-to-action CTAs. |
| **Lead Capture** | `skill_drop`, `drops_showcase`, `chat_drop`, `resource_vault` | 3-step Drops & Files gate, full-width showcase, conversational chat drops, and 1-email Resource Vaults. |
| **Content** | `faq`, `about_section`, `text` | Accessible accordion FAQ block, company story, or rich HTML/prose. |
| **Social Proof** | `testimonials` | Customer quote cards with avatars, author roles, and star ratings. |
| **Education** | `curriculum` | Course modules and lesson breakdown cards. |
| **Footer** | `sc_footer` | Multi-column navigation footer with status badge, copyright, and social links. |

---

## 3. Custom Component Architecture (`user_components`)

When native sections do not cover a specific bespoke layout (e.g. interactive ROI calculator, multi-column comparison matrix):

### Required Standards
1. **Category**: Assign to the matching builder category (`Hero`, `Features`, `Conversion`, `Lead Capture`, `Showcase`, `Social Proof`, `Content`, `Navigation`, `Footer`).
2. **Editable Content**: Add `contenteditable="true"` and `data-field="<fieldName>"` to all customizable text:
   ```html
   <h2 contenteditable="true" data-field="title">Interactive ROI Calculator</h2>
   <p contenteditable="true" data-field="subtitle">Calculate your monthly savings...</p>
   ```
3. **Action Buttons**: Wrap clickable buttons with link metadata:
   ```html
   <a href="#" data-field="btnUrl" data-element-type="link">
     <button data-field="btnText" data-element-type="button">Calculate Now</button>
   </a>
   ```
4. **Scoped CSS**: Prefix all rules with a unique root class (e.g. `.comp-roi-custom`) and use design system CSS variables.
5. **Schema Array**: Provide field definitions for the Visual Builder inspector panel:
   ```json
   [
     { "name": "title", "label": "Headline", "type": "text" },
     { "name": "btnText", "label": "Button Label", "type": "text" },
     { "name": "btnUrl", "label": "Button Link", "type": "url" }
   ]
   ```

---

## 4. MCP Tool Workflows

### A. Inspect Blueprint Schemas
Query native schemas for a category directly from the MCP server:
```json
call_tool("page_get_section_schema", {
  "category": "Conversion"
})
```
*(Or read [`references/sections-catalog.json`](./references/sections-catalog.json) directly from this skill directory).*

---

### B. Create Custom Component
Store a reusable block in `user_components`:
```json
call_tool("component_create", {
  "name": "Developer ROI Calculator",
  "collection": "Conversion",
  "html": "<div class=\"comp-roi-custom\"><h2 contenteditable=\"true\" data-field=\"title\">Calculate Savings</h2></div>",
  "css": ".comp-roi-custom { padding: 80px 24px; background: var(--surface-1); color: var(--text-primary); }",
  "schema": [
    { "name": "title", "label": "Headline", "type": "text" }
  ]
})
```

---

### C. Assemble Complete Website Page
Compose native and custom sections in layout order:
```json
call_tool("page_create", {
  "title": "Developer Cloud Platform",
  "slug": "cloud",
  "excerpt": "Next-generation serverless platform for autonomous business agents.",
  "sections": [
    {
      "type": "sc_navbar",
      "data": {
        "brandName": "CloudKit",
        "links": [{ "label": "Features", "url": "#features" }, { "label": "Pricing", "url": "#pricing" }],
        "ctaText": "Deploy Now",
        "ctaUrl": "/signup"
      }
    },
    {
      "type": "sc_hero",
      "data": {
        "title": "Deploy Serverless Apps in Seconds",
        "subtitle": "Zero config, global edge latency, automated database replication.",
        "primaryButtonText": "Get Started Free",
        "primaryButtonUrl": "/signup",
        "secondaryButtonText": "View Demo",
        "secondaryButtonUrl": "#features"
      }
    },
    {
      "type": "sc_use_cases",
      "data": {
        "badgeText": "USE CASES",
        "title": "Platform Highlights",
        "subtitle": "Everything built for modern operations.",
        "tabs": [
          {
            "id": "tab-1",
            "icon": "zap",
            "title": "Edge Deploy",
            "eyebrow": "Edge Deploy",
            "subtitle": "Ship globally in one command",
            "headline": "Zero cold starts.",
            "body": "Deploy isolated workloads closer to every customer."
          }
        ]
      }
    },
    {
      "type": "custom",
      "component_id": "comp_roi_calculator_id"
    },
    {
      "type": "pricing",
      "data": {
        "title": "Transparent Plans",
        "description": "Choose the plan that fits your team.",
        "plans": [
          {
            "offer": "MOST POPULAR",
            "title": "Pro",
            "description": "For growing teams.",
            "price": "$99",
            "sale_price": "$79",
            "price_text": "/mo",
            "features": [{ "key": "Workspaces", "value": "Unlimited" }],
            "cta_text": "Get Pro Access",
            "cta_url": "/signup"
          }
        ]
      }
    },
    {
      "type": "faq",
      "data": {
        "title": "Frequently Asked Questions",
        "items": [{ "question": "Can I self-host?", "answer": "Yes..." }]
      }
    },
    {
      "type": "sc_footer",
      "data": {
        "brandName": "CloudKit",
        "copyright": "© 2026 CloudKit. All rights reserved."
      }
    }
  ],
  "published": false
})
```

---

### D. Inspect & Update Page / Component
Fetch existing structure first with `page_get` (or `component_get` for custom components), modify sections, and save:
```json
call_tool("page_update", {
  "page_id_or_slug": "cloud",
  "sections": <updated_sections_array>
})
```

---

### E. Publish Page Live
Toggle page publication state:
```json
call_tool("page_publish", {
  "page_id_or_slug": "cloud",
  "published": true
})
```
Live URL is immediately available at `https://<domain>/cloud` (or `/pages/cloud`).
