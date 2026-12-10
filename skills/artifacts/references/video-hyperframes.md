# HyperFrames Video Composition Reference (`type: "video"`)

Copy-ready blueprint and timing rules aligned with `src/lib/artifacts/templates.ts`, `src/lib/artifacts/bridge.ts`, and desktop HyperFrames rendering (`hyperframes@0.10.10`).

---

## 1. Composition Root & Multi-Track Structure

- Root container must include:
  - `data-composition-id="main"`
  - `data-start="0"`
  - `data-duration="<seconds>"` (total video duration in seconds)
  - `data-width="<px>"` and `data-height="<px>"` (e.g. `1280x720`, `1920x1080`, or `1080x1920` for vertical)
  - `position: relative; overflow: hidden;` sized to the exact `width` and `height`.
- Timed elements inside the composition use `class="clip"` plus:
  - `data-start="<seconds>"` (when the clip starts)
  - `data-duration="<seconds>"` (how long the clip stays active)
  - `data-track-index="<int>"` (`0`, `1`, `2`, `3`... lower index = background/base track, higher index = foreground overlay)
- Supported `.clip` element tags: `<div>` (text/cards/scenes), `<img>`, `<video class="clip">`, `<audio class="clip">`.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>10s Product Showcase</title>
<style>
  :root { --vid-bg: #070812; --vid-text: #f8fafc; --vid-muted: #94a3b8; --vid-accent: #6366f1; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--vid-bg); color: var(--vid-text);
    font-family: Inter, system-ui, sans-serif; overflow: hidden;
  }
  [data-composition-id] {
    position: relative; width: 1280px; height: 720px;
    background: var(--vid-bg); overflow: hidden;
  }
  .clip { position: absolute; }
  .scene-bg { inset: 0; width: 1280px; height: 720px; }
  .s1-bg { background: radial-gradient(circle at 22% 24%, rgba(99, 102, 241, 0.42), #070812 70%); }
  .hero-title {
    top: 224px; left: 96px; right: 96px;
    font-size: 76px; font-weight: 800; line-height: 1.05;
    animation: fadeSlideUp 0.7s ease-out both;
  }
  .hero-sub {
    top: 340px; left: 96px; right: 180px;
    font-size: 28px; color: var(--vid-muted);
    animation: fadeSlideUp 0.7s 0.15s ease-out both;
  }
  @keyframes fadeSlideUp {
    from { opacity: 0; transform: translateY(18px); }
    to { opacity: 1; transform: translateY(0); }
  }
</style>
</head>
<body>
  <div data-composition-id="main" data-start="0" data-duration="10" data-width="1280" data-height="720">
    <!-- Scene 1 (0s - 5s) -->
    <div class="clip scene-bg s1-bg" data-start="0" data-duration="5" data-track-index="0"></div>
    <div class="clip hero-title" data-start="0.2" data-duration="4.8" data-track-index="1">Launch Faster</div>
    <div class="clip hero-sub" data-start="0.5" data-duration="4.5" data-track-index="2">Deterministic multi-track motion inside BusinessKit.</div>
  </div>
</body>
</html>
```

---

## 2. Adding Hosted Image, Video & Audio Clips

Never use `data:image|video|audio;base64,...` or invent URLs. Always call `artifact_list_media` first:

```html
<!-- Hosted image overlay -->
<img class="clip" src="https://cdn.example.com/product.webp" data-start="1" data-duration="4" data-track-index="2" style="top:140px;left:720px;width:460px;height:360px;object-fit:cover;border-radius:20px;" />

<!-- Hosted background video -->
<video class="clip" src="https://cdn.example.com/demo.mp4" data-start="0" data-duration="10" data-track-index="0" muted playsinline style="inset:0;width:100%;height:100%;object-fit:cover;"></video>

<!-- Hosted background audio track -->
<audio class="clip" src="https://cdn.example.com/music.mp3" data-start="0" data-duration="10" data-track-index="4"></audio>
```

---

## 3. Animation & Timing Best Practices

- Animate using **CSS `@keyframes` / transitions** (`animation-fill-mode: both`) or the **Web Animations API** (`element.animate(...)`).
- Do **not** leave elements styled with permanent `opacity: 0` outside short entry keyframes — if paused or scrubbed at rest, clips should be inspectable.
- If the editor chat passes `current_time=X.XXs` and the user asks to place something at the playhead / current time, set `data-start="X.XX"`.
- If the editor chat passes `selected_data_hf_id="..."`, match it in `artifact_edit`'s `old_str` and preserve `data-hf-id`, `data-start`, `data-duration`, and `data-track-index` unless changing timing/track intentionally.
- **Strictly Forbidden**:
  - GSAP (`gsap`, `ScrollTrigger`, `addGsapTween`)
  - External `<script src="...">` tags
  - Base64 media payloads

---

## 4. Desktop Render & Publish Flow

1. Draft or update composition via `artifact_create(name, type: "video", html)` or `artifact_edit(id, base_rev, edits)`.
2. On desktop, call `artifact_render(id)` to compile `out.mp4` via HyperFrames CLI and upload `export_url` to R2.
3. Call `artifact_publish(id, slug?)` only after `export_url` is set (`awaiting_approval` task is queued for human approval).
