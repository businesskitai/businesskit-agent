# BusinessKit Agent Skills

Declarative workflow skills that guide agents in using BusinessKit's native Model Context Protocol (MCP) server.

Skills load on demand based on task context—never load all skills simultaneously.

## Domain Workflow Skills (MCP Tools)

| Skill | Directory | Core MCP Tools | Purpose |
| :--- | :--- | :--- | :--- |
| **Universal CMS** | `cms/` | `blog_post_create`, `content_list`, `content_get`, `content_update`, `content_delete`, `content_reorder`, `collection_list`, `collection_create`, `collection_update`, `collection_reorder`, `collection_delete` | Blog posts, newsletters, guides, notes, collections (`order_index`), soft-archiving, and universal TipTap HTML blocks. |
| **Docs & Knowledge Base** | `docs/` | `blog_post_create`, `content_list`, `content_get`, `content_update`, `content_reorder`, `collection_list`, `collection_create`, `collection_update`, `collection_reorder` | Technical documentation, ordered collection hierarchy (`order_index`), and knowledge base articles (`cat_32`). |
| **Visual Pages** | `pages/` | `page_create`, `page_get`, `page_update`, `page_publish`, `page_list`, `component_create`, `component_list`, `component_get`, `page_get_section_schema` | Storefront and landing pages using native modular sections and custom components. |
| **Forms & Analytics** | `forms/` | `form_list`, `form_get`, `form_create`, `form_update`, `form_list_submissions`, `form_get_submission`, `form_get_summary`, `form_submission_to_crm` | Build forms with ordered questions, inspect submissions, analyze funnel/question summaries, and sync leads to CRM. |
| **Artifacts Studio** | `artifacts/` | `artifact_list`, `artifact_get`, `artifact_create`, `artifact_edit`, `artifact_publish`, `artifact_unpublish`, `artifact_render` | Self-contained HTML reports, 1920x1080 slide decks, and HyperFrames video compositions. |
| **Billing & POS** | `billing/` | `shop_create_new_bill`, `invoice_create`, `invoice_send` | Rapid POS sales receipts, handwritten bill parsing, and B2B invoices. |
| **Inventory** | `inventory/` | `inventory_receive_purchase_invoice`, `inventory_add_stock`, `inventory_get_levels` | Supplier purchase bills, automated restocking, stock adjustments, and moving average cost. |
| **CRM** | `crm/` | `contact_create`, `contact_update` | Customer, client, and vendor directory management and tagging. |
| **Inbox** | `inbox/` | `inbox_tool_set_category`, `inbox_tool_draft_reply`, `inbox_tool_schedule_send` | Email/DM triage, prompt-injection screening, draft replies, and approval gates. |
| **Agents & Analytics** | `agents/` | `agent_bot_list`, `agent_bot_create`, `agent_bot_update`, `agent_command_list`, `agent_command_create`, `agent_command_update`, `agent_analytics_get` | Custom AI bots (`@slug`), custom `/slash` commands, and token/spend cost analytics. |

## Content Craft & Brand Skills

| Skill | Directory | Purpose |
| :--- | :--- | :--- |
| **Brand Identity** | `brand/` | Calibrate brand voice, tone compass, and store context via `system_get_capabilities`. |
| **Humanizer** | `humanizer/` | De-AI patterns, remove repetitive AI writing signatures, and restore genuine human voice. |
| **Copywriting** | `copywriting/` | High-converting sales page copywriting with internal hostile validation. |
| **Social Content** | `social/` | Multi-platform social copy, thread creation, and engagement optimization. |
