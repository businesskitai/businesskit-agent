---
id: "cmd_artifact_carousel"
name: "Create Social Carousel"
slash: "/carousel"
description: "Create a LinkedIn/Instagram multi-card social carousel deck"
domain_tags: ["artifacts", "social"]
required_tools: ["artifact_create", "artifact_get", "artifact_list", "artifact_edit", "artifact_list_media", "content_list", "social_tool_list_accounts"]
---

# Create Social Carousel (`/carousel`)

Create a self-contained HTML social carousel deck (`type: "carousel"`).

## Rules
- Every card in the carousel is a `<section class="slide" data-section-title="...">` element.
- Default card dimensions are `1080px x 1350px` (`4:5` LinkedIn/Instagram portrait). Also supports `1:1` (`1080x1080`), `9:16` (`1080x1920`), and `16:9` (`1920x1080`).
- Include a strong cover hook on Slide 1, focused points per card, and a consistent author signature footer across slides.
- Optionally pass `domain: "social"` and `metadata: { aspectRatio: "4:5", platform: "linkedin", caption: "..." }`.
- When addressing per-slide review notes (`data-comment="..."`), update the targeted `<section>` via `artifact_edit` and strip `data-comment`.
- Call `artifact_create(name, type: "carousel", html, domain: "social", metadata)` and report `id, type, source, rev` and `/dashboard/artifacts/edit/?id=<id>`.
