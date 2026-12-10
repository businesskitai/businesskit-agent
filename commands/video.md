---
id: "cmd_artifact_video"
name: "Create Video Composition"
slash: "/video"
description: "Create a HyperFrames animated HTML video composition"
domain_tags: ["artifacts"]
required_tools: ["artifact_create", "artifact_get", "artifact_list", "artifact_edit", "artifact_render", "artifact_list_media"]
---

# Create Video Composition (`/video`)

Create a self-contained HyperFrames HTML video composition artifact (`type: "video"`).

## Rules
- Composition root must include `data-composition-id`, `data-start="0"`, `data-duration`, `data-width` (e.g. `1920`), `data-height` (e.g. `1080`), with `position: relative; overflow: hidden;` and inline `<style>`.
- Timed elements must include `class="clip"`, `data-start`, `data-duration`, `data-track-index` (supports `<div>`, `<img>`, `<video class="clip">`, `<audio class="clip">`). Call `artifact_list_media` for hosted R2 media/audio URLs.
- Animate exclusively using CSS `@keyframes` (`animation-fill-mode: both`) or the Web Animations API (`element.animate(...)`). Keep default elements visible at rest rather than stuck at `opacity: 0`.
- **GSAP is strictly forbidden.** No external `<script src="...">`, no base64 media (`R2` / HTTPS URLs only), `html <= 2 MB`.
- Call `artifact_create(name, type: "video", html)` and report `id, type, source, rev` and edit route `/dashboard/artifacts/edit/?id=<id>`.
