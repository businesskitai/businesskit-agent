# SEO & AEO Guide for BusinessKit CMS

This reference defines Search Engine Optimization (SEO) and Answer Engine Optimization (AEO) standards for authoring, formatting, and auditing content across all BusinessKit CMS hubs (`docs`, `guides`, `blog`, `n`, `notes`, `compare`, and custom hubs) via `blog_post_create`, `content_update`, and `/seo-audit`.

---

## 1. Metadata & Field Contract

Populate these fields on every `blog_post_create` or `content_update` call:

| Field | Target Rule | Notes |
| :--- | :--- | :--- |
| **`title`** | Clear, scannable headline (`<= 3 words` for `docs`) | Layout renders `title` as `<h1>`; never emit `<h1>` in `body_html` |
| **`slug`** | Lowercase kebab-case (`[a-z0-9-]`), never change after publish | Match primary search phrase without stop-word bloat |
| **`seo_title`** | **50–60 characters**, primary keyword upfront, domain/brand prefix | E.g., `Inbox: Connect Gmail, Outlook, IMAP, and Hosted Mailboxes` |
| **`seo_description`** | **150–160 characters**, plain summary with concrete outcome | Used for search snippets; avoid hype adjectives |
| **`seo_keywords`** | **3–6 comma-separated** search phrases | Match actual headings and body terminology |
| **`excerpt`** | **1–2 plain sentences** | Displayed on hub index cards and link previews |
| **`ai_summary`** | **1–2 factual sentences** (TL;DR) | Direct summary consumed by AI crawlers and previews |

---

## 2. AEO Content Architecture (Answer-First + Semantic Blocks)

Answer engines (AI search, assistants, and featured snippets) extract self-contained passages and structured HTML widgets. Structure `body_html` using [`references/html-blocks.md`](./html-blocks.md):

1. **Answer-First Opening (`<p>`)**:
   - Start with a one-sentence direct definition or outcome, keeping the opening paragraph **under 60 words** so it can be quoted standalone.
   - Use the primary search phrase naturally in the first 100 words.
2. **Question & Task Headings (`<h2>` / `<h3>`)**:
   - Use short, concrete headings (`1–4 words` or real user questions like `<h2>Connect a Mailbox</h2>` or `<h2>When to Use Webhooks</h2>`).
   - Never use `<h1>` inside `body_html`, and avoid generic headings like `Overview` or `Details`.
3. **Structured TipTap Blocks for Extraction**:
   - **Comparisons & Specs**: Use `<table>` with `<thead>` and `<tbody>` instead of dense prose lists.
   - **Procedures**: Use `<div data-type="steps" class="tech-steps">` with numbered `<div data-type="step-title" class="tech-step__title">` and `<div data-type="step-content" class="tech-step__content">`.
   - **Prerequisites / Checklists**: Use `<ul data-type="taskList">` or `<div data-type="info-card" class="tech-callout tech-callout--info|tip|warning" role="note">`.
   - **Config & Commands**: Use `<pre data-filename="..."><code class="language-...">...</code></pre>` (HTML-escaped `&amp;`, `&lt;`, `&gt;`) and `<kbd class="tech-kbd">...</kbd>`.
4. **Standalone FAQ Accordions (`<div data-type="accordion-group">`)**:
   - Add **2–5 real user questions** at the bottom when helpful, collapsed by default (`data-open="false"`).
   - Each answer must be **1–3 sentences**, start with the direct answer, match the body facts, and remain true when read alone out of context.
   - Never use raw `<details>` or `<summary>`.
5. **Internal Links & Media Alt Text**:
   - Include **3–5 descriptive internal links** (`<a href="...">Anchor Text</a>`) to related pages within your hub or across collections; never use vague anchors like "click here".
   - Every `<img>` must include a descriptive `alt` attribute naming what the image shows.

---

## 3. Editorial & Fact Hygiene

- **No AI Tells or Hype**: Avoid filler phrases (`seamless`, `powerful`, `leverage`, `unlock`, `robust`, `streamline`, `elevate`, `deep dive`, `in today's`).
- **No Unverified Absolutes**: Avoid `always`, `never`, `every`, `ensures`, or `guarantees` unless documenting a hard code invariant.
- **Concrete Grounding**: Name exact UI labels, limits, platforms (desktop vs. mobile), and defaults (`status: "draft"` unless asked to publish).
- **Consistent Length**: Target `200–400` words for concept pages, `300–600` words for how-to guides, and concise bullet/table coverage for reference entries.

---

## 4. `/seo-audit` Verification Checklist

When running `/seo-audit` or reviewing an article before publishing:

1. `seo_title` is `50–60` characters with the primary term upfront.
2. `seo_description` is `150–160` characters; `excerpt` and `ai_summary` are populated.
3. `seo_keywords` has `3–6` relevant comma-separated phrases.
4. `body_html` contains zero `<h1>` tags, zero Markdown syntax, and zero `<details>` tags.
5. Opening `<p>` defines or answers directly in `< 60` words.
6. Includes `3–5` descriptive internal `<a href="...">` links and `alt` text on all images.
7. FAQ items use `<div data-type="accordion-group" class="tech-accordion">` with `data-open="false"` and standalone answers.
