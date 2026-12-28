---
id: "cmd_forms_analytics"
name: "Analyze Form Summary & Funnel"
slash: "/form-analytics"
description: "Analyze form conversion funnel, segments, NPS/choices, and open-ended takeaways"
domain_tags: ["forms"]
required_tools: ["form_list", "form_get_summary"]
---

# Analyze Form Summary & Funnel (`/form-analytics`)

Call `form_get_summary` on the requested form (or discover it via `form_list` first) and synthesize conversion funnel rates, device/country/UTM breakdowns, per-question distributions/NPS scores, and representative qualitative insights.
