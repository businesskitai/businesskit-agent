---
name: forms
description: Build and update forms with structured questions, inspect submissions, analyze funnel & per-question summary analytics, and sync qualified leads to CRM.
---

# Forms & Submissions Skill

Use this skill whenever designing lead-capture/survey forms, reviewing incoming responses, summarizing analytics, or promoting form respondents into the CRM.

## Core Tools
- **List & Inspect**: `form_list`, `form_get(form_id, include_recent_submissions?)`
- **Create & Update**: `form_create(title, slug?, questions?, ...)`, `form_update(form_id, ..., questions?)`
- **Submissions**: `form_list_submissions(form_id, status?, search?, since_days?, limit?, offset?)`, `form_get_submission(submission_id)`
- **Summary Analytics**: `form_get_summary(form_id, since_days?, sample_limit?)`
- **CRM Promotion**: `form_submission_to_crm(submission_id, tags?, status?, notes?)`

## Best Practices
1. Choose clear question types (`short_text`, `long_text`, `email`, `url`, `phone`, `number`, `multiple_choice`, `single_select`, `multi_select`, `dropdown`, `checkbox`, `rating`, `nps`, `yes_no`, `date`).
2. Before giving analytics insights, run `form_get_summary` to cite exact view -> start -> completion rates, device/country/UTM breakdowns, choice distributions, NPS/rating scores, and sample text answers.
3. Never try to delete submissions (append-only ledger). Archive old forms using `form_update(form_id, archived: true)`.
4. When triaging applicants or leads, use `form_submission_to_crm` to create/enrich the CRM contact with `form:<slug>` tags and log the Q&A summary on their timeline.
