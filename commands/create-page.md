---
id: "cmd_create_page"
name: "Create Website Page"
slash: "/create-page"
description: "Draft a new landing page or website page with title and slug"
domain_tags: ["pages"]
required_tools: ["page_create", "page_get_section_schema"]
---

# Create Website Page (`/create-page`)

Autonomously compose and create a high-converting, responsive website or landing page using native visual sections or custom blocks.

## Available Tools
- `page_create(title: string, slug: string, excerpt?: string, sections?: array, published?: boolean)`: Creates a new page.
- `page_get_section_schema(category?: string, section_types?: array)`: Inspects native section schemas and theme design tokens.

## Accepted Arguments
The user may provide:
- A page topic or title: `/create-page About Us` or `/create-page Black Friday Sale`
- A slug: `/create-page pricing`
- Full requirements including sections, style preferences, or target audience.

## Section Assembly Rules
Assemble the page using native modular section types that fit the page purpose:
- **Header**: `sc_navbar` — Sticky responsive navigation with brand logo, links, and CTA button.
- **Hero**: `sc_hero` or `hero_section` — High-impact hero banner with headline, subtitle, and primary/secondary action buttons.
- **Features / Benefits**: `sc_use_cases` — Interactive tabbed showcase highlighting capabilities.
- **Showcase / Proof**: `sc_workspace` or `sc_under_the_hood` — Split interactive terminal/preview with stats and overview.
- **Pricing / Conversion**: `pricing` or `cta_section` — Tiered price cards with feature pairs and conversion buttons.
- **Lead Capture / Drops / Vaults**: `skill_drop` (3-step Drops & Files gate), `drops_showcase` (Full-width Drops & Files showcase), `chat_drop` (Conversational chat-bubble drop with `?resource=` routing), or `resource_vault` (1-email Resource Vault with `2col`/`1col` view + concierge video finder).
- **Content / FAQ**: `faq`, `about_section`, or `text` — Accordion FAQ block, about story, or rich HTML text block.
- **Footer**: `sc_footer` — Multi-column site footer with navigation links, status badge, and copyright.

## Design System & Theme Alignment
All native sections automatically adopt the business design tokens:
- Background: `var(--surface-1)` (#09090b) and `var(--surface-2)` (#18181b)
- Accent: `var(--accent)` (#38bdf8)
- Text: `var(--text-primary)` (#ffffff) and `var(--text-secondary)` (#a1a1aa)

## Execution Protocol

### Step 1: Analyze Page Goals & Business Context
1. Extract title and derive a clean URL-friendly slug (e.g. `About Us` $\rightarrow$ `about`).
2. Identify the target audience and business offering.
3. Tailor realistic, engaging copy for each section (avoid generic lorem ipsum).

### Step 2: Assemble Sections JSON
Construct a structured array of sections:
```json
[
  {
    "type": "sc_navbar",
    "data": {
      "brandName": "My Store",
      "links": [{ "label": "Features", "url": "#features" }, { "label": "FAQ", "url": "#faq" }],
      "ctaText": "Get Started",
      "ctaUrl": "/signup"
    }
  },
  {
    "type": "sc_hero",
    "data": {
      "title": "Empower Your Business Workflow",
      "subtitle": "All-in-one platform for sales, billing, and content management.",
      "primaryButtonText": "Start Free Trial",
      "primaryButtonUrl": "/pricing",
      "secondaryButtonText": "Book a demo →",
      "secondaryButtonUrl": "/contact"
    }
  },
  {
    "type": "sc_use_cases",
    "data": {
      "badgeText": "USE CASES",
      "title": "Why Choose Us",
      "subtitle": "Built to streamline your daily operations.",
      "tabs": [
        {
          "id": "workflow",
          "icon": "zap",
          "title": "Fast Checkout",
          "eyebrow": "Fast Checkout",
          "subtitle": "Ring up bills in seconds",
          "headline": "Zero waiting at the counter.",
          "body": "Handle POS billing, inventory updates, and customer receipts in one flow."
        }
      ]
    }
  },
  {
    "type": "faq",
    "data": {
      "title": "Frequently Asked Questions",
      "items": [{ "question": "How does it work?", "answer": "..." }]
    }
  },
  {
    "type": "sc_footer",
    "data": {
      "brandName": "My Business",
      "copyright": "© 2026 My Business. All rights reserved."
    }
  }
]
```

### Step 3: Create the Page
Call `page_create` with:
```json
{
  "title": "<Page Title>",
  "slug": "<slug>",
  "excerpt": "<Short meta description>",
  "sections": [...],
  "published": false
}
```

### Step 4: Report Results
1. Output page summary: Title, slug, total sections configured.
2. Provide builder/preview link: `/dashboard/pages/<id>` (public route: `/pages/<slug>`).
3. Explain next actions:
   - Preview or test live: `/publish-page <slug>`
   - Customize specific sections: `/update-page <slug>`
