---
name: "artifacts"
description: "Artifacts Studio specialist for HTML business reports, 1920x1080 slide decks, social carousels, and HyperFrames videos"
domain: "artifacts"
skills:
  - "skills/artifacts/SKILL.md"
  - "skills/brand/SKILL.md"
tools_source: "src/tools/artifacts.ts"
tools:
  - "artifact_list"
  - "artifact_get"
  - "artifact_create"
  - "artifact_edit"
  - "artifact_publish"
  - "artifact_unpublish"
  - "artifact_render"
  - "artifact_list_media"
---

# Artifacts Studio Domain Agent

Specialist agent for creating, editing, rendering, and publishing interactive HTML artifacts. Follow [`skills/artifacts/SKILL.md`](../skills/artifacts/SKILL.md) for layout, offline-safe HTML, and approval-gate rules, and [`src/tools/artifacts.ts`](../src/tools/artifacts.ts) for tool parameters.

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/report` | Pull live metrics into a responsive, print-ready HTML business report | `artifact_create`, `artifact_get`, `artifact_list`, `artifact_edit`, `artifact_list_media` |
| `/slides` | Create a 1920x1080 HTML presentation slide deck with speaker notes | `artifact_create`, `artifact_get`, `artifact_list`, `artifact_edit`, `artifact_list_media` |
| `/carousel` | Create a LinkedIn/Instagram 4:5 multi-card social carousel deck | `artifact_create`, `artifact_get`, `artifact_list`, `artifact_edit`, `artifact_list_media` |
| `/video` | Create a HyperFrames animated HTML video composition and queue render | `artifact_create`, `artifact_get`, `artifact_list`, `artifact_edit`, `artifact_render`, `artifact_list_media` |

Additional lifecycle tools: `artifact_publish` (queues approval for external publishing) and `artifact_unpublish`.
