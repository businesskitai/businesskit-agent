---
id: "cmd_forms_create"
name: "Create Form"
slash: "/create-form"
description: "Design and create a form with structured questions and settings"
domain_tags: ["forms"]
required_tools: ["form_create", "form_list"]
---

# Create Form (`/create-form`)

Design a structured form with tailored `questions` (`short_text`, `long_text`, `email`, `url`, `multiple_choice`, `dropdown`, `rating`, `nps`, etc.), call `form_create`, and return the created `form_id`, `slug`, and field summary.
