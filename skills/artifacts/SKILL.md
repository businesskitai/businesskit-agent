---
name: artifacts
description: Create, edit, render, and publish self-contained HTML reports, 1920x1080 slide decks, social carousels, and HyperFrames video compositions.
---

# Artifacts Studio Skill

Use this skill when building or editing interactive HTML `report`, `slides`, `carousel`, or `video` artifacts.

## References (Load on Demand)
- **Reports, Slide Decks & Carousels**: Read [`references/html-contracts.md`](./references/html-contracts.md) for copy-ready HTML5/CSS skeletons, `4:5`/`16:9` card sizes, `@media print`, and `data-comment` / `data-hf-id` workflows.
- **HyperFrames Video Compositions**: Read [`references/video-hyperframes.md`](./references/video-hyperframes.md) for multi-track `.clip` timing, `<img>`/`<video>`/`<audio>` R2 assets, CSS/WAAPI motion, and render-before-publish flow.

## HTML Contracts
1. **Report (`type: "report"`)**: Semantic HTML5 with inline `<style>`, seamless full-width responsive sections (`<section class="report-section" data-section-title="...">`), and `@media print` CSS for PDF export. Pull live business metrics via Shop/CRM/Social/Content/Inbox tools and write them as a static snapshot.
2. **Slides (`type: "slides"`)**: Each slide is `<section class="slide" data-section-title="...">` fixed at `1920px x 1080px`. Optional speaker notes go inside `<aside class="notes">...</aside>`. Do NOT add scaling or keyboard navigation scripts.
3. **Carousel (`type: "carousel"`)**: Swipeable multi-card deck authored slide-by-slide as `<section class="slide" data-section-title="...">` (default `1080px x 1350px` 4:5 portrait for LinkedIn/Instagram). Set `domain: "social"` and store `aspectRatio`, `platform`, `caption`, and `signature` in `metadata`.
4. **Video (`type: "video"`)**: HyperFrames composition root (`data-composition-id`, `data-start="0"`, `data-duration`, `data-width`, `data-height`) sized with `position: relative; overflow: hidden;` containing timed `.clip` elements (`div`, `img`, `<video>`, `<audio>` with `class="clip"`, `data-start`, `data-duration`, `data-track-index`) animated only via CSS (`animation-fill-mode: both`) or Web Animations. Keep CSS & scripts inline inside `html` so `artifact_edit` can update everything in one document.

## Filtering, Media & Comments
- Filter artifacts via `artifact_list` using `type`, `domain`, `cms_id`, or `is_published` (`0`/`1`).
- Browse uploaded R2/CDN image, video, and audio assets via `artifact_list_media` (never fabricate URLs or use base64).
- When editor chat context includes `selected_data_hf_id` or `current_time`, anchor `artifact_edit` around that `data-hf-id` or set new clip `data-start` to `current_time`.
- Users attach notes onto specific slides or report sections with `data-comment="..."`. Edit only those sections with `artifact_edit` and remove resolved `data-comment` attributes.

## Safety & Concurrency Rules
- Never use GSAP (`gsap`, `ScrollTrigger`, `addGsapTween`).
- Never include external `<script src="...">` or base64 media (`data:image|video|audio;base64,...`).
- Always call `artifact_get` to inspect `rev` before calling `artifact_edit(id, base_rev, edits)`.
- Publishing via `artifact_publish` queues an `awaiting_approval` task for human review (`is_published = 1` upon approval).
