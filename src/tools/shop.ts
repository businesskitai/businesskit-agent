// src/tools/shop.ts
// Shop & Inventory MCP Tools: Purchases, Restocks, Levels, Pricing, and Invoicing

import { execute, generateId, generateSku, query } from '../db.js';
import type { ToolDefinition, ToolContext } from './types.js';
import {
  formatCandidateSummary,
  matchCatalogItem,
  recordVendorItemAlias,
  sanitizeCatalogItemName,
  type MatchedItem,
} from './shop-match.js';

function parseDateToTimestamp(raw?: unknown): number {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      let m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      if (m) {
        return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 1000);
      }
      m = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
      if (m) {
        const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
        return Math.floor(Date.UTC(y, Number(m[2]) - 1, Number(m[1])) / 1000);
      }
      const normalized = trimmed.replace(/(\d+)(st|nd|rd|th)\b/gi, '$1');
      const parsed = Date.parse(`${normalized} UTC`);
      if (!Number.isNaN(parsed)) {
        return Math.floor(parsed / 1000);
      }
    }
  }
  return Math.floor(Date.now() / 1000);
}

function normalizeSlugBase(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'item';
}

async function resolveOrCreateWarehouse(profileId: string, location?: string): Promise<{ id: string; name: string }> {
  const trimmed = typeof location === 'string' ? location.trim() : '';
  if (trimmed) {
    const matched = await query<{ id: string; name: string }>(
      'SELECT id, name FROM shop_warehouses WHERE profile_id = ? AND is_active = 1 AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1',
      [profileId, trimmed, `%${trimmed}%`]
    );
    if (matched.length > 0) return matched[0];

    const warehouseId = generateId('wh');
    await execute(
      "INSERT INTO shop_warehouses (id, profile_id, name, warehouse_type, is_default, is_active) VALUES (?, ?, ?, 'store', 0, 1)",
      [warehouseId, profileId, trimmed]
    );
    return { id: warehouseId, name: trimmed };
  }

  const defaults = await query<{ id: string; name: string }>(
    'SELECT id, name FROM shop_warehouses WHERE profile_id = ? AND is_active = 1 ORDER BY is_default DESC, name ASC LIMIT 1',
    [profileId]
  );
  if (defaults.length > 0) return defaults[0];

  const warehouseId = generateId('wh');
  await execute(
    "INSERT INTO shop_warehouses (id, profile_id, name, warehouse_type, is_default, is_active) VALUES (?, ?, 'Main Warehouse', 'store', 1, 1)",
    [warehouseId, profileId]
  );
  return { id: warehouseId, name: 'Main Warehouse' };
}

async function nextDocNumber(profileId: string, docType: string, prefix: string): Promise<string> {
  const prefixWithDash = `${prefix}-`;
  const rows = await query<{ max_num: number }>(
    'SELECT COALESCE(MAX(CAST(SUBSTR(doc_number, ?) AS INTEGER)), 0) as max_num FROM shop_documents WHERE profile_id = ? AND doc_type = ? AND doc_number LIKE ?',
    [prefixWithDash.length + 1, profileId, docType, `${prefixWithDash}%`]
  );
  const seq = Number(rows[0]?.max_num || 0) + 1;
  return `${prefixWithDash}${String(seq).padStart(4, '0')}`;
}

async function getLedgerBalance(profileId: string, itemId: string, warehouseId: string): Promise<number> {
  const rows = await query<{ bal: number }>(
    'SELECT COALESCE(SUM(qty_in - qty_out), 0) as bal FROM shop_stock_ledger WHERE profile_id = ? AND item_id = ? AND warehouse_id = ?',
    [profileId, itemId, warehouseId]
  );
  return Number(rows[0]?.bal || 0);
}

async function insertUniqueShopItem(opts: {
  profileId: string;
  name: string;
  sku: string;
  price: number;
  costPrice: number;
  mrp?: number;
}): Promise<{ id: string; name: string }> {
  const cleanName = sanitizeCatalogItemName(opts.name) || opts.name.trim() || 'Item';
  const itemId = generateId('item');
  const baseSlug = `item-${normalizeSlugBase(cleanName)}`;
  const existingSlug = await query<{ id: string }>(
    'SELECT id FROM shop_items WHERE profile_id = ? AND slug = ? LIMIT 1',
    [opts.profileId, baseSlug]
  );
  const slug = existingSlug.length > 0 ? `${baseSlug}-${itemId.slice(-6)}` : baseSlug;

  await execute(
    `INSERT INTO shop_items (id, profile_id, name, sku, slug, cost_price, price, default_mrp, track_inventory, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, strftime('%s','now'), strftime('%s','now'))`,
    [itemId, opts.profileId, cleanName, opts.sku, slug, opts.costPrice, opts.price, opts.mrp || 0]
  );
  return { id: itemId, name: cleanName };
}

export const shopTools: ToolDefinition[] = [
  {
    name: 'inventory_receive_purchase_invoice',
    domain: 'shop',
    description:
      "Receive inventory items from a vendor purchase invoice, vendor bill, or restock shipment. Records a formal Goods Receipt / Purchase document (doc_type='goods_receipt'), auto-creates missing products in shop_items with clean 10-char alphanumeric SKUs (e.g. '7PKFJ7I5ND'), updates item cost prices, selling prices / markup % (shop_items.price), MRP (default_mrp), taxes, packaging, and logs stock ledger movements with movement_type 'purchase'.",
    inputSchema: {
      type: 'object',
      properties: {
        vendor_name: {
          type: 'string',
          description: "Supplier / Vendor company name (e.g. 'Sun Pharma Healthcare', 'Apple Inc.')",
        },
        invoice_number: {
          type: 'string',
          description: "Vendor's invoice or bill number (e.g. 'INV-MED-44021', 'INV-APL-2026-089')",
        },
        invoice_date: {
          type: 'string',
          description: "Invoice date (e.g. '2026-09-11' or ISO date), optional.",
        },
        location: {
          type: 'string',
          description: 'Warehouse / store name, optional (defaults to Main Warehouse).',
        },
        media_id: {
          type: 'string',
          description: 'Associated media/attachment ID from uploaded invoice document, optional.',
        },
        confirm_create_new: {
          type: 'boolean',
          description:
            'Set true ONLY after user confirms creating a brand-new product when NEEDS_PRODUCT_CONFIRMATION lists similar existing items.',
        },
        default_markup_pct: {
          type: 'number',
          description:
            'Default markup % applied to cost_price to compute selling price for shop_items.price (e.g. 20 for cost + 20%), optional.',
        },
        grand_total: {
          type: 'number',
          description:
            'Total final invoice payable amount (after discounts and taxes, e.g. 5091.84), optional.',
        },
        subtotal: {
          type: 'number',
          description: 'Pre-tax/discount subtotal, optional.',
        },
        payment_status: {
          type: 'string',
          enum: ['paid', 'due', 'partial', 'confirmed'],
          description:
            "Payment status of the invoice, optional (defaults to 'confirmed' or 'paid' if paid).",
        },
        payment_method: {
          type: 'string',
          description: "Payment method (e.g. 'cash', 'bank_transfer', 'upi', 'credit'), optional.",
        },
        payment_terms: {
          type: 'string',
          description: "Payment terms (e.g. 'Net 30', 'Net 15', 'Immediate', 'Due on Receipt'), optional.",
        },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item: {
                type: 'string',
                description: "Item SKU, ID, or product name (e.g. 'URISPAS TAB', 'Apple Mac Mini', '7PKFJ7I5ND')",
              },
              sku: {
                type: 'string',
                description: 'Explicit product SKU code if provided on bill, optional.',
              },
              quantity: {
                type: 'number',
                description: 'Billed quantity received (e.g. 50, 10)',
              },
              free_qty: {
                type: 'number',
                description: "Free scheme quantity (e.g. 5 for 'buy 50 get 5 free'), optional.",
              },
              unit_cost: {
                type: 'number',
                description: 'Unit cost price before discount/tax (optional if cost_price given).',
              },
              cost_price: {
                type: 'number',
                description: 'Net unit purchase cost price after line discounts.',
              },
              selling_price: {
                type: 'number',
                description: 'Selling price to update on shop_items.price (optional).',
              },
              price: {
                type: 'number',
                description: 'Alias for selling_price (optional).',
              },
              markup_pct: {
                type: 'number',
                description: 'Markup percentage on cost_price (optional).',
              },
              mrp: {
                type: 'number',
                description: 'Maximum Retail Price (default_mrp), optional.',
              },
              tax_pct: {
                type: 'number',
                description: 'GST / Tax percentage (e.g. 12 for 12% GST), optional.',
              },
              batch_number: {
                type: 'string',
                description: 'Batch / Lot number (e.g. ' + "'B2401', optional.",
              },
              expiry_date: {
                type: 'string',
                description: "Expiry date string (e.g. '2026-12', '12/26'), optional.",
              },
              confirm_create_new: {
                type: 'boolean',
                description: 'Override duplicate guard for this specific line item only after user confirms.',
              },
            },
            required: ['item', 'quantity'],
          },
          description: 'List of items received on the purchase invoice',
        },
        notes: { type: 'string', description: 'Optional notes or comments.' },
      },
      required: ['vendor_name', 'line_items'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const { vendor_name, line_items, invoice_number, location, default_markup_pct } = args;
      const profileId = ctx.profileId;
      const globalConfirm = Boolean(args.confirm_create_new);

      // 1. Pre-flight vendor read (create only after line-item duplicate check passes)
      const existingVendors = await query<{ id: string }>(
        'SELECT id FROM shop_vendors WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1',
        [profileId, vendor_name.trim(), `%${vendor_name.trim()}%`]
      );
      let vendorId: string | undefined = existingVendors.length > 0 ? existingVendors[0].id : undefined;

      // 2. Atomic pre-flight catalog match (Layer 2 duplicate guard)
      type PreResolvedGrn =
        | { kind: 'matched'; item: MatchedItem }
        | { kind: 'create_new' };
      const preResolved: PreResolvedGrn[] = [];
      const confirmationPrompts: string[] = [];

      for (let idx = 0; idx < line_items.length; idx += 1) {
        const line = line_items[idx];
        const itemRef = String(line.item || line.item_name || '').trim();
        if (!itemRef) {
          throw new Error(`Line ${idx + 1}: item name/SKU is required.`);
        }
        const explicitSku = line.sku ? String(line.sku).trim() : undefined;
        const barcode = line.barcode ? String(line.barcode).trim() : undefined;
        const lineConfirm = Boolean(line.confirm_create_new) || globalConfirm;

        const outcome = await matchCatalogItem({
          profileId,
          queryRef: itemRef,
          explicitSku,
          barcode,
          vendorId,
          allowSingleTokenSuperset: false,
        });

        if (outcome.kind === 'exact') {
          preResolved.push({ kind: 'matched', item: outcome.item });
        } else if (outcome.kind === 'ambiguous') {
          if (lineConfirm) {
            preResolved.push({ kind: 'create_new' });
          } else {
            confirmationPrompts.push(
              `Line ${idx + 1} ('${itemRef}') matches similar existing catalog item(s): ${formatCandidateSummary(outcome.candidates, 'price')}`
            );
            preResolved.push({ kind: 'create_new' });
          }
        } else {
          preResolved.push({ kind: 'create_new' });
        }
      }

      if (confirmationPrompts.length > 0) {
        throw new Error(
          `NEEDS_PRODUCT_CONFIRMATION: Possible duplicate product(s) found before saving this purchase invoice:\n${confirmationPrompts.join('\n')}\nAsk the user whether each item should link to one of the existing SKU/names above (re-run using that exact SKU or item name) OR if it is genuinely a new product (re-run with confirm_create_new: true).`
        );
      }

      if (!vendorId) {
        vendorId = generateId('vend');
        await execute(
          'INSERT INTO shop_vendors (id, profile_id, name, payment_terms, is_active) VALUES (?, ?, ?, ?, 1)',
          [vendorId, profileId, vendor_name.trim(), args.payment_terms || 'Net 30']
        );
      }

      // 3. Resolve warehouse
      const wh = await resolveOrCreateWarehouse(profileId, location);
      const warehouseId = wh.id;
      const locName = wh.name;

      // 4. Sequential doc number
      const docNumber = await nextDocNumber(profileId, 'goods_receipt', 'GR');
      const docId = generateId('doc');

      let totalCost = 0;
      let totalQty = 0;
      const processedItems = [];

      // 5. Process line items
      for (let idx = 0; idx < line_items.length; idx += 1) {
        const line = line_items[idx];
        const rawItemRef = String(line.item || line.item_name || '').trim();
        const billedQty = Number(line.quantity || 0);
        const freeQty = Number(line.free_qty || 0);
        const totalLineQty = billedQty + freeQty;
        const costPrice = Number(line.cost_price || line.unit_cost || 0);
        const mrp = line.mrp ? Number(line.mrp) : undefined;
        let sellingPrice = line.selling_price || line.price ? Number(line.selling_price || line.price) : undefined;

        if (!sellingPrice && default_markup_pct && costPrice > 0) {
          sellingPrice = Math.round(costPrice * (1 + Number(default_markup_pct) / 100) * 100) / 100;
        }

        let itemId: string;
        let itemSku: string;
        let itemName = rawItemRef;

        const resolution = preResolved[idx];
        if (resolution.kind === 'matched') {
          itemId = resolution.item.id;
          itemName = resolution.item.name;
          itemSku = resolution.item.sku || generateSku();

          const updates: string[] = [];
          const updateParams: any[] = [];
          if (costPrice > 0) {
            updates.push('cost_price = ?');
            updateParams.push(costPrice);
          }
          if (sellingPrice && sellingPrice > 0) {
            updates.push('price = ?');
            updateParams.push(sellingPrice);
          }
          if (mrp && mrp > 0) {
            updates.push('default_mrp = ?');
            updateParams.push(mrp);
          }
          if (updates.length > 0) {
            updates.push("updated_at = strftime('%s','now')");
            updateParams.push(itemId, profileId);
            await execute(
              `UPDATE shop_items SET ${updates.join(', ')} WHERE id = ? AND profile_id = ?`,
              updateParams
            );
          }
        } else {
          const cleanNewName = sanitizeCatalogItemName(rawItemRef) || rawItemRef;
          itemSku = (
            line.sku ||
            (cleanNewName.length <= 16 && !cleanNewName.includes(' ') ? cleanNewName : generateSku())
          ).toUpperCase();
          const created = await insertUniqueShopItem({
            profileId,
            name: cleanNewName,
            sku: itemSku,
            costPrice,
            price: sellingPrice || costPrice,
            mrp: mrp || 0,
          });
          itemId = created.id;
          itemName = created.name;
        }

        await recordVendorItemAlias({
          profileId,
          vendorId,
          itemId,
          vendorLabel: rawItemRef,
          purchasePrice: costPrice,
        });

        // Ledger movement
        const prevBalance = await getLedgerBalance(profileId, itemId, warehouseId);
        const balanceAfter = prevBalance + totalLineQty;
        const ledgerId = generateId('stk');
        await execute(
          `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, balance_after, unit_cost, document_id, notes, created_at)
           VALUES (?, ?, ?, ?, 'purchase', ?, 0, ?, ?, ?, ?, strftime('%s','now'))`,
          [ledgerId, profileId, itemId, warehouseId, totalLineQty, balanceAfter, costPrice, docId, invoice_number ? `Purchase Inv: ${invoice_number}` : docNumber]
        );

        // Document line
        const lineId = generateId('line');
        const lineTotal = billedQty * costPrice;
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, description, qty, free_qty, unit_cost, unit_price, mrp, tax_rate_pct, line_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [
            lineId,
            profileId,
            docId,
            itemId,
            itemName,
            billedQty,
            freeQty,
            costPrice,
            sellingPrice || costPrice,
            mrp || 0,
            Number(line.tax_pct || 0),
            lineTotal,
          ]
        );

        totalCost += lineTotal;
        totalQty += totalLineQty;
        processedItems.push({ item_id: itemId, sku: itemSku, name: itemName, quantity: totalLineQty, cost_price: costPrice });
      }

      const finalGrandTotal = args.grand_total !== undefined ? Number(args.grand_total) : totalCost;
      const finalSubtotal = args.subtotal !== undefined ? Number(args.subtotal) : totalCost;
      const rawPayStatus = String(args.payment_status || 'confirmed').toLowerCase();
      const docStatus = rawPayStatus === 'paid' ? 'paid' : rawPayStatus === 'partial' ? 'partial' : 'confirmed';
      const amountPaid = docStatus === 'paid' ? finalGrandTotal : 0;
      const amountDue = Math.max(0, finalGrandTotal - amountPaid);
      const billDateTs = args.invoice_date ? parseDateToTimestamp(args.invoice_date) : Math.floor(Date.now() / 1000);
      const payMethod = args.payment_method || (docStatus === 'paid' ? 'cash' : 'credit');

      // 5. Create goods_receipt document
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, ref_number, doc_date, vendor_bill_date, vendor_id, warehouse_id, payment_method, media_id, subtotal, grand_total, amount_paid, amount_due, status, notes, created_at, updated_at)
         VALUES (?, ?, 'goods_receipt', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [
          docId,
          profileId,
          docNumber,
          invoice_number || null,
          billDateTs,
          billDateTs,
          vendorId,
          warehouseId,
          payMethod,
          args.media_id || null,
          finalSubtotal,
          finalGrandTotal,
          amountPaid,
          amountDue,
          docStatus,
          args.notes || '',
        ]
      );

      if (amountPaid > 0) {
        const payId = generateId('pay');
        await execute(
          `INSERT INTO shop_document_payments (id, profile_id, document_id, amount, currency, payment_mode, payment_date, notes)
           VALUES (?, ?, ?, ?, 'INR', ?, ?, 'Initial vendor payment')`,
          [payId, profileId, docId, amountPaid, payMethod, billDateTs]
        );
      }

      return {
        success: true,
        doc_id: docId,
        doc_number: docNumber,
        vendor_name: vendor_name,
        invoice_number: invoice_number || null,
        warehouse: locName,
        total_items: processedItems.length,
        total_quantity: totalQty,
        grand_total: finalGrandTotal,
        amount_paid: amountPaid,
        amount_due: amountDue,
        payment_status: docStatus,
        items: processedItems,
      };
    },
  },
  {
    name: 'product_update_pricing',
    domain: 'shop',
    description:
      'Directly update product pricing, selling price (shop_items.price), cost price (shop_items.cost_price), markup percentage, MRP, or discounts for an existing item by SKU, ID, or name.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: {
          type: 'string',
          description: "Item SKU, product name, or ID (e.g. '7PKFJ7I5ND', 'Apple Mac Mini', 'item_...')",
        },
        selling_price: { type: 'number', description: 'New selling price (shop_items.price), optional.' },
        price: { type: 'number', description: 'Alias for selling_price, optional.' },
        cost_price: { type: 'number', description: 'New cost / purchase price (shop_items.cost_price), optional.' },
        markup_pct: { type: 'number', description: 'Markup percentage on cost_price to compute selling price, optional.' },
        mrp: { type: 'number', description: 'Maximum Retail Price (default_mrp), optional.' },
        discount_pct: { type: 'number', description: 'Default discount percentage, optional.' },
      },
      required: ['sku'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const ref = String(args.sku).trim();
      const outcome = await matchCatalogItem({
        profileId,
        queryRef: ref,
        allowSingleTokenSuperset: true,
      });

      if (outcome.kind === 'not_found') {
        throw new Error(`Product not found with identifier: ${ref}`);
      }
      if (outcome.kind === 'ambiguous') {
        throw new Error(
          `NEEDS_PRODUCT_CONFIRMATION: Multiple active products match '${ref}': ${formatCandidateSummary(outcome.candidates, 'price')}. Re-run with the exact SKU.`
        );
      }

      const item = {
        id: outcome.item.id,
        name: outcome.item.name,
        sku: outcome.item.sku,
        price: outcome.item.price,
        cost_price: outcome.item.costPrice,
        default_mrp: outcome.item.mrp,
      };
      const updates: string[] = [];
      const params: any[] = [];

      let costPrice = item.cost_price;
      if (args.cost_price !== undefined) {
        costPrice = Number(args.cost_price);
        updates.push('cost_price = ?');
        params.push(costPrice);
      }

      let sellingPrice = args.selling_price !== undefined ? Number(args.selling_price) : args.price !== undefined ? Number(args.price) : undefined;
      if (sellingPrice === undefined && args.markup_pct !== undefined && costPrice > 0) {
        sellingPrice = Math.round(costPrice * (1 + Number(args.markup_pct) / 100) * 100) / 100;
      }
      if (sellingPrice !== undefined) {
        updates.push('price = ?');
        params.push(sellingPrice);
      }

      if (args.mrp !== undefined) {
        updates.push('default_mrp = ?');
        params.push(Number(args.mrp));
      }

      if (args.discount_pct !== undefined) {
        updates.push('discount_pct = ?');
        params.push(Number(args.discount_pct));
      }

      if (updates.length === 0) {
        return { success: true, message: 'No pricing updates specified.', item };
      }

      updates.push("updated_at = strftime('%s','now')");
      params.push(item.id, profileId);

      await execute(`UPDATE shop_items SET ${updates.join(', ')} WHERE id = ? AND profile_id = ?`, params);

      return {
        success: true,
        sku: item.sku,
        name: item.name,
        previous_price: item.price,
        new_price: sellingPrice ?? item.price,
        previous_cost: item.cost_price,
        new_cost: costPrice,
      };
    },
  },
  {
    name: 'inventory_add_stock',
    domain: 'shop',
    description:
      'Add or adjust stock quantity for a SKU, product name, or item ID. Use for restocks, counts, or corrections.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: "Item SKU, product name, or identifier (e.g. 'Apple Mac Mini', '2B4FYFAVIO')" },
        quantity_delta: { type: 'number', description: 'Positive to add stock, negative to remove.' },
        movement_type: {
          type: 'string',
          enum: ['purchase', 'adjustment'],
          description: "Type of movement: 'purchase' for vendor restock or 'adjustment' for manual count/correction (default: 'adjustment').",
        },
        unit_cost: { type: 'number', description: 'Unit purchase cost if applicable.' },
        vendor_name: { type: 'string', description: 'Vendor name if this is a purchase.' },
        invoice_number: { type: 'string', description: 'Invoice reference number if applicable.' },
        location: { type: 'string', description: 'Optional warehouse name or location tag.' },
      },
      required: ['sku', 'quantity_delta'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const ref = String(args.sku).trim();
      const delta = Number(args.quantity_delta);

      const outcome = await matchCatalogItem({
        profileId,
        queryRef: ref,
        allowSingleTokenSuperset: true,
      });

      let itemId: string;
      let itemName = sanitizeCatalogItemName(ref) || ref;
      let itemSku: string;

      if (outcome.kind === 'exact') {
        itemId = outcome.item.id;
        itemName = outcome.item.name;
        itemSku = outcome.item.sku;
      } else if (outcome.kind === 'ambiguous') {
        throw new Error(
          `NEEDS_PRODUCT_CONFIRMATION: Multiple active products match '${ref}': ${formatCandidateSummary(outcome.candidates, 'price')}. Re-run with the exact SKU.`
        );
      } else {
        itemSku = generateSku();
        const created = await insertUniqueShopItem({
          profileId,
          name: itemName,
          sku: itemSku,
          costPrice: Number(args.unit_cost || 0),
          price: Number(args.unit_cost || 0),
        });
        itemId = created.id;
        itemName = created.name;
      }

      // Warehouse
      const wh = await resolveOrCreateWarehouse(profileId, args.location);
      const warehouseId = wh.id;

      const qtyIn = delta > 0 ? delta : 0;
      const qtyOut = delta < 0 ? Math.abs(delta) : 0;
      const movementType = args.movement_type || 'adjustment';
      const prevWarehouseBal = await getLedgerBalance(profileId, itemId, warehouseId);
      const balanceAfter = prevWarehouseBal + delta;
      const ledgerId = generateId('stk');

      await execute(
        `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, balance_after, unit_cost, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
        [ledgerId, profileId, itemId, warehouseId, movementType, qtyIn, qtyOut, balanceAfter, args.unit_cost || 0, args.invoice_number || 'Stock Adjustment']
      );

      // Compute balance
      const balRes = await query<{ balance: number }>(
        'SELECT COALESCE(SUM(qty_in - qty_out), 0) as balance FROM shop_stock_ledger WHERE profile_id = ? AND item_id = ?',
        [profileId, itemId]
      );

      return {
        success: true,
        sku: itemSku,
        name: itemName,
        quantity_delta: delta,
        current_stock: Number(balRes[0]?.balance || 0),
        movement_type: movementType,
      };
    },
  },
  {
    name: 'inventory_get_levels',
    domain: 'shop',
    description: 'Look up current stock levels, optionally filtered by SKU or category.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'Optional SKU or product name to query specific item balance.' },
        category: { type: 'string', description: 'Optional category name filter.' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const rawFilter = args.sku ? String(args.sku).trim() : '';

      let sql = `
        SELECT i.id, i.name, i.sku, i.price, i.cost_price,
               COALESCE(i.default_mrp, 0) as mrp,
               COALESCE(i.barcode, '') as barcode,
               COALESCE(i.pack_size, '') as pack_size,
               COALESCE(SUM(l.qty_in - l.qty_out), 0) as stock_on_hand
        FROM shop_items i
        LEFT JOIN shop_stock_ledger l ON i.id = l.item_id AND l.profile_id = i.profile_id
        WHERE i.profile_id = ? AND COALESCE(i.archived, 0) = 0
      `;
      const params: any[] = [profileId];

      if (rawFilter) {
        const words = rawFilter.split(/\s+/).filter(Boolean);
        if (words.length > 0) {
          const wordClauses = words.map(
            () => "(i.name LIKE ? OR COALESCE(i.sku, '') LIKE ? OR COALESCE(i.barcode, '') LIKE ?)"
          );
          sql += ` AND (i.id = ? OR (${wordClauses.join(' AND ')}))`;
          params.push(rawFilter);
          for (const w of words) {
            const pat = `%${w}%`;
            params.push(pat, pat, pat);
          }
        }
      }

      sql += ' GROUP BY i.id ORDER BY i.name ASC LIMIT 100';

      const items = await query(sql, params);
      const ids = items.map((r: any) => r.id).filter(Boolean);
      const reservedMap = new Map<string, number>();
      const incomingMap = new Map<string, number>();

      if (ids.length > 0) {
        const ph = ids.map(() => '?').join(', ');
        try {
          const resRows = await query(
            `SELECT l.item_id, COALESCE(SUM(MAX(0, l.qty - COALESCE(l.qty_billed, 0))), 0) as qty
             FROM shop_document_lines l
             JOIN shop_documents d ON d.id = l.document_id AND d.profile_id = l.profile_id
             WHERE d.profile_id = ? AND d.doc_type IN ('sales_order', 'order')
               AND d.status IN ('confirmed', 'partial', 'pending_approval', 'open')
               AND l.item_id IN (${ph}) GROUP BY l.item_id`,
            [profileId, ...ids]
          );
          for (const r of resRows) reservedMap.set(r.item_id, Number(r.qty || 0));
        } catch {
          // Graceful fallback if profile schema not yet upgraded
        }
        try {
          const incRows = await query(
            `SELECT l.item_id, COALESCE(SUM(MAX(0, l.qty - COALESCE(l.qty_fulfilled, 0))), 0) as qty
             FROM shop_document_lines l
             JOIN shop_documents d ON d.id = l.document_id AND d.profile_id = l.profile_id
             WHERE d.profile_id = ? AND d.doc_type = 'purchase_order'
               AND d.status IN ('open', 'partial')
               AND l.item_id IN (${ph}) GROUP BY l.item_id`,
            [profileId, ...ids]
          );
          for (const r of incRows) incomingMap.set(r.item_id, Number(r.qty || 0));
        } catch {
          // Graceful fallback if profile schema not yet upgraded
        }
      }

      return {
        total: items.length,
        items: items.map((r: any) => {
          const onHand = Number(r.stock_on_hand || 0);
          const reserved = reservedMap.get(r.id) ?? 0;
          const incoming = incomingMap.get(r.id) ?? 0;
          return {
            id: r.id,
            name: r.name,
            sku: r.sku,
            selling_price: r.price,
            cost_price: r.cost_price,
            mrp: Number(r.mrp || 0),
            barcode: r.barcode || '',
            pack_size: r.pack_size || '',
            stock_on_hand: onHand,
            reserved,
            incoming,
            available: onHand - reserved,
          };
        }),
      };
    },
  },
  {
    name: 'invoice_create',
    domain: 'shop',
    description: 'Create and draft a customer sales invoice in the shop billing system.',
    inputSchema: {
      type: 'object',
      properties: {
        customer_name: { type: 'string', description: 'Customer name or company name' },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              description: { type: 'string' },
              quantity: { type: 'number' },
              unit_price: { type: 'number' },
            },
            required: ['description', 'quantity', 'unit_price'],
          },
        },
        due_date: { type: 'string', description: 'Due date in YYYY-MM-DD format' },
      },
      required: ['customer_name', 'line_items'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const { customer_name, line_items, due_date } = args;

      // Customer
      let customerId: string;
      const custs = await query<{ id: string }>(
        'SELECT id FROM shop_customers WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1',
        [profileId, customer_name.trim(), `%${customer_name.trim()}%`]
      );
      if (custs.length > 0) {
        customerId = custs[0].id;
      } else {
        customerId = generateId('cust');
        await execute(
          'INSERT INTO shop_customers (id, profile_id, name, is_active) VALUES (?, ?, ?, 1)',
          [customerId, profileId, customer_name.trim()]
        );
      }

      // Sequential invoice number
      const docNumber = await nextDocNumber(profileId, 'invoice', 'INV');
      const docId = generateId('doc');

      let grandTotal = 0;
      for (const line of line_items) {
        const desc = String(line.description || 'Item').trim();
        const qty = Number(line.quantity || 1);
        const unitPrice = Number(line.unit_price || 0);
        const lineTotal = qty * unitPrice;
        grandTotal += lineTotal;

        // shop_document_lines.item_id is NOT NULL — resolve active item or create cleanly with sanitized name
        const match = await matchCatalogItem({
          profileId,
          queryRef: desc,
          allowSingleTokenSuperset: true,
        });
        let itemId: string;
        if (match.kind === 'exact') {
          itemId = match.item.id;
        } else {
          const created = await insertUniqueShopItem({
            profileId,
            name: desc,
            sku: generateSku(),
            price: unitPrice,
            costPrice: 0,
          });
          itemId = created.id;
        }

        const lineId = generateId('line');
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, description, qty, unit_price, line_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [lineId, profileId, docId, itemId, desc, qty, unitPrice, lineTotal]
        );
      }

      const dueDateTs = due_date ? parseDateToTimestamp(due_date) : null;
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, customer_id, due_date, subtotal, grand_total, amount_paid, amount_due, status, notes, created_at, updated_at)
         VALUES (?, ?, 'invoice', ?, ?, ?, ?, ?, 0, ?, 'draft', ?, strftime('%s','now'), strftime('%s','now'))`,
        [docId, profileId, docNumber, customerId, dueDateTs, grandTotal, grandTotal, grandTotal, due_date ? `Due: ${due_date}` : '']
      );

      return {
        success: true,
        invoice_id: docId,
        invoice_number: docNumber,
        customer_name,
        grand_total: grandTotal,
        total: grandTotal,
        status: 'draft',
      };
    },
  },
  {
    name: 'invoice_send',
    domain: 'shop',
    description: 'Mark a sales invoice as sent/issued in the database (does not email or send anything to the customer). For recurring or scheduled work, call automation_create; do not schedule this yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        invoice_id: { type: 'string', description: "Invoice document ID or invoice number (e.g. 'doc_...' or 'INV-0001')" },
        recipient_email: { type: 'string', description: 'Customer email to send the invoice notification to' },
      },
      required: ['invoice_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const ref = String(args.invoice_id).trim();

      const docs = await query<{ id: string; doc_number: string; status: string }>(
        'SELECT id, doc_number, status FROM shop_documents WHERE profile_id = ? AND (id = ? OR doc_number = ?) LIMIT 1',
        [profileId, ref, ref]
      );

      if (docs.length === 0) {
        throw new Error(`Invoice not found with identifier: ${ref}`);
      }

      await execute(
        "UPDATE shop_documents SET status = 'sent', updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [docs[0].id, profileId]
      );

      return {
        success: true,
        invoice_id: docs[0].id,
        invoice_number: docs[0].doc_number,
        status: 'sent',
        recipient_email: args.recipient_email || null,
      };
    },
  },
  {
    name: 'shop_create_new_bill',
    domain: 'shop',
    description:
      'Create a new customer sale bill / sales invoice from natural-language or handwritten-bill input. Resolves or auto-creates items, records stock ledger movements (sale), and writes a SAL-NNNN document.',
    inputSchema: {
      type: 'object',
      properties: {
        customer_name: { type: 'string', description: "Customer name, company, or 'Counter Sale' for walk-in (optional)." },
        customer_id: { type: 'string', description: 'Existing customer ID if known (optional).' },
        bill_date: { type: 'string', description: 'Bill date in YYYY-MM-DD or human format (optional, defaults to today).' },
        payment_status: { type: 'string', enum: ['paid', 'due', 'credit'], description: "Payment status: 'paid', 'due'. Default: 'paid'." },
        payment_method: { type: 'string', description: "Payment method: 'cash', 'upi', 'bank_transfer', 'credit'. Default: 'cash'." },
        bill_discount_pct: { type: 'number', description: 'Optional bill-level discount % applied to total.' },
        bill_discount_amt: { type: 'number', description: 'Optional flat bill discount amount.' },
        confirm_create_new: {
          type: 'boolean',
          description:
            'Set true ONLY after user confirms adding a new product when NEEDS_PRODUCT_CONFIRMATION lists similar catalog items.',
        },
        notes: { type: 'string', description: 'Optional bill notes or remarks.' },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item: { type: 'string', description: "Product name, SKU, or ID (e.g. 'Tellzy 40 Tab', 'URISPAS TAB')." },
              qty: { type: 'number', description: 'Quantity to bill (e.g. 5, 10).' },
              price: { type: 'number', description: 'Custom unit selling price.' },
              unit_price: { type: 'number', description: 'Alias for price.' },
              rate: { type: 'number', description: 'Alias for price.' },
              discount_pct: { type: 'number', description: 'Line-level discount %.' },
              tax: { type: 'number', description: 'GST / Tax % for this line.' },
              mrp: { type: 'number', description: 'MRP for this item, optional.' },
              sku: { type: 'string', description: 'Explicit SKU code if provided.' },
              confirm_create_new: {
                type: 'boolean',
                description: 'Override duplicate guard for this specific line item only after user confirms.',
              },
            },
            required: ['item', 'qty'],
          },
          description: 'List of items on this bill.',
        },
      },
      required: ['line_items'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const rawCustomerName = args.customer_name?.trim() || '';
      const customerName = rawCustomerName || 'Counter Sale';
      const lineItems = args.line_items || [];
      const globalConfirm = Boolean(args.confirm_create_new);

      // Pre-flight line item matching BEFORE creating customer/doc/items
      type PreResolvedBill =
        | { kind: 'matched'; item: MatchedItem }
        | { kind: 'create_new' };
      const preResolved: PreResolvedBill[] = [];
      const confirmMsgs: string[] = [];

      for (let idx = 0; idx < lineItems.length; idx += 1) {
        const line = lineItems[idx];
        const itemRef = String(line.item || line.item_name || '').trim();
        if (!itemRef) {
          throw new Error(`Line ${idx + 1}: item name/SKU is required.`);
        }
        const rate = Number(line.price ?? line.unit_price ?? line.rate ?? 0);
        const explicitSku = line.sku ? String(line.sku).trim() : undefined;
        const lineConfirm = Boolean(line.confirm_create_new) || globalConfirm;

        const outcome = await matchCatalogItem({
          profileId,
          queryRef: itemRef,
          explicitSku,
          allowSingleTokenSuperset: true,
        });

        if (outcome.kind === 'exact') {
          preResolved.push({ kind: 'matched', item: outcome.item });
        } else if (outcome.kind === 'ambiguous') {
          if (lineConfirm) {
            if (rate > 0) {
              preResolved.push({ kind: 'create_new' });
            } else {
              throw new Error(
                `NEEDS_PRODUCT_CREATION: Product '${itemRef}' was not found in your catalog. Ask the user: "'${itemRef}' is not in your catalog yet. Should I add it? If yes, just tell me the selling price and I'll create the product and complete the bill for you."`
              );
            }
          } else {
            confirmMsgs.push(
              `Line ${idx + 1} ('${itemRef}') closely matches existing catalog product(s): ${formatCandidateSummary(outcome.candidates, 'price')}`
            );
            preResolved.push({ kind: 'create_new' });
          }
        } else {
          if (rate > 0) {
            preResolved.push({ kind: 'create_new' });
          } else {
            throw new Error(
              `NEEDS_PRODUCT_CREATION: Product '${itemRef}' was not found in your catalog. Ask the user: "'${itemRef}' is not in your catalog yet. Should I add it? If yes, just tell me the selling price and I'll create the product and complete the bill for you."`
            );
          }
        }
      }

      if (confirmMsgs.length > 0) {
        throw new Error(
          `NEEDS_PRODUCT_CONFIRMATION: Possible duplicate product(s) on this sale bill:\n${confirmMsgs.join('\n')}\nAsk the user which existing product to bill (re-run using its exact SKU or name) OR confirm adding a new product (re-run with confirm_create_new: true and its price).`
        );
      }

      // Resolve customer (leave customerId null for walk-in / Counter Sale)
      let customerId: string | null = args.customer_id ? String(args.customer_id).trim() || null : null;
      if (!customerId && rawCustomerName && rawCustomerName.toLowerCase() !== 'counter sale') {
        const custs = await query<{ id: string }>(
          'SELECT id FROM shop_customers WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1',
          [profileId, rawCustomerName, `%${rawCustomerName}%`]
        );
        if (custs.length > 0) {
          customerId = custs[0].id;
        } else {
          customerId = generateId('cust');
          await execute(
            'INSERT INTO shop_customers (id, profile_id, name, is_active) VALUES (?, ?, ?, 1)',
            [customerId, profileId, rawCustomerName]
          );
        }
      }

      // Warehouse
      const wh = await resolveOrCreateWarehouse(profileId);
      const warehouseId = wh.id;

      // Doc number
      const docNumber = await nextDocNumber(profileId, 'invoice', 'SAL');
      const docId = generateId('doc');

      let subtotal = 0;
      const billedItems = [];

      for (let idx = 0; idx < lineItems.length; idx += 1) {
        const line = lineItems[idx];
        const itemRef = String(line.item || line.item_name || '').trim();
        const qty = Number(line.qty || 1);
        let rate = Number(line.price ?? line.unit_price ?? line.rate ?? 0);
        const discountPct = Number(line.discount_pct || 0);

        let itemId: string;
        let itemSku: string;
        let itemName = itemRef;

        const resolution = preResolved[idx];
        if (resolution.kind === 'matched') {
          itemId = resolution.item.id;
          itemName = resolution.item.name;
          itemSku = resolution.item.sku;
          if (rate <= 0) {
            rate = resolution.item.price || 0;
          }
        } else {
          const cleanName = sanitizeCatalogItemName(itemRef) || itemRef;
          itemSku = String(line.sku || generateSku()).toUpperCase();
          const created = await insertUniqueShopItem({
            profileId,
            name: cleanName,
            sku: itemSku,
            price: rate,
            costPrice: 0,
            mrp: line.mrp ? Number(line.mrp) : 0,
          });
          itemId = created.id;
          itemName = created.name;
        }

        const discountedRate = rate * (1 - discountPct / 100);
        const lineTotal = Math.round(discountedRate * qty * 100) / 100;
        subtotal += lineTotal;

        // Stock deduction
        const prevBal = await getLedgerBalance(profileId, itemId, warehouseId);
        const balanceAfter = prevBal - qty;
        const ledgerId = generateId('stk');
        await execute(
          `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, balance_after, unit_cost, document_id, notes, created_at)
           VALUES (?, ?, ?, ?, 'sale', 0, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [ledgerId, profileId, itemId, warehouseId, qty, balanceAfter, rate, docId, `Bill ${docNumber}`]
        );

        // Line item
        const lineId = generateId('line');
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, description, qty, unit_price, discount_pct, line_total, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [lineId, profileId, docId, itemId, itemName, qty, rate, discountPct, lineTotal]
        );

        billedItems.push({ sku: itemSku, name: itemName, qty, unit_price: rate, total: lineTotal });
      }

      let finalTotal = subtotal;
      if (args.bill_discount_pct) {
        finalTotal = Math.round(subtotal * (1 - Number(args.bill_discount_pct) / 100) * 100) / 100;
      } else if (args.bill_discount_amt) {
        finalTotal = Math.max(0, subtotal - Number(args.bill_discount_amt));
      }
      const billDiscountAmt = Math.max(0, Math.round((subtotal - finalTotal) * 100) / 100);

      const rawBillDate = args.bill_date || args.doc_date || args.date || args.invoice_date;
      const docDateTs = parseDateToTimestamp(rawBillDate);
      const payStatusArg = String(args.payment_status || 'paid').toLowerCase();
      const payMethod = String(args.payment_method || (payStatusArg === 'paid' ? 'cash' : 'credit'));
      const amountPaid = payStatusArg === 'paid' ? finalTotal : 0;
      const amountDue = Math.max(0, finalTotal - amountPaid);
      const docStatus = payStatusArg === 'paid' ? 'paid' : 'confirmed';

      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, doc_date, vendor_bill_date, customer_id, warehouse_id, payment_method, subtotal, discount_amt, grand_total, amount_paid, amount_due, status, notes, created_at, updated_at)
         VALUES (?, ?, 'invoice', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [
          docId,
          profileId,
          docNumber,
          docDateTs,
          docDateTs,
          customerId,
          warehouseId,
          payMethod,
          subtotal,
          billDiscountAmt,
          finalTotal,
          amountPaid,
          amountDue,
          docStatus,
          args.notes || '',
        ]
      );

      if (amountPaid > 0) {
        const payId = generateId('pay');
        await execute(
          `INSERT INTO shop_document_payments (id, profile_id, document_id, amount, currency, payment_mode, payment_date, notes)
           VALUES (?, ?, ?, ?, 'INR', ?, ?, 'Bill settlement')`,
          [payId, profileId, docId, amountPaid, payMethod, docDateTs]
        );
      }

      return {
        success: true,
        doc_id: docId,
        doc_number: docNumber,
        doc_date: docDateTs,
        customer_name: customerName,
        payment_status: docStatus,
        payment_method: payMethod,
        subtotal,
        bill_discount_amt: billDiscountAmt,
        grand_total: finalTotal,
        final_total: finalTotal,
        amount_paid: amountPaid,
        amount_due: amountDue,
        items_count: billedItems.length,
        items: billedItems,
      };
    },
  },
  // ── PO Desk Agent Tools (Phase 6 — draft & read only; never approve or post) ──
  {
    name: 'po_list',
    domain: 'shop',
    description: 'List purchase orders for the active profile, optionally filtered by status.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter (draft, pending_approval, open, partial, received, closed, cancelled).' },
        limit: { type: 'integer', description: 'Max rows (default 50).' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const status = args.status && String(args.status).trim() !== 'all' ? String(args.status).trim() : null;
      const limit = Math.min(Math.max(Number(args.limit || 50), 1), 200);
      const rows = await query(
        `SELECT d.id, d.doc_number, d.vendor_id, v.name as vendor_name, d.status, d.grand_total, d.doc_date, d.requested_date
         FROM shop_documents d
         LEFT JOIN shop_vendors v ON v.id = d.vendor_id AND v.profile_id = d.profile_id
         WHERE d.profile_id = ? AND d.doc_type = 'purchase_order' AND (? IS NULL OR d.status = ?)
         ORDER BY d.created_at DESC LIMIT ?`,
        [ctx.profileId, status, status, limit]
      );
      return { count: rows.length, purchase_orders: rows };
    },
  },
  {
    name: 'po_get',
    domain: 'shop',
    description: 'Get a purchase order header and line items by ID or PO number.',
    inputSchema: {
      type: 'object',
      properties: {
        po_id: { type: 'string', description: 'PO ID or doc_number (e.g. PO-0001).' },
      },
      required: ['po_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const poRef = String(args.po_id || args.doc_number || '').trim();
      if (!poRef) throw new Error('Missing required field: po_id');
      const headers = await query(
        `SELECT d.id, d.doc_number, d.vendor_id, v.name as vendor_name, d.status, d.grand_total, d.notes, d.doc_date
         FROM shop_documents d
         LEFT JOIN shop_vendors v ON v.id = d.vendor_id AND v.profile_id = d.profile_id
         WHERE d.profile_id = ? AND d.doc_type = 'purchase_order' AND (d.id = ? OR d.doc_number = ?) LIMIT 1`,
        [ctx.profileId, poRef, poRef]
      );
      if (headers.length === 0) throw new Error(`Purchase order '${poRef}' not found`);
      const header = headers[0];
      const lines = await query(
        `SELECT l.id, l.item_id, i.name as item_name, l.qty, COALESCE(l.qty_fulfilled, 0) as qty_fulfilled,
                COALESCE(l.qty_billed, 0) as qty_billed, l.unit_price, l.line_total
         FROM shop_document_lines l
         LEFT JOIN shop_items i ON i.id = l.item_id AND i.profile_id = l.profile_id
         WHERE l.profile_id = ? AND l.document_id = ? ORDER BY l.sort_order ASC`,
        [ctx.profileId, header.id]
      );
      return { header, lines };
    },
  },
  {
    name: 'po_create_draft',
    domain: 'shop',
    description: 'Create a draft purchase order (never approves, sends, or posts).',
    inputSchema: {
      type: 'object',
      properties: {
        vendor_id: { type: 'string', description: 'Vendor ID in shop_vendors.' },
        notes: { type: 'string', description: 'Optional notes.' },
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item_id: { type: 'string' },
              qty: { type: 'number' },
              unit_price: { type: 'number' },
              tax_rate_pct: { type: 'number' },
            },
            required: ['item_id', 'qty', 'unit_price'],
          },
        },
      },
      required: ['vendor_id', 'lines'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const vendorId = String(args.vendor_id || '').trim();
      const lines = Array.isArray(args.lines) ? args.lines : [];
      if (!vendorId || lines.length === 0) throw new Error('vendor_id and non-empty lines are required');
      const maxRows = await query(
        `SELECT COALESCE(MAX(CAST(SUBSTR(doc_number, 4) AS INTEGER)), 0) as m
         FROM shop_documents WHERE profile_id = ? AND doc_type = 'purchase_order' AND doc_number LIKE 'PO-%'`,
        [ctx.profileId]
      );
      const nextNo = Number(maxRows[0]?.m || 0) + 1;
      const docNumber = `PO-${String(nextNo).padStart(4, '0')}`;
      const docId = generateId('po');
      const now = Math.floor(Date.now() / 1000);
      let grandTotal = 0;
      for (const l of lines) {
        const q = Number(l.qty || 1);
        const p = Number(l.unit_price || 0);
        const tx = Number(l.tax_rate_pct || 0);
        grandTotal += q * p * (1 + tx / 100);
      }
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, doc_date, vendor_id, channel, status, subtotal, taxable_amt, grand_total, amount_paid, amount_due, notes, created_at, updated_at)
         VALUES (?, ?, 'purchase_order', ?, ?, ?, 'dashboard', 'draft', ?, ?, ?, 0, ?, ?, ?, ?)`,
        [docId, ctx.profileId, docNumber, now, vendorId, grandTotal, grandTotal, grandTotal, grandTotal, args.notes || null, now, now]
      );
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const q = Number(l.qty || 1);
        const p = Number(l.unit_price || 0);
        const txPct = Number(l.tax_rate_pct || 0);
        const txb = q * p;
        const txAmt = txb * txPct / 100;
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, qty, unit_price, unit_cost, taxable_amt, tax_rate_pct, tax_amount, line_total, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [generateId('docl'), ctx.profileId, docId, String(l.item_id), q, p, p, txb, txPct, txAmt, txb + txAmt, i]
        );
      }
      return { id: docId, doc_number: docNumber, status: 'draft', grand_total: grandTotal };
    },
  },
  {
    name: 'sales_order_create_draft',
    domain: 'shop',
    description: 'Create a draft sales order (never confirms or invoices).',
    inputSchema: {
      type: 'object',
      properties: {
        customer_id: { type: 'string', description: 'Customer ID in shop_customers.' },
        customer_po_number: { type: 'string', description: "Customer's PO reference number." },
        notes: { type: 'string', description: 'Optional notes.' },
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item_id: { type: 'string' },
              qty: { type: 'number' },
              unit_price: { type: 'number' },
              tax_rate_pct: { type: 'number' },
            },
            required: ['item_id', 'qty', 'unit_price'],
          },
        },
      },
      required: ['customer_id', 'lines'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const customerId = String(args.customer_id || '').trim();
      const lines = Array.isArray(args.lines) ? args.lines : [];
      if (!customerId || lines.length === 0) throw new Error('customer_id and non-empty lines are required');
      const maxRows = await query(
        `SELECT COALESCE(MAX(CAST(SUBSTR(doc_number, 4) AS INTEGER)), 0) as m
         FROM shop_documents WHERE profile_id = ? AND doc_type = 'sales_order' AND doc_number LIKE 'SO-%'`,
        [ctx.profileId]
      );
      const nextNo = Number(maxRows[0]?.m || 0) + 1;
      const docNumber = `SO-${String(nextNo).padStart(4, '0')}`;
      const docId = generateId('so');
      const now = Math.floor(Date.now() / 1000);
      let grandTotal = 0;
      for (const l of lines) {
        const q = Number(l.qty || 1);
        const p = Number(l.unit_price || 0);
        const tx = Number(l.tax_rate_pct || 0);
        grandTotal += q * p * (1 + tx / 100);
      }
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, doc_date, customer_id, channel, service_mode, status, subtotal, taxable_amt, grand_total, amount_paid, amount_due, notes, created_at, updated_at)
         VALUES (?, ?, 'sales_order', ?, ?, ?, 'wholesale', 'delivery', 'draft', ?, ?, ?, 0, ?, ?, ?, ?)`,
        [docId, ctx.profileId, docNumber, now, customerId, grandTotal, grandTotal, grandTotal, grandTotal, args.notes || null, now, now]
      );
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const q = Number(l.qty || 1);
        const p = Number(l.unit_price || 0);
        const txPct = Number(l.tax_rate_pct || 0);
        const txb = q * p;
        const txAmt = txb * txPct / 100;
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, qty, unit_price, taxable_amt, tax_rate_pct, tax_amount, line_total, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [generateId('docl'), ctx.profileId, docId, String(l.item_id), q, p, txb, txPct, txAmt, txb + txAmt, i]
        );
      }
      return { id: docId, doc_number: docNumber, status: 'draft', grand_total: grandTotal };
    },
  },
  {
    name: 'intake_list',
    domain: 'shop',
    description: 'List PO Desk document intake queue items.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter (extracting, extracted, review, approved, rejected, failed).' },
        limit: { type: 'integer', description: 'Max rows (default 50).' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const status = args.status && String(args.status).trim() !== 'all' ? String(args.status).trim() : null;
      const limit = Math.min(Math.max(Number(args.limit || 50), 1), 200);
      const rows = await query(
        `SELECT id, kind, source, status, policy_decision, party_id, document_id, error, created_at
         FROM shop_intake WHERE profile_id = ? AND (? IS NULL OR status = ?)
         ORDER BY created_at DESC LIMIT ?`,
        [ctx.profileId, status, status, limit]
      );
      return { count: rows.length, items: rows };
    },
  },
  {
    name: 'intake_get',
    domain: 'shop',
    description: 'Get a single PO Desk document intake row with extracted/prepared JSON and warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        intake_id: { type: 'string' },
      },
      required: ['intake_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const id = String(args.intake_id || '').trim();
      if (!id) throw new Error('Missing required field: intake_id');
      const rows = await query(
        `SELECT id, kind, source, status, extracted_json, prepared_json, warnings_json, party_id, document_id, policy_decision, error
         FROM shop_intake WHERE profile_id = ? AND id = ? LIMIT 1`,
        [ctx.profileId, id]
      );
      if (rows.length === 0) throw new Error(`Intake '${id}' not found`);
      return rows[0];
    },
  },
  {
    name: 'doc_match_check',
    domain: 'shop',
    description: 'Run a read-only 2-way/3-way match check on a vendor bill against its PO and receipts.',
    inputSchema: {
      type: 'object',
      properties: {
        bill_id: { type: 'string', description: 'Vendor bill document ID.' },
      },
      required: ['bill_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const billId = String(args.bill_id || '').trim();
      if (!billId) throw new Error('Missing required field: bill_id');
      const bills = await query(
        `SELECT id, doc_number, parent_id, grand_total, status FROM shop_documents
         WHERE profile_id = ? AND id = ? AND doc_type = 'vendor_bill' LIMIT 1`,
        [ctx.profileId, billId]
      );
      if (bills.length === 0) throw new Error(`Vendor bill '${billId}' not found`);
      const bill = bills[0];
      const billLines = await query(
        `SELECT id, item_id, source_line_id, qty, unit_price FROM shop_document_lines
         WHERE profile_id = ? AND document_id = ?`,
        [ctx.profileId, billId]
      );
      if (!bill.parent_id) {
        return { bill_id: billId, bill_number: bill.doc_number, po_id: null, overall_status: 'pass', lines: billLines };
      }
      const poLines = await query(
        `SELECT id, item_id, qty, COALESCE(qty_fulfilled, 0) as qty_fulfilled, COALESCE(qty_billed, 0) as qty_billed, unit_price
         FROM shop_document_lines WHERE profile_id = ? AND document_id = ?`,
        [ctx.profileId, bill.parent_id]
      );
      const poById = new Map<string, any>(poLines.map((l: any) => [l.id, l]));
      const poByItem = new Map<string, any>(poLines.map((l: any) => [l.item_id, l]));
      let overall = 'pass';
      const checked = billLines.map((bl: any) => {
        const pl = (bl.source_line_id && poById.get(bl.source_line_id)) || poByItem.get(bl.item_id);
        if (!pl) { overall = 'exception'; return { bill_line_id: bl.id, item_id: bl.item_id, status: 'exception', reason: 'Not on PO' }; }
        const qtyOk = Number(pl.qty_billed) + Number(bl.qty) <= Number(pl.qty_fulfilled) + 0.005;
        const priceOk = Math.abs(Number(bl.unit_price) - Number(pl.unit_price)) <= 0.005;
        if (!qtyOk || !priceOk) overall = 'exception';
        return { bill_line_id: bl.id, item_id: bl.item_id, ordered_qty: pl.qty, received_qty: pl.qty_fulfilled, bill_qty: bl.qty, po_unit_price: pl.unit_price, bill_unit_price: bl.unit_price, qty_ok: qtyOk, price_ok: priceOk, status: qtyOk && priceOk ? 'pass' : 'exception' };
      });
      return { bill_id: billId, bill_number: bill.doc_number, po_id: bill.parent_id, overall_status: overall, lines: checked };
    },
  },
];
