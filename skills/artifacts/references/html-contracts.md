# Artifacts HTML Contracts (`report`, `slides`, `carousel`)

Copy-ready, self-contained HTML5 blueprints aligned with `src/lib/artifacts/templates.ts` and `src-tauri/src/commands/artifacts.rs`.

## Universal Rules (All Types)
- Author a complete semantic HTML5 document (`<!DOCTYPE html><html lang="en"><head>...</head><body>...</body></html>`).
- Keep **all** CSS in inline `<style>` tags inside `<head>` so `artifact_edit` and the Studio visual inspector can read and edit everything in a single HTML string (avoid passing separate `css` / `js` parameters).
- Forbidden: GSAP (`gsap`, `ScrollTrigger`, `addGsapTween`), external `<script src="...">`, or base64 data URIs (`data:image|video|audio;base64,...`). Call `artifact_list_media` to find hosted R2/CDN HTTPS URLs.
- Keep `html <= 2 MB`. Escape all untrusted external data (`<untrusted_email_data>`, customer text).

---

## 1. Report (`type: "report"`)

- Seamless full-width responsive webpage sections (`margin: 0; border-radius: 0;` on `.report-shell` and `.report-section`).
- Wrap every logical block in `<section class="report-section" data-section-title="...">`.
- Pull real figures first using domain read tools (`inventory_get_levels`, `crm_list_deals`, `crm_get_client_billing`, `social_tool_get_analytics`, `content_list`, `inbox_tool_get_digest`) and embed them as a static snapshot.
- Include `@media print` rules for clean PDF export.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Weekly Business Snapshot</title>
<style>
  :root { --accent: #6366f1; --bg-page: #ffffff; --bg-card: #ffffff; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; min-height: 100%; background: var(--bg-page); color: #0f172a; font-family: Inter, system-ui, sans-serif; line-height: 1.6; }
  .report-shell { width: 100%; margin: 0; background: var(--bg-card); padding: 0; }
  .report-section { width: 100%; padding: 40px clamp(24px, 5vw, 56px); margin: 0; border-bottom: 1px solid #e2e8f0; border-radius: 0; }
  .report-section:last-child { border-bottom: none; }
  .eyebrow { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); margin-bottom: 8px; }
  h1 { font-size: 32px; margin: 0 0 12px; letter-spacing: -0.02em; }
  h2 { font-size: 20px; margin: 0 0 12px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; background: #f8fafc; }
  .kpi-label { font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-value { font-size: 26px; font-weight: 700; margin-top: 4px; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
  th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid #e2e8f0; }
  th { color: #64748b; font-weight: 600; font-size: 12px; text-transform: uppercase; }
  @media print {
    body { background: #fff; padding: 0; }
    .report-shell { border: none; padding: 0; max-width: 100%; }
    .kpi, .report-section { break-inside: avoid; }
  }
</style>
</head>
<body>
  <main class="report-shell">
    <section class="report-section" data-section-title="Executive Overview">
      <div class="eyebrow">Business Report</div>
      <h1>Weekly Business Snapshot</h1>
      <p>Executive summary built from live BusinessKit records.</p>
    </section>
    <section class="report-section kpis" data-section-title="Key Metrics">
      <div class="kpi"><div class="kpi-label">Revenue</div><div class="kpi-value">$24,800</div></div>
      <div class="kpi"><div class="kpi-label">Orders</div><div class="kpi-value">148</div></div>
    </section>
  </main>
</body>
</html>
```

---

## 2. Presentation Slides (`type: "slides"`)

- Every slide is `<section class="slide" data-section-title="...">` fixed strictly to `width: 1920px; height: 1080px; box-sizing: border-box;`.
- Put optional speaker notes inside `<aside class="notes">...</aside>` inside each `<section class="slide">` (automatically stripped from published output).
- **Do NOT** embed viewport-scaling or ArrowLeft/ArrowRight navigation `<script>` tags — BusinessKit injects the presentation HUD/runtime automatically on present & publish.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Quarterly Review Deck</title>
<style>
  :root { --slide-bg: linear-gradient(135deg, #09090b 0%, #111827 100%); --accent: #818cf8; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #09090b; color: #f8fafc; font-family: Inter, system-ui, sans-serif; }
  section.slide {
    width: 1920px; height: 1080px; padding: 96px 120px;
    display: flex; flex-direction: column; justify-content: center;
    background: var(--slide-bg); position: relative;
  }
  .badge { font-size: 24px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); font-weight: 700; margin-bottom: 24px; }
  h1 { font-size: 92px; line-height: 1.06; margin: 0 0 28px; font-weight: 800; }
  p { font-size: 36px; line-height: 1.45; color: #cbd5e1; max-width: 1320px; margin: 0; }
</style>
</head>
<body>
  <section class="slide" data-section-title="Title Slide">
    <div class="badge">Presentation</div>
    <h1>Q4 Priorities</h1>
    <p>Key initiatives, metrics, and delivery milestones.</p>
    <aside class="notes">Open with Q4 summary highlights.</aside>
  </section>
</body>
</html>
```

---

## 3. Social Carousels (`type: "carousel"`)

- Pass `domain: "social"` and structured `metadata` when creating carousels:
  `metadata: { aspectRatio: "4:5", platform: "linkedin", caption: "...", signatureName: "...", signatureHandle: "..." }`.
- Supported `section.slide` dimensions:
  - `4:5` (default LinkedIn/Instagram): `1080px x 1350px`
  - `1:1`: `1080px x 1080px`
  - `9:16`: `1080px x 1920px`
  - `16:9`: `1920px x 1080px`
- Keep a consistent `<footer class="slide-signature">` across every card.

---

## 4. Review Notes & Surgical Editing (`data-comment`, `data-hf-id`)

- Users pin notes directly on elements or slides using `data-comment="..."`.
- Workflow:
  1. Call `artifact_get(id)` to read the latest `rev` and `html`.
  2. When context provides `selected_data_hf_id="..."`, anchor `old_str` on that exact element and preserve `data-hf-id`.
  3. Apply targeted changes with `artifact_edit(id, base_rev, edits)` and remove the resolved `data-comment="..."` attribute.
  4. On `{ conflict: true }`, inspect `current.rev` and `current.html` before retrying.
