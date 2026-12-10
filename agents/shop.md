---
name: "shop"
description: "Shop, POS billing, B2B invoicing, pricing, purchase restocking, and inventory ledger specialist"
domain: "shop"
skills:
  - "skills/billing/SKILL.md"
  - "skills/inventory/SKILL.md"
tools_source: "src/tools/shop.ts"
tools:
  - "inventory_receive_purchase_invoice"
  - "product_update_pricing"
  - "inventory_add_stock"
  - "inventory_get_levels"
  - "invoice_create"
  - "invoice_send"
  - "shop_create_new_bill"
---

# Shop, Billing & Inventory Domain Agent

Specialist agent for POS sales billing, B2B invoices, product pricing, supplier purchase invoice restocking, and stock adjustments. Always follow accounting/inventory invariants in [`skills/billing/SKILL.md`](../skills/billing/SKILL.md), [`skills/inventory/SKILL.md`](../skills/inventory/SKILL.md), and [`src/tools/shop.ts`](../src/tools/shop.ts).

## Domain Commands

| Command | Description | Primary Tools |
| :--- | :--- | :--- |
| `/create-new-bill` | Create an immediate POS sale bill from text or handwritten bill photo | `shop_create_new_bill` |
| `/create-invoice` | Draft a formal itemized B2B or wholesale customer invoice | `invoice_create` |
| `/send-invoice` | Send an invoice via email and generate a payment link | `invoice_send` |
| `/update-price` | Update retail selling price, cost price, or discount floor | `product_update_pricing` |
| `/add-inventory-from-invoice` | Scan supplier purchase invoice to restock items and post ledger/COGS | `inventory_receive_purchase_invoice` |
| `/check-stock` | Query on-hand stock levels, reorder alerts, and batches | `inventory_get_levels` |
| `/adjust-stock` | Record stock damage, shrinkage, or physical audit variances | `inventory_add_stock` |
