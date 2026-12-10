---
id: "cmd_artifact_slides"
name: "Create Slide Deck"
slash: "/slides"
description: "Create a 1920x1080 HTML slide deck with speaker notes"
domain_tags: ["artifacts"]
required_tools: ["artifact_create", "artifact_get", "artifact_list", "artifact_edit", "artifact_list_media", "content_list", "crm_list_deals"]
---

# Create Slide Deck (`/slides`)

Create a self-contained HTML slide deck artifact in the `artifacts` table (`type: "slides"`).

## Rules
- Each slide must be `<section class="slide">` fixed at `width: 1920px; height: 1080px; box-sizing: border-box;`.
- Place optional presenter speaker notes inside `<aside class="notes">...</aside>` inside each slide.
- Do NOT embed scaling or keyboard navigation JS — BusinessKit injects the slides runtime at preview and publish.
- No GSAP, no external `<script src="...">`, no base64-encoded media (`R2` / HTTPS URLs only), `html <= 2 MB`.
- Call `artifact_create(name, type: "slides", html)` and report `id, type, source, rev` and edit route `/dashboard/artifacts/edit/?id=<id>`.
