// src/server.ts
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

// src/db.ts
import { createClient } from "@libsql/client";
import dotenv from "dotenv";
import { randomUUID } from "crypto";
dotenv.config();
var clientInstance = null;
var currentProfileId = process.env.PROFILE_ID || process.env.BK_PROFILE_ID || "";
var profileResolved = false;
function cleanVal(v) {
  if (!v) return "";
  const trimmed = v.trim();
  if (trimmed.includes("your-db") || trimmed.includes("your-database") || trimmed.includes("your-token") || trimmed.includes("your-turso-auth-token")) {
    return "";
  }
  return trimmed;
}
function getTursoConfig() {
  const url = cleanVal(process.env.TURSO_DATABASE_URL) || cleanVal(process.env.TURSO_URL) || cleanVal(process.env.BK_TURSO_URL) || cleanVal(process.env.DATABASE_URL);
  const writeToken = cleanVal(process.env.TURSO_AUTH_TOKEN) || cleanVal(process.env.TURSO_TOKEN) || cleanVal(process.env.BK_TURSO_TOKEN) || cleanVal(process.env.AUTH_TOKEN);
  const roToken = cleanVal(process.env.TURSO_READ_ONLY_TOKEN) || cleanVal(process.env.TURSO_RO_TOKEN);
  const isReadOnly = Boolean(
    !writeToken && roToken || process.env.READ_ONLY === "true" || process.env.TURSO_READONLY === "true"
  );
  const token = writeToken || roToken;
  if (!url || !token) {
    return null;
  }
  let normalizedUrl = url;
  if (normalizedUrl.startsWith("turso://")) {
    normalizedUrl = "https://" + normalizedUrl.slice(8);
  }
  return { url: normalizedUrl, token, readOnly: isReadOnly };
}
function isDbConfigured() {
  return getTursoConfig() !== null;
}
function isDbReadOnly() {
  const cfg = getTursoConfig();
  return cfg ? cfg.readOnly : false;
}
function getDbClient() {
  if (clientInstance) {
    return clientInstance;
  }
  const config = getTursoConfig();
  if (!config) {
    throw new Error(
      "Turso database credentials not configured. Please define TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your .env file or environment variables."
    );
  }
  clientInstance = createClient({
    url: config.url,
    authToken: config.token
  });
  return clientInstance;
}
async function getActiveProfileId() {
  if (currentProfileId) {
    return currentProfileId;
  }
  if (profileResolved || !isDbConfigured()) {
    currentProfileId = "default";
    return currentProfileId;
  }
  try {
    profileResolved = true;
    const client = getDbClient();
    const result = await client.execute("SELECT id FROM profiles LIMIT 1");
    if (result.rows.length > 0 && result.rows[0].id) {
      currentProfileId = String(result.rows[0].id);
      return currentProfileId;
    }
    const shopResult = await client.execute("SELECT profile_id FROM shop_items LIMIT 1");
    if (shopResult.rows.length > 0 && shopResult.rows[0].profile_id) {
      currentProfileId = String(shopResult.rows[0].profile_id);
      return currentProfileId;
    }
  } catch (err) {
    console.error('[DB] Profile lookup error (defaulting to "default"):', err?.message || err);
  }
  currentProfileId = "default";
  return currentProfileId;
}
function setActiveProfileId(id) {
  currentProfileId = id.trim();
  profileResolved = true;
}
async function query(sql, args = []) {
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return res.rows;
}
async function execute(sql, args = []) {
  if (isDbReadOnly()) {
    throw new Error(
      "Database is connected in read-only mode (read-only token). Write operations (INSERT, UPDATE, DELETE) are not permitted."
    );
  }
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return {
    rowsAffected: res.rowsAffected,
    lastInsertRowid: res.lastInsertRowid
  };
}
function generateId(prefix) {
  const cleanPrefix = prefix.endsWith("_") ? prefix : `${prefix}_`;
  return `${cleanPrefix}${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}
function generateSku() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let sku = "";
  for (let i = 0; i < 10; i++) {
    sku += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return sku;
}

// src/tools/shop.ts
var shopTools = [
  {
    name: "inventory_receive_purchase_invoice",
    domain: "shop",
    description: "Receive inventory items from a vendor purchase invoice, vendor bill, or restock shipment. Records a formal Goods Receipt / Purchase document (doc_type='goods_receipt'), auto-creates missing products in shop_items with clean 10-char alphanumeric SKUs (e.g. '7PKFJ7I5ND'), updates item cost prices, selling prices / markup % (shop_items.price), MRP (default_mrp), taxes, packaging, and logs stock ledger movements with movement_type 'purchase'.",
    inputSchema: {
      type: "object",
      properties: {
        vendor_name: {
          type: "string",
          description: "Supplier / Vendor company name (e.g. 'Sun Pharma Healthcare', 'Apple Inc.')"
        },
        invoice_number: {
          type: "string",
          description: "Vendor's invoice or bill number (e.g. 'INV-MED-44021', 'INV-APL-2026-089')"
        },
        invoice_date: {
          type: "string",
          description: "Invoice date (e.g. '2026-09-11' or ISO date), optional."
        },
        location: {
          type: "string",
          description: "Warehouse / store name, optional (defaults to Main Warehouse)."
        },
        media_id: {
          type: "string",
          description: "Associated media/attachment ID from uploaded invoice document, optional."
        },
        default_markup_pct: {
          type: "number",
          description: "Default markup % applied to cost_price to compute selling price for shop_items.price (e.g. 20 for cost + 20%), optional."
        },
        grand_total: {
          type: "number",
          description: "Total final invoice payable amount (after discounts and taxes, e.g. 5091.84), optional."
        },
        subtotal: {
          type: "number",
          description: "Pre-tax/discount subtotal, optional."
        },
        payment_status: {
          type: "string",
          enum: ["paid", "due", "partial", "confirmed"],
          description: "Payment status of the invoice, optional (defaults to 'confirmed' or 'paid' if paid)."
        },
        payment_method: {
          type: "string",
          description: "Payment method (e.g. 'cash', 'bank_transfer', 'upi', 'credit'), optional."
        },
        payment_terms: {
          type: "string",
          description: "Payment terms (e.g. 'Net 30', 'Net 15', 'Immediate', 'Due on Receipt'), optional."
        },
        line_items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item: {
                type: "string",
                description: "Item SKU, ID, or product name (e.g. 'URISPAS TAB', 'Apple Mac Mini', '7PKFJ7I5ND')"
              },
              sku: {
                type: "string",
                description: "Explicit product SKU code if provided on bill, optional."
              },
              quantity: {
                type: "number",
                description: "Billed quantity received (e.g. 50, 10)"
              },
              free_qty: {
                type: "number",
                description: "Free scheme quantity (e.g. 5 for 'buy 50 get 5 free'), optional."
              },
              unit_cost: {
                type: "number",
                description: "Unit cost price before discount/tax (optional if cost_price given)."
              },
              cost_price: {
                type: "number",
                description: "Net unit purchase cost price after line discounts."
              },
              selling_price: {
                type: "number",
                description: "Selling price to update on shop_items.price (optional)."
              },
              price: {
                type: "number",
                description: "Alias for selling_price (optional)."
              },
              markup_pct: {
                type: "number",
                description: "Markup percentage on cost_price (optional)."
              },
              mrp: {
                type: "number",
                description: "Maximum Retail Price (default_mrp), optional."
              },
              tax_pct: {
                type: "number",
                description: "GST / Tax percentage (e.g. 12 for 12% GST), optional."
              },
              batch_number: {
                type: "string",
                description: "Batch / Lot number (e.g. 'B2401', optional."
              },
              expiry_date: {
                type: "string",
                description: "Expiry date string (e.g. '2026-12', '12/26'), optional."
              }
            },
            required: ["item", "quantity"]
          },
          description: "List of items received on the purchase invoice"
        },
        notes: { type: "string", description: "Optional notes or comments." }
      },
      required: ["vendor_name", "line_items"]
    },
    handler: async (args, ctx) => {
      const { vendor_name, line_items, invoice_number, location, default_markup_pct } = args;
      const profileId = ctx.profileId;
      let vendorId;
      const existingVendors = await query(
        "SELECT id FROM shop_vendors WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, vendor_name.trim(), `%${vendor_name.trim()}%`]
      );
      if (existingVendors.length > 0) {
        vendorId = existingVendors[0].id;
      } else {
        vendorId = generateId("vend");
        await execute(
          "INSERT INTO shop_vendors (id, profile_id, name, payment_terms, is_active) VALUES (?, ?, ?, ?, 1)",
          [vendorId, profileId, vendor_name.trim(), args.payment_terms || "Net 30"]
        );
      }
      let warehouseId;
      const locName = location || "Main Warehouse";
      const existingWarehouses = await query(
        "SELECT id FROM shop_warehouses WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, locName, `%${locName}%`]
      );
      if (existingWarehouses.length > 0) {
        warehouseId = existingWarehouses[0].id;
      } else {
        warehouseId = generateId("wh");
        await execute(
          "INSERT INTO shop_warehouses (id, profile_id, name, warehouse_type, is_default, is_active) VALUES (?, ?, ?, ?, 1, 1)",
          [warehouseId, profileId, locName, "general"]
        );
      }
      const countRes = await query(
        "SELECT COUNT(*) as cnt FROM shop_documents WHERE profile_id = ? AND doc_type = 'goods_receipt'",
        [profileId]
      );
      const seq = Number(countRes[0]?.cnt || 0) + 1;
      const docNumber = `GR-${String(seq).padStart(4, "0")}`;
      const docId = generateId("doc");
      let totalCost = 0;
      let totalQty = 0;
      const processedItems = [];
      for (const line of line_items) {
        const itemRef = String(line.item || "").trim();
        const billedQty = Number(line.quantity || 0);
        const freeQty = Number(line.free_qty || 0);
        const totalLineQty = billedQty + freeQty;
        const costPrice = Number(line.cost_price || line.unit_cost || 0);
        const mrp = line.mrp ? Number(line.mrp) : void 0;
        let sellingPrice = line.selling_price || line.price ? Number(line.selling_price || line.price) : void 0;
        if (!sellingPrice && default_markup_pct && costPrice > 0) {
          sellingPrice = Math.round(costPrice * (1 + Number(default_markup_pct) / 100) * 100) / 100;
        }
        let itemId;
        let itemSku;
        let itemName = itemRef;
        const itemsFound = await query(
          "SELECT id, name, sku FROM shop_items WHERE profile_id = ? AND (sku = ? OR id = ? OR LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
          [profileId, itemRef, itemRef, itemRef, `%${itemRef}%`]
        );
        if (itemsFound.length > 0) {
          itemId = itemsFound[0].id;
          itemName = itemsFound[0].name;
          itemSku = itemsFound[0].sku || generateSku();
          const updates = [];
          const updateParams = [];
          if (costPrice > 0) {
            updates.push("cost_price = ?");
            updateParams.push(costPrice);
          }
          if (sellingPrice && sellingPrice > 0) {
            updates.push("price = ?");
            updateParams.push(sellingPrice);
          }
          if (mrp && mrp > 0) {
            updates.push("default_mrp = ?");
            updateParams.push(mrp);
          }
          if (updates.length > 0) {
            updates.push("updated_at = strftime('%s','now')");
            updateParams.push(itemId, profileId);
            await execute(
              `UPDATE shop_items SET ${updates.join(", ")} WHERE id = ? AND profile_id = ?`,
              updateParams
            );
          }
        } else {
          itemId = generateId("item");
          itemSku = (line.sku || (itemRef.length <= 16 && !itemRef.includes(" ") ? itemRef : generateSku())).toUpperCase();
          const slug = `item-${itemName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          await execute(
            `INSERT INTO shop_items (id, profile_id, name, sku, slug, cost_price, price, default_mrp, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, strftime('%s','now'), strftime('%s','now'))`,
            [itemId, profileId, itemName, itemSku, slug, costPrice, sellingPrice || costPrice, mrp || 0]
          );
        }
        const ledgerId = generateId("stk");
        await execute(
          `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, unit_cost, reference_type, reference_id, created_at)
           VALUES (?, ?, ?, ?, 'purchase', ?, 0, ?, 'goods_receipt', ?, strftime('%s','now'))`,
          [ledgerId, profileId, itemId, warehouseId, totalLineQty, costPrice, docId]
        );
        const lineId = generateId("line");
        const lineTotal = billedQty * costPrice;
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, description, quantity, unit_price, total_amount, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [lineId, profileId, docId, itemId, itemName, billedQty, costPrice, lineTotal]
        );
        totalCost += lineTotal;
        totalQty += totalLineQty;
        processedItems.push({ item_id: itemId, sku: itemSku, name: itemName, quantity: totalLineQty, cost_price: costPrice });
      }
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, vendor_id, warehouse_id, total, status, notes, created_at, updated_at)
         VALUES (?, ?, 'goods_receipt', ?, ?, ?, ?, ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [docId, profileId, docNumber, vendorId, warehouseId, totalCost, args.payment_status || "confirmed", args.notes || ""]
      );
      return {
        success: true,
        doc_id: docId,
        doc_number: docNumber,
        vendor_name,
        invoice_number: invoice_number || null,
        warehouse: locName,
        total_items: processedItems.length,
        total_quantity: totalQty,
        grand_total: totalCost,
        items: processedItems
      };
    }
  },
  {
    name: "product_update_pricing",
    domain: "shop",
    description: "Directly update product pricing, selling price (shop_items.price), cost price (shop_items.cost_price), markup percentage, MRP, or discounts for an existing item by SKU, ID, or name.",
    inputSchema: {
      type: "object",
      properties: {
        sku: {
          type: "string",
          description: "Item SKU, product name, or ID (e.g. '7PKFJ7I5ND', 'Apple Mac Mini', 'item_...')"
        },
        selling_price: { type: "number", description: "New selling price (shop_items.price), optional." },
        price: { type: "number", description: "Alias for selling_price, optional." },
        cost_price: { type: "number", description: "New cost / purchase price (shop_items.cost_price), optional." },
        markup_pct: { type: "number", description: "Markup percentage on cost_price to compute selling price, optional." },
        mrp: { type: "number", description: "Maximum Retail Price (default_mrp), optional." },
        discount_pct: { type: "number", description: "Default discount percentage, optional." }
      },
      required: ["sku"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.sku).trim();
      const items = await query(
        "SELECT id, name, sku, price, cost_price, default_mrp FROM shop_items WHERE profile_id = ? AND (sku = ? OR id = ? OR LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, ref, ref, ref, `%${ref}%`]
      );
      if (items.length === 0) {
        throw new Error(`Product not found with identifier: ${ref}`);
      }
      const item = items[0];
      const updates = [];
      const params = [];
      let costPrice = item.cost_price;
      if (args.cost_price !== void 0) {
        costPrice = Number(args.cost_price);
        updates.push("cost_price = ?");
        params.push(costPrice);
      }
      let sellingPrice = args.selling_price !== void 0 ? Number(args.selling_price) : args.price !== void 0 ? Number(args.price) : void 0;
      if (sellingPrice === void 0 && args.markup_pct !== void 0 && costPrice > 0) {
        sellingPrice = Math.round(costPrice * (1 + Number(args.markup_pct) / 100) * 100) / 100;
      }
      if (sellingPrice !== void 0) {
        updates.push("price = ?");
        params.push(sellingPrice);
      }
      if (args.mrp !== void 0) {
        updates.push("default_mrp = ?");
        params.push(Number(args.mrp));
      }
      if (updates.length === 0) {
        return { success: true, message: "No pricing updates specified.", item };
      }
      updates.push("updated_at = strftime('%s','now')");
      params.push(item.id, profileId);
      await execute(`UPDATE shop_items SET ${updates.join(", ")} WHERE id = ? AND profile_id = ?`, params);
      return {
        success: true,
        sku: item.sku,
        name: item.name,
        previous_price: item.price,
        new_price: sellingPrice ?? item.price,
        previous_cost: item.cost_price,
        new_cost: costPrice
      };
    }
  },
  {
    name: "inventory_add_stock",
    domain: "shop",
    description: "Add or adjust stock quantity for a SKU, product name, or item ID. Use for restocks, counts, or corrections.",
    inputSchema: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Item SKU, product name, or identifier (e.g. 'Apple Mac Mini', '2B4FYFAVIO')" },
        quantity_delta: { type: "number", description: "Positive to add stock, negative to remove." },
        movement_type: {
          type: "string",
          enum: ["purchase", "adjustment"],
          description: "Type of movement: 'purchase' for vendor restock or 'adjustment' for manual count/correction (default: 'adjustment')."
        },
        unit_cost: { type: "number", description: "Unit purchase cost if applicable." },
        vendor_name: { type: "string", description: "Vendor name if this is a purchase." },
        invoice_number: { type: "string", description: "Invoice reference number if applicable." },
        location: { type: "string", description: "Optional warehouse name or location tag." }
      },
      required: ["sku", "quantity_delta"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.sku).trim();
      const delta = Number(args.quantity_delta);
      const items = await query(
        "SELECT id, name, sku, cost_price FROM shop_items WHERE profile_id = ? AND (sku = ? OR id = ? OR LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, ref, ref, ref, `%${ref}%`]
      );
      let itemId;
      let itemName = ref;
      let itemSku;
      if (items.length > 0) {
        itemId = items[0].id;
        itemName = items[0].name;
        itemSku = items[0].sku;
      } else {
        itemId = generateId("item");
        itemSku = generateSku();
        const slug = `item-${ref.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        await execute(
          `INSERT INTO shop_items (id, profile_id, name, sku, slug, cost_price, price, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, strftime('%s','now'), strftime('%s','now'))`,
          [itemId, profileId, ref, itemSku, slug, args.unit_cost || 0, args.unit_cost || 0]
        );
      }
      const loc = args.location || "Main Warehouse";
      const whs = await query("SELECT id FROM shop_warehouses WHERE profile_id = ? LIMIT 1", [profileId]);
      const warehouseId = whs.length > 0 ? whs[0].id : "default";
      const qtyIn = delta > 0 ? delta : 0;
      const qtyOut = delta < 0 ? Math.abs(delta) : 0;
      const movementType = args.movement_type || (delta > 0 ? "adjustment" : "adjustment");
      const ledgerId = generateId("stk");
      await execute(
        `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, unit_cost, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
        [ledgerId, profileId, itemId, warehouseId, movementType, qtyIn, qtyOut, args.unit_cost || 0, args.invoice_number || "Stock Adjustment"]
      );
      const balRes = await query(
        "SELECT COALESCE(SUM(qty_in - qty_out), 0) as balance FROM shop_stock_ledger WHERE profile_id = ? AND item_id = ?",
        [profileId, itemId]
      );
      return {
        success: true,
        sku: itemSku,
        name: itemName,
        quantity_delta: delta,
        current_stock: Number(balRes[0]?.balance || 0),
        movement_type: movementType
      };
    }
  },
  {
    name: "inventory_get_levels",
    domain: "shop",
    description: "Look up current stock levels, optionally filtered by SKU or category.",
    inputSchema: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Optional SKU or product name to query specific item balance." },
        category: { type: "string", description: "Optional category name filter." }
      }
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const skuFilter = args.sku ? `%${String(args.sku).trim()}%` : null;
      let sql = `
        SELECT i.id, i.name, i.sku, i.price, i.cost_price,
               COALESCE(SUM(l.qty_in - l.qty_out), 0) as stock_on_hand
        FROM shop_items i
        LEFT JOIN shop_stock_ledger l ON i.id = l.item_id AND l.profile_id = i.profile_id
        WHERE i.profile_id = ?
      `;
      const params = [profileId];
      if (skuFilter) {
        sql += " AND (i.sku LIKE ? OR i.name LIKE ? OR i.id = ?)";
        params.push(skuFilter, skuFilter, args.sku.trim());
      }
      sql += " GROUP BY i.id ORDER BY i.name ASC LIMIT 100";
      const items = await query(sql, params);
      return {
        total: items.length,
        items: items.map((r) => ({
          id: r.id,
          name: r.name,
          sku: r.sku,
          selling_price: r.price,
          cost_price: r.cost_price,
          stock_on_hand: Number(r.stock_on_hand || 0)
        }))
      };
    }
  },
  {
    name: "invoice_create",
    domain: "shop",
    description: "Create and draft a customer sales invoice in the shop billing system.",
    inputSchema: {
      type: "object",
      properties: {
        customer_name: { type: "string", description: "Customer name or company name" },
        line_items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              description: { type: "string" },
              quantity: { type: "number" },
              unit_price: { type: "number" }
            },
            required: ["description", "quantity", "unit_price"]
          }
        },
        due_date: { type: "string", description: "Due date in YYYY-MM-DD format" }
      },
      required: ["customer_name", "line_items"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const { customer_name, line_items, due_date } = args;
      let customerId;
      const custs = await query(
        "SELECT id FROM shop_customers WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, customer_name.trim(), `%${customer_name.trim()}%`]
      );
      if (custs.length > 0) {
        customerId = custs[0].id;
      } else {
        customerId = generateId("cust");
        await execute(
          "INSERT INTO shop_customers (id, profile_id, name, customer_type, is_active) VALUES (?, ?, ?, ?, 1)",
          [customerId, profileId, customer_name.trim(), "individual"]
        );
      }
      const cntRes = await query(
        "SELECT COUNT(*) as cnt FROM shop_documents WHERE profile_id = ? AND doc_type = 'invoice'",
        [profileId]
      );
      const seq = Number(cntRes[0]?.cnt || 0) + 1;
      const docNumber = `INV-${String(seq).padStart(4, "0")}`;
      const docId = generateId("doc");
      let grandTotal = 0;
      for (const line of line_items) {
        const lineTotal = Number(line.quantity || 1) * Number(line.unit_price || 0);
        grandTotal += lineTotal;
        const lineId = generateId("line");
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, description, quantity, unit_price, total_amount, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [lineId, profileId, docId, line.description, line.quantity, line.unit_price, lineTotal]
        );
      }
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, customer_id, total, status, notes, created_at, updated_at)
         VALUES (?, ?, 'invoice', ?, ?, ?, 'draft', ?, strftime('%s','now'), strftime('%s','now'))`,
        [docId, profileId, docNumber, customerId, grandTotal, due_date ? `Due: ${due_date}` : ""]
      );
      return {
        success: true,
        invoice_id: docId,
        invoice_number: docNumber,
        customer_name,
        total: grandTotal,
        status: "draft"
      };
    }
  },
  {
    name: "invoice_send",
    domain: "shop",
    description: "Mark a sales invoice as issued and ready for customer dispatch.",
    inputSchema: {
      type: "object",
      properties: {
        invoice_id: { type: "string", description: "Invoice document ID or invoice number (e.g. 'doc_...' or 'INV-0001')" },
        recipient_email: { type: "string", description: "Customer email to send the invoice notification to" }
      },
      required: ["invoice_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.invoice_id).trim();
      const docs = await query(
        "SELECT id, doc_number, status FROM shop_documents WHERE profile_id = ? AND (id = ? OR doc_number = ?) LIMIT 1",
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
        status: "sent",
        recipient_email: args.recipient_email || null
      };
    }
  },
  {
    name: "shop_create_new_bill",
    domain: "shop",
    description: "Create a new customer sale bill / sales invoice from natural-language or handwritten-bill input. Resolves or auto-creates items, records stock ledger movements (sale), and writes a SAL-NNNN document.",
    inputSchema: {
      type: "object",
      properties: {
        customer_name: { type: "string", description: "Customer name, company, or 'Counter Sale' for walk-in (optional)." },
        customer_id: { type: "string", description: "Existing customer ID if known (optional)." },
        bill_date: { type: "string", description: "Bill date in YYYY-MM-DD or human format (optional, defaults to today)." },
        payment_status: { type: "string", enum: ["paid", "due", "credit"], description: "Payment status: 'paid', 'due'. Default: 'paid'." },
        payment_method: { type: "string", description: "Payment method: 'cash', 'upi', 'bank_transfer', 'credit'. Default: 'cash'." },
        bill_discount_pct: { type: "number", description: "Optional bill-level discount % applied to total." },
        bill_discount_amt: { type: "number", description: "Optional flat bill discount amount." },
        notes: { type: "string", description: "Optional bill notes or remarks." },
        line_items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item: { type: "string", description: "Product name, SKU, or ID (e.g. 'Tellzy 40 Tab', 'URISPAS TAB')." },
              qty: { type: "number", description: "Quantity to bill (e.g. 5, 10)." },
              price: { type: "number", description: "Custom unit selling price." },
              unit_price: { type: "number", description: "Alias for price." },
              rate: { type: "number", description: "Alias for price." },
              discount_pct: { type: "number", description: "Line-level discount %." },
              tax: { type: "number", description: "GST / Tax % for this line." },
              mrp: { type: "number", description: "MRP for this item, optional." },
              sku: { type: "string", description: "Explicit SKU code if provided." }
            },
            required: ["item", "qty"]
          },
          description: "List of items on this bill."
        }
      },
      required: ["line_items"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const customerName = args.customer_name?.trim() || "Counter Sale";
      const lineItems = args.line_items || [];
      let customerId;
      const custs = await query(
        "SELECT id FROM shop_customers WHERE profile_id = ? AND (LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
        [profileId, customerName, `%${customerName}%`]
      );
      if (custs.length > 0) {
        customerId = custs[0].id;
      } else {
        customerId = generateId("cust");
        await execute(
          "INSERT INTO shop_customers (id, profile_id, name, customer_type, is_active) VALUES (?, ?, ?, ?, 1)",
          [customerId, profileId, customerName, "walk_in"]
        );
      }
      const whs = await query("SELECT id FROM shop_warehouses WHERE profile_id = ? LIMIT 1", [profileId]);
      const warehouseId = whs.length > 0 ? whs[0].id : "default";
      const cntRes = await query(
        "SELECT COUNT(*) as cnt FROM shop_documents WHERE profile_id = ? AND doc_type = 'invoice' AND doc_number LIKE 'SAL-%'",
        [profileId]
      );
      const seq = Number(cntRes[0]?.cnt || 0) + 1;
      const docNumber = `SAL-${String(seq).padStart(4, "0")}`;
      const docId = generateId("doc");
      let subtotal = 0;
      const billedItems = [];
      for (const line of lineItems) {
        const itemRef = String(line.item || "").trim();
        const qty = Number(line.qty || 1);
        let rate = Number(line.price ?? line.unit_price ?? line.rate ?? 0);
        const discountPct = Number(line.discount_pct || 0);
        let itemId;
        let itemSku;
        let itemName = itemRef;
        const itemsFound = await query(
          "SELECT id, name, sku, price FROM shop_items WHERE profile_id = ? AND (sku = ? OR id = ? OR LOWER(name) = LOWER(?) OR name LIKE ?) LIMIT 1",
          [profileId, itemRef, itemRef, itemRef, `%${itemRef}%`]
        );
        if (itemsFound.length > 0) {
          itemId = itemsFound[0].id;
          itemName = itemsFound[0].name;
          itemSku = itemsFound[0].sku;
          if (rate <= 0) {
            rate = itemsFound[0].price || 0;
          }
        } else {
          itemId = generateId("item");
          itemSku = generateSku();
          const slug = `item-${itemName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          await execute(
            `INSERT INTO shop_items (id, profile_id, name, sku, slug, price, cost_price, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, strftime('%s','now'), strftime('%s','now'))`,
            [itemId, profileId, itemName, itemSku, slug, rate, 0]
          );
        }
        const discountedRate = rate * (1 - discountPct / 100);
        const lineTotal = Math.round(discountedRate * qty * 100) / 100;
        subtotal += lineTotal;
        const ledgerId = generateId("stk");
        await execute(
          `INSERT INTO shop_stock_ledger (id, profile_id, item_id, warehouse_id, movement_type, qty_in, qty_out, unit_cost, reference_type, reference_id, created_at)
           VALUES (?, ?, ?, ?, 'sale', 0, ?, ?, 'invoice', ?, strftime('%s','now'))`,
          [ledgerId, profileId, itemId, warehouseId, qty, rate, docId]
        );
        const lineId = generateId("line");
        await execute(
          `INSERT INTO shop_document_lines (id, profile_id, document_id, item_id, description, quantity, unit_price, total_amount, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`,
          [lineId, profileId, docId, itemId, itemName, qty, rate, lineTotal]
        );
        billedItems.push({ sku: itemSku, name: itemName, qty, unit_price: rate, total: lineTotal });
      }
      let finalTotal = subtotal;
      if (args.bill_discount_pct) {
        finalTotal = Math.round(subtotal * (1 - Number(args.bill_discount_pct) / 100) * 100) / 100;
      } else if (args.bill_discount_amt) {
        finalTotal = Math.max(0, subtotal - Number(args.bill_discount_amt));
      }
      await execute(
        `INSERT INTO shop_documents (id, profile_id, doc_type, doc_number, customer_id, warehouse_id, total, status, notes, created_at, updated_at)
         VALUES (?, ?, 'invoice', ?, ?, ?, ?, ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [docId, profileId, docNumber, customerId, warehouseId, finalTotal, args.payment_status || "paid", args.notes || ""]
      );
      return {
        success: true,
        doc_id: docId,
        doc_number: docNumber,
        customer_name: customerName,
        payment_status: args.payment_status || "paid",
        payment_method: args.payment_method || "cash",
        subtotal,
        final_total: finalTotal,
        items_count: billedItems.length,
        items: billedItems
      };
    }
  }
];

// src/tools/crm.ts
function nowTs() {
  return Math.floor(Date.now() / 1e3);
}
function parseTsOrDate(val) {
  if (val === null || val === void 0) return null;
  if (typeof val === "number" && Number.isFinite(val)) {
    return val > 2e10 ? Math.floor(val / 1e3) : Math.floor(val);
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 2e10 ? Math.floor(n / 1e3) : n;
  }
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : Math.floor(parsed / 1e3);
}
async function resolveContactId(profileId, ref) {
  const r = ref.trim();
  if (!r) throw new Error("Missing contact identifier");
  const exact = await query(
    `SELECT id, first_name, last_name, email, company FROM crm_contacts
     WHERE profile_id = ? AND archived = 0 AND (id = ? OR LOWER(email) = LOWER(?)) LIMIT 1`,
    [profileId, r, r]
  );
  if (exact.length > 0) {
    const row = exact[0];
    return {
      id: row.id,
      name: `${row.first_name || ""} ${row.last_name || ""}`.trim(),
      email: row.email ?? null,
      company: row.company ?? null
    };
  }
  const like = `%${r}%`;
  const fuzzy = await query(
    `SELECT id, first_name, last_name, email, company FROM crm_contacts
     WHERE profile_id = ? AND archived = 0
       AND (LOWER(first_name || ' ' || COALESCE(last_name,'')) LIKE LOWER(?) OR LOWER(first_name) LIKE LOWER(?))
     LIMIT 2`,
    [profileId, like, like]
  );
  if (fuzzy.length === 1) {
    const row = fuzzy[0];
    return {
      id: row.id,
      name: `${row.first_name || ""} ${row.last_name || ""}`.trim(),
      email: row.email ?? null,
      company: row.company ?? null
    };
  }
  if (fuzzy.length > 1) {
    throw new Error(`Multiple contacts matched '${r}'; pass exact contact_id or email`);
  }
  throw new Error(`Contact not found: ${r}`);
}
async function getCrmConfigVal(profileId, key) {
  const rows = await query(
    "SELECT config_val FROM crm_config WHERE profile_id = ? AND config_key = ? LIMIT 1",
    [profileId, key]
  );
  return rows[0]?.config_val ?? null;
}
async function queueApprovalItem(profileId, tool, title, args, reason, sources, sourceId, idemKey) {
  if (idemKey) {
    const cooldownRaw = await getCrmConfigVal(profileId, "crm.rejected_cooldowns");
    if (cooldownRaw) {
      try {
        const map = JSON.parse(cooldownRaw);
        if (typeof map[idemKey] === "number" && map[idemKey] > nowTs()) {
          return {
            status: "skipped_cooldown",
            action: tool,
            title,
            reason: "Previously rejected within cooldown window"
          };
        }
      } catch {
      }
    }
    const existing = await query(
      "SELECT id FROM agent_tasks WHERE profile_id = ? AND idempotency_key = ? AND status = 'awaiting_approval' LIMIT 1",
      [profileId, idemKey]
    );
    if (existing.length > 0) {
      return {
        approval_id: existing[0].id,
        status: "awaiting_approval",
        action: tool,
        title,
        deduped: true
      };
    }
  }
  const taskId = generateId("apr");
  const now = nowTs();
  const payload = JSON.stringify({ tool, args, reason, sources, cooldown_key: idemKey });
  await execute(
    `INSERT OR IGNORE INTO agent_tasks
     (id, agent_id, profile_id, title, input, status, task_type, source_id, idempotency_key, created_at, updated_at)
     VALUES (?, 'crm', ?, ?, ?, 'awaiting_approval', 'crm_approval', ?, ?, ?, ?)`,
    [taskId, profileId, title, payload, sourceId, idemKey, now, now]
  );
  return {
    approval_id: taskId,
    status: "awaiting_approval",
    action: tool,
    title,
    reason,
    sources
  };
}
async function loadBrandVoice(profileId) {
  let voice = null;
  try {
    const bf = await query(
      "SELECT brand_voice, about_me, working_style FROM brand_foundation WHERE profile_id = ? LIMIT 1",
      [profileId]
    );
    if (bf.length > 0) {
      const parts = [bf[0].brand_voice, bf[0].about_me, bf[0].working_style].map((x) => x ? String(x).trim() : "").filter(Boolean);
      if (parts.length > 0) voice = parts.join(" | ");
    }
  } catch {
  }
  return voice;
}
async function saveInboxDraftForContact(profileId, contactId, toEmail, threadIdOpt, mailboxIdOpt, subject, body) {
  if (!toEmail.trim()) {
    throw new Error("Contact has no email address \u2014 cannot create email draft");
  }
  let mailboxId = "";
  let fromAddr = "";
  if (mailboxIdOpt) {
    const mb = await query(
      "SELECT id, address FROM inbox_mailboxes WHERE id = ? AND profile_id = ? LIMIT 1",
      [mailboxIdOpt, profileId]
    );
    if (mb.length === 0) throw new Error(`Mailbox not found: ${mailboxIdOpt}`);
    mailboxId = mb[0].id;
    fromAddr = mb[0].address || "";
  } else {
    const mb = await query(
      `SELECT id, address FROM inbox_mailboxes WHERE profile_id = ? AND is_active = 1
       ORDER BY CASE WHEN purpose = 'general' THEN 0 ELSE 1 END, created_at ASC LIMIT 1`,
      [profileId]
    );
    if (mb.length === 0) throw new Error("No active mailbox configured in Inbox \u2014 connect a mailbox first");
    mailboxId = mb[0].id;
    fromAddr = mb[0].address || "";
  }
  const checkHeld = async (tid) => {
    const held = await query(
      `SELECT COUNT(*) as cnt FROM inbox_messages
       WHERE thread_id = ? AND profile_id = ? AND direction = 'in'
         AND screen_status IN ('suspicious', 'blocked')`,
      [tid, profileId]
    );
    if (Number(held[0]?.cnt || 0) > 0) {
      throw new Error("Refusing to draft on thread with suspicious/blocked inbound messages");
    }
  };
  let threadId = threadIdOpt || "";
  if (threadId) {
    await checkHeld(threadId);
  } else {
    const existingThreads = await query(
      `SELECT id FROM inbox_threads
       WHERE profile_id = ? AND linked_entity_type = 'contact' AND linked_entity_id = ?
       ORDER BY last_message_at DESC LIMIT 1`,
      [profileId, contactId]
    );
    if (existingThreads.length > 0) {
      threadId = existingThreads[0].id;
      await checkHeld(threadId);
    } else {
      threadId = generateId("th");
      const now2 = nowTs();
      await execute(
        `INSERT INTO inbox_threads
         (id, profile_id, mailbox_id, thread_key, subject, last_message_at,
          message_count, is_unread, state, linked_entity_type, linked_entity_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, 'awaiting', 'contact', ?, ?, ?)`,
        [threadId, profileId, mailboxId, `crm-draft-${threadId}`, subject, now2, contactId, now2, now2]
      );
    }
  }
  const msgId = generateId("msg");
  const now = nowTs();
  const msgHeader = `<${msgId}@businesskit.app>`;
  const toAddrs = JSON.stringify([toEmail.trim()]);
  const snippet = body.slice(0, 120);
  await execute(
    `INSERT INTO inbox_messages
     (id, profile_id, thread_id, mailbox_id, source_mailbox_id,
      provider_message_id, message_id_header, direction, author, from_addr,
      to_addrs, subject, snippet, body_text, body_status, send_status, screen_status,
      is_read, has_attachments, received_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'out', 'agent', ?, ?, ?, ?, ?, 'ready', 'draft', 'clean', 1, 0, ?, ?)`,
    [msgId, profileId, threadId, mailboxId, mailboxId, msgId, msgHeader, fromAddr, toAddrs, subject, snippet, body, now, now]
  );
  return {
    message_id: msgId,
    thread_id: threadId,
    mailbox_id: mailboxId,
    to: toEmail.trim(),
    subject,
    send_status: "draft",
    author: "agent",
    status: "draft_saved"
  };
}
var crmTools = [
  {
    name: "contact_create",
    domain: "crm",
    description: "Create a new contact or lead in the CRM.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Full name of the contact" },
        email: { type: "string", description: "Email address" },
        phone: { type: "string", description: "Phone number" },
        tags: { type: "array", items: { type: "string" } }
      },
      required: ["name"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const name = String(args.name || "").trim();
      const email = String(args.email || "").trim().toLowerCase() || null;
      const phone = String(args.phone || "").trim() || null;
      const company = String(args.company || "").trim() || null;
      const jobTitle = String(args.job_title || "").trim() || null;
      const notes = String(args.notes || "").trim() || null;
      const status = String(args.status || "lead");
      const source = String(args.source || "manual");
      const tags = JSON.stringify(args.tags || []);
      if (email) {
        const existing = await query(
          "SELECT id FROM crm_contacts WHERE profile_id = ? AND LOWER(email) = LOWER(?) LIMIT 1",
          [profileId, email]
        );
        if (existing.length > 0) {
          return { contact_id: existing[0].id, name, email, status: "already_exists" };
        }
      }
      const parts = name.split(/\s+/);
      const firstName = parts[0] || name;
      const lastName = parts.length > 1 ? parts.slice(1).join(" ") : null;
      const contactId = generateId("ct");
      await execute(
        `INSERT INTO crm_contacts
         (id, profile_id, first_name, last_name, email, phone, company, job_title, notes, tags,
          status, outreach_status, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, strftime('%s','now'), strftime('%s','now'))`,
        [contactId, profileId, firstName, lastName, email, phone, company, jobTitle, notes, tags, status, source]
      );
      return { contact_id: contactId, name, email, phone, status: "created" };
    }
  },
  {
    name: "contact_update",
    domain: "crm",
    description: "Update fields on an existing CRM contact.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email address" },
        fields: {
          type: "object",
          description: 'Partial fields to update, e.g. { "email": "...", "phone": "...", "company": "..." }'
        }
      },
      required: ["contact_id", "fields"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.contact_id).trim();
      const fields = args.fields || {};
      const contacts = await query(
        "SELECT id FROM crm_contacts WHERE profile_id = ? AND (id = ? OR LOWER(email) = LOWER(?)) LIMIT 1",
        [profileId, ref, ref]
      );
      if (contacts.length === 0) throw new Error(`Contact not found with identifier: ${ref}`);
      const contactId = contacts[0].id;
      const allowedTextCols = /* @__PURE__ */ new Set([
        "first_name",
        "last_name",
        "email",
        "phone",
        "company",
        "job_title",
        "website",
        "bio",
        "status",
        "outreach_status",
        "notes",
        "agent_notes",
        "tags",
        "next_action",
        "icp_match",
        "urgency",
        "buying_intent"
      ]);
      const allowedNumCols = /* @__PURE__ */ new Set(["lead_score", "next_follow_up_at"]);
      const updates = [];
      const params = [];
      for (const [k, v] of Object.entries(fields)) {
        if (v === null || v === void 0) continue;
        if (allowedTextCols.has(k)) {
          updates.push(`${k} = ?`);
          params.push(typeof v === "object" ? JSON.stringify(v) : String(v));
        } else if (allowedNumCols.has(k) && !Number.isNaN(Number(v))) {
          updates.push(`${k} = ?`);
          params.push(Number(v));
        }
      }
      if (updates.length === 0) return { contact_id: contactId, status: "no_changes" };
      updates.push("updated_at = strftime('%s','now')");
      params.push(contactId, profileId);
      await execute(`UPDATE crm_contacts SET ${updates.join(", ")} WHERE id = ? AND profile_id = ?`, params);
      return { contact_id: contactId, status: "updated", updated_fields: Object.keys(fields) };
    }
  },
  {
    name: "crm_search_contacts",
    domain: "crm",
    description: "Search CRM contacts by name, email, company, tag, status, or last-contacted timestamp range.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search across name, email, or company" },
        email: { type: "string", description: "Filter by email substring" },
        company: { type: "string", description: "Filter by company substring" },
        tag: { type: "string", description: "Filter by tag name" },
        status: { type: "string", enum: ["lead", "prospect", "customer", "churned"], description: "Lifecycle status filter" },
        last_contacted_before: { type: "string", description: "Unix timestamp or YYYY-MM-DD" },
        last_contacted_after: { type: "string", description: "Unix timestamp or YYYY-MM-DD" },
        limit: { type: "number", description: "Max contacts to return (default 20, max 50)" }
      }
    },
    handler: async (args, ctx) => {
      const conds = ["profile_id = ?", "archived = 0"];
      const params = [ctx.profileId];
      if (args.query) {
        conds.push("(LOWER(first_name || ' ' || COALESCE(last_name,'')) LIKE LOWER(?) OR LOWER(COALESCE(email,'')) LIKE LOWER(?) OR LOWER(COALESCE(company,'')) LIKE LOWER(?))");
        const q = `%${String(args.query).trim()}%`;
        params.push(q, q, q);
      }
      if (args.email) {
        conds.push("LOWER(COALESCE(email,'')) LIKE LOWER(?)");
        params.push(`%${String(args.email).trim()}%`);
      }
      if (args.company) {
        conds.push("LOWER(COALESCE(company,'')) LIKE LOWER(?)");
        params.push(`%${String(args.company).trim()}%`);
      }
      if (args.tag) {
        conds.push("LOWER(tags) LIKE LOWER(?)");
        params.push(`%"${String(args.tag).trim()}%`);
      }
      if (args.status) {
        conds.push("status = ?");
        params.push(String(args.status));
      }
      const lcBefore = parseTsOrDate(args.last_contacted_before);
      if (lcBefore !== null) {
        conds.push("COALESCE(last_contacted_at, last_activity_at, 0) < ?");
        params.push(lcBefore);
      }
      const lcAfter = parseTsOrDate(args.last_contacted_after);
      if (lcAfter !== null) {
        conds.push("COALESCE(last_contacted_at, last_activity_at, 0) >= ?");
        params.push(lcAfter);
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
      params.push(limit);
      const rows = await query(
        `SELECT id, first_name, last_name, email, phone, company, status, outreach_status,
                tags, lead_score, last_contacted_at, last_activity_at
         FROM crm_contacts WHERE ${conds.join(" AND ")}
         ORDER BY COALESCE(last_contacted_at, last_activity_at, updated_at) DESC LIMIT ?`,
        params
      );
      const contacts = rows.map((r) => ({
        id: r.id,
        name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
        email: r.email ?? null,
        phone: r.phone ?? null,
        company: r.company ?? null,
        status: r.status,
        outreach_status: r.outreach_status,
        tags: r.tags || "[]",
        lead_score: r.lead_score || 0,
        last_contacted_at: r.last_contacted_at ?? null,
        last_activity_at: r.last_activity_at ?? null
      }));
      return { count: contacts.length, contacts };
    }
  },
  {
    name: "crm_get_contact",
    domain: "crm",
    description: "Get full contact context: profile, deals, recent activities, notes, open tasks, linked shop customer/vendor, recent Inbox threads, and open invoices.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID, email, or full name" },
        email: { type: "string", description: "Alternative email lookup if contact_id is omitted" }
      }
    },
    handler: async (args, ctx) => {
      const refVal = args.contact_id || args.email;
      if (!refVal) throw new Error("Missing required field: contact_id (or email)");
      const resolved = await resolveContactId(ctx.profileId, String(refVal));
      const contactId = resolved.id;
      const cRows = await query(
        `SELECT id, first_name, last_name, email, phone, company, job_title, website,
                status, outreach_status, tags, notes, agent_notes, lead_score, icp_match,
                urgency, next_action, next_follow_up_at, last_contacted_at, last_activity_at,
                total_spent_cents, total_purchases
         FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1`,
        [contactId, ctx.profileId]
      );
      const c = cRows[0];
      const deals = await query(
        "SELECT id, title, value_cents, currency, stage, probability, expected_close_at FROM crm_deals WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 10",
        [ctx.profileId, contactId]
      );
      const activities = await query(
        "SELECT id, type, direction, sender as author, subject, body as summary, outcome, source_thread_id, occurred_at FROM crm_activities WHERE profile_id = ? AND contact_id = ? ORDER BY occurred_at DESC LIMIT 15",
        [ctx.profileId, contactId]
      );
      const notes = await query(
        "SELECT id, deal_id, body, pinned, created_at FROM crm_notes WHERE profile_id = ? AND contact_id = ? ORDER BY pinned DESC, created_at DESC LIMIT 10",
        [ctx.profileId, contactId]
      );
      const openTasks = await query(
        "SELECT id, title, due_at, priority, status FROM crm_tasks WHERE profile_id = ? AND contact_id = ? AND status = 'open' ORDER BY due_at ASC LIMIT 10",
        [ctx.profileId, contactId]
      );
      const linkedCustomerRows = await query(
        "SELECT id, name, credit_used, total_orders, total_spent FROM shop_customers WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1",
        [ctx.profileId, contactId, c.email, c.email]
      );
      const linkedVendorRows = await query(
        "SELECT id, name, credit_used, payment_terms FROM shop_vendors WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1",
        [ctx.profileId, contactId, c.email, c.email]
      );
      const threads = await query(
        `SELECT t.id, t.subject, t.state, t.category, t.last_message_at, t.agent_summary
         FROM inbox_threads t
         WHERE t.profile_id = ? AND t.linked_entity_type = 'contact' AND t.linked_entity_id = ?
           AND NOT EXISTS (SELECT 1 FROM inbox_messages m WHERE m.thread_id = t.id AND m.screen_status IN ('suspicious','blocked'))
         ORDER BY t.last_message_at DESC LIMIT 8`,
        [ctx.profileId, contactId]
      );
      const openInvoices = await query(
        "SELECT id, invoice_number as number, status, total_cents, currency, due_at FROM crm_invoices WHERE profile_id = ? AND contact_id = ? AND status IN ('draft','sent','viewed','overdue') ORDER BY created_at DESC LIMIT 10",
        [ctx.profileId, contactId]
      );
      return {
        contact: {
          ...c,
          name: `${c.first_name || ""} ${c.last_name || ""}`.trim()
        },
        deals,
        activities,
        notes,
        open_tasks: openTasks,
        linked_customer: linkedCustomerRows[0] ?? null,
        linked_vendor: linkedVendorRows[0] ?? null,
        recent_threads: threads,
        open_invoices: openInvoices
      };
    }
  },
  {
    name: "crm_list_deals",
    domain: "crm",
    description: "List CRM pipeline deals, optionally filtered by contact, stage, or open_only.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Optional contact ID filter" },
        stage: { type: "string", description: "Optional pipeline stage filter" },
        open_only: { type: "boolean", description: "Exclude won/lost deals when true" },
        limit: { type: "number", description: "Max deals to return (default 25, max 50)" }
      }
    },
    handler: async (args, ctx) => {
      const conds = ["d.profile_id = ?"];
      const params = [ctx.profileId];
      if (args.contact_id) {
        conds.push("d.contact_id = ?");
        params.push(String(args.contact_id));
      }
      if (args.stage) {
        conds.push("d.stage = ?");
        params.push(String(args.stage));
      }
      if (args.open_only) {
        conds.push("d.stage NOT IN ('won', 'lost')");
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 25));
      params.push(limit);
      const rows = await query(
        `SELECT d.id, d.contact_id, d.title, d.value_cents, d.currency, d.stage,
                d.probability, d.expected_close_at, d.updated_at,
                c.first_name, c.last_name, c.company
         FROM crm_deals d
         LEFT JOIN crm_contacts c ON c.id = d.contact_id AND c.profile_id = d.profile_id
         WHERE ${conds.join(" AND ")} ORDER BY d.updated_at DESC LIMIT ?`,
        params
      );
      const deals = rows.map((r) => ({
        id: r.id,
        contact_id: r.contact_id,
        contact_name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
        company: r.company ?? null,
        title: r.title,
        value_cents: r.value_cents || 0,
        currency: r.currency || "usd",
        stage: r.stage,
        probability: r.probability || 0,
        expected_close_at: r.expected_close_at ?? null,
        updated_at: r.updated_at
      }));
      return { count: deals.length, deals };
    }
  },
  {
    name: "crm_get_deal",
    domain: "crm",
    description: "Get a single deal with its linked activities and proposals.",
    inputSchema: {
      type: "object",
      properties: {
        deal_id: { type: "string", description: "Deal ID" }
      },
      required: ["deal_id"]
    },
    handler: async (args, ctx) => {
      const dealId = String(args.deal_id || "");
      const deals = await query("SELECT * FROM crm_deals WHERE id = ? AND profile_id = ? LIMIT 1", [dealId, ctx.profileId]);
      if (deals.length === 0) throw new Error(`Deal not found: ${dealId}`);
      const activities = await query(
        "SELECT id, type, direction, sender as author, subject, body as summary, occurred_at FROM crm_activities WHERE profile_id = ? AND deal_id = ? ORDER BY occurred_at DESC LIMIT 10",
        [ctx.profileId, dealId]
      );
      const proposals = await query(
        "SELECT id, title, status, payment_amount_cents, sent_at, signed_at FROM crm_proposals WHERE profile_id = ? AND deal_id = ? ORDER BY created_at DESC LIMIT 5",
        [ctx.profileId, dealId]
      );
      return { deal: deals[0], activities, proposals };
    }
  },
  {
    name: "crm_list_tasks",
    domain: "crm",
    description: "List CRM follow-up tasks (due, overdue, or by contact).",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "done", "all"], description: "Task status filter (default 'open')" },
        contact_id: { type: "string", description: "Optional contact ID filter" },
        overdue_only: { type: "boolean", description: "Only tasks past due_at" },
        due_before: { type: "string", description: "Unix timestamp or YYYY-MM-DD" },
        limit: { type: "number", description: "Max tasks to return (default 25)" }
      }
    },
    handler: async (args, ctx) => {
      const now = nowTs();
      const status = String(args.status || "open");
      const conds = ["t.profile_id = ?"];
      const params = [ctx.profileId];
      if (status !== "all") {
        conds.push("t.status = ?");
        params.push(status);
      }
      if (args.contact_id) {
        conds.push("t.contact_id = ?");
        params.push(String(args.contact_id));
      }
      const dueBefore = parseTsOrDate(args.due_before);
      if (args.overdue_only) {
        conds.push("t.due_at IS NOT NULL AND t.due_at < ?");
        params.push(now);
      } else if (dueBefore !== null) {
        conds.push("t.due_at IS NOT NULL AND t.due_at <= ?");
        params.push(dueBefore);
      }
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 25));
      params.push(limit);
      const rows = await query(
        `SELECT t.id, t.contact_id, t.deal_id, t.title, t.description, t.due_at, t.priority, t.status,
                c.first_name, c.last_name, c.email
         FROM crm_tasks t
         LEFT JOIN crm_contacts c ON c.id = t.contact_id AND c.profile_id = t.profile_id
         WHERE ${conds.join(" AND ")} ORDER BY COALESCE(t.due_at, 9999999999) ASC LIMIT ?`,
        params
      );
      const tasks = rows.map((r) => ({
        id: r.id,
        contact_id: r.contact_id ?? null,
        contact_name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
        contact_email: r.email ?? null,
        deal_id: r.deal_id ?? null,
        title: r.title,
        description: r.description ?? null,
        due_at: r.due_at ?? null,
        is_overdue: typeof r.due_at === "number" && r.due_at < now,
        priority: r.priority,
        status: r.status
      }));
      return { count: tasks.length, tasks };
    }
  },
  {
    name: "crm_list_stale",
    domain: "crm",
    description: "List contacts and open deals that have gone quiet (no activity for N days, default 14).",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "Silence threshold in days (defaults to crm.stale_days or 14)" },
        include_deals: { type: "boolean", description: "Include stale open deals (default true)" },
        limit: { type: "number", description: "Max rows per list (default 20)" }
      }
    },
    handler: async (args, ctx) => {
      const cfgDays = await getCrmConfigVal(ctx.profileId, "crm.stale_days");
      const days = Math.max(1, Number(args.days) || (cfgDays ? Number(cfgDays) : 14));
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
      const now = nowTs();
      const cutoff = now - days * 86400;
      const cRows = await query(
        `SELECT id, first_name, last_name, email, company, status,
                COALESCE(last_contacted_at, last_activity_at, updated_at) AS last_ts
         FROM crm_contacts
         WHERE profile_id = ? AND archived = 0
           AND COALESCE(last_contacted_at, last_activity_at, updated_at) < ?
         ORDER BY last_ts ASC LIMIT ?`,
        [ctx.profileId, cutoff, limit]
      );
      const staleContacts = cRows.map((r) => ({
        id: r.id,
        name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
        email: r.email ?? null,
        company: r.company ?? null,
        status: r.status,
        last_activity_at: r.last_ts,
        days_silent: Math.floor(Math.max(0, now - Number(r.last_ts || 0)) / 86400)
      }));
      let staleDeals = [];
      if (args.include_deals !== false) {
        const dRows = await query(
          `SELECT d.id, d.contact_id, d.title, d.stage, d.value_cents, d.currency, d.updated_at,
                  c.first_name, c.last_name
           FROM crm_deals d
           LEFT JOIN crm_contacts c ON c.id = d.contact_id AND c.profile_id = d.profile_id
           WHERE d.profile_id = ? AND d.stage NOT IN ('won','lost') AND d.updated_at < ?
           ORDER BY d.updated_at ASC LIMIT ?`,
          [ctx.profileId, cutoff, limit]
        );
        staleDeals = dRows.map((r) => ({
          id: r.id,
          contact_id: r.contact_id,
          contact_name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
          title: r.title,
          stage: r.stage,
          value_cents: r.value_cents || 0,
          currency: r.currency || "usd",
          days_silent: Math.floor(Math.max(0, now - Number(r.updated_at || 0)) / 86400)
        }));
      }
      return { threshold_days: days, stale_contacts: staleContacts, stale_deals: staleDeals };
    }
  },
  {
    name: "crm_get_client_billing",
    domain: "crm",
    description: "Read-only client billing summary across crm_invoices, crm_proposals, and linked shop_documents.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        email: { type: "string", description: "Alternative email lookup" }
      }
    },
    handler: async (args, ctx) => {
      const refVal = args.contact_id || args.email;
      if (!refVal) throw new Error("Missing required field: contact_id (or email)");
      const resolved = await resolveContactId(ctx.profileId, String(refVal));
      const now = nowTs();
      const crmInvRows = await query(
        "SELECT id, invoice_number, status, total_cents, currency, issued_at, due_at, paid_at FROM crm_invoices WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 25",
        [ctx.profileId, resolved.id]
      );
      let crmPaidCents = 0;
      let crmUnpaidCents = 0;
      let crmOverdueCount = 0;
      const crmInvoices = crmInvRows.map((r) => {
        const isPaid = r.status === "paid" || r.paid_at !== null;
        const isVoid = ["cancelled", "refunded", "draft"].includes(r.status);
        const isOverdue = !isPaid && !isVoid && (r.status === "overdue" || typeof r.due_at === "number" && r.due_at < now);
        if (isPaid) crmPaidCents += Number(r.total_cents || 0);
        else if (!isVoid) crmUnpaidCents += Number(r.total_cents || 0);
        if (isOverdue) crmOverdueCount += 1;
        return { source: "crm_invoices", id: r.id, number: r.invoice_number, status: isOverdue ? "overdue" : r.status, total_cents: r.total_cents, currency: r.currency, due_at: r.due_at, paid_at: r.paid_at };
      });
      const proposals = await query(
        "SELECT id, title, status, payment_amount_cents, payment_currency as currency, sent_at, signed_at, paid_at FROM crm_proposals WHERE profile_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 15",
        [ctx.profileId, resolved.id]
      );
      let shopDocs = [];
      let shopPaid = 0;
      let shopUnpaid = 0;
      const cust = await query(
        "SELECT id FROM shop_customers WHERE profile_id = ? AND (contact_id = ? OR (? IS NOT NULL AND LOWER(email) = LOWER(?))) LIMIT 1",
        [ctx.profileId, resolved.id, resolved.email, resolved.email]
      );
      if (cust.length > 0) {
        shopDocs = await query(
          "SELECT id, doc_type, doc_number as number, status, currency, grand_total, amount_paid, amount_due, doc_date, due_date FROM shop_documents WHERE profile_id = ? AND customer_id = ? AND doc_type IN ('invoice','sales_order','estimate') ORDER BY doc_date DESC LIMIT 25",
          [ctx.profileId, cust[0].id]
        );
        for (const d of shopDocs) {
          if (!["cancelled", "void"].includes(d.status)) {
            shopPaid += Number(d.amount_paid || 0);
            shopUnpaid += Number(d.amount_due || 0);
          }
        }
      }
      return {
        contact_id: resolved.id,
        contact_name: resolved.name,
        crm_invoices: crmInvoices,
        crm_proposals: proposals,
        shop_documents: shopDocs,
        summary: {
          crm_paid_cents: crmPaidCents,
          crm_unpaid_cents: crmUnpaidCents,
          crm_overdue_count: crmOverdueCount,
          shop_paid_amount: shopPaid,
          shop_unpaid_amount: shopUnpaid
        }
      };
    }
  },
  {
    name: "crm_log_activity",
    domain: "crm",
    description: "Log an activity summary (email, call, meeting, note, dm) on a contact timeline attributed author='agent'. Never stores raw email bodies.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        deal_id: { type: "string", description: "Optional deal ID" },
        activity_type: { type: "string", enum: ["email", "call", "meeting", "note", "dm", "task_done", "agent_action"] },
        direction: { type: "string", enum: ["inbound", "outbound"] },
        subject: { type: "string", description: "Short subject or headline" },
        summary: { type: "string", description: "Short summary (capped at 1000 chars)" },
        outcome: { type: "string", description: "Optional outcome" },
        source_thread_id: { type: "string", description: "Optional Inbox thread ID" },
        idempotency_key: { type: "string", description: "Optional dedupe key" }
      },
      required: ["contact_id"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const actId = generateId("act");
      const now = nowTs();
      const activityType = String(args.activity_type || "note");
      const direction = String(args.direction || "outbound");
      const summary = args.summary ?? args.body ?? null;
      const bodyStr = summary ? String(summary).slice(0, 1e3) : null;
      const meta = JSON.stringify({ author: "agent", source_thread_id: args.source_thread_id ?? null });
      await execute(
        `INSERT OR IGNORE INTO crm_activities
         (id, profile_id, contact_id, deal_id, type, direction, sender, subject, body, outcome,
          metadata, approval_status, occurred_at, created_at, idempotency_key, source_thread_id)
         VALUES (?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, ?, 'auto_sent', ?, ?, ?, ?)`,
        [
          actId,
          ctx.profileId,
          resolved.id,
          args.deal_id ?? null,
          activityType,
          direction,
          args.subject ?? null,
          bodyStr,
          args.outcome ?? null,
          meta,
          now,
          now,
          args.idempotency_key ?? null,
          args.source_thread_id ?? null
        ]
      );
      if (["email", "call", "dm", "meeting"].includes(activityType)) {
        await execute(
          "UPDATE crm_contacts SET last_activity_at = ?, last_contacted_at = ?, updated_at = ? WHERE id = ? AND profile_id = ?",
          [now, now, now, resolved.id, ctx.profileId]
        );
      } else {
        await execute(
          "UPDATE crm_contacts SET last_activity_at = ?, updated_at = ? WHERE id = ? AND profile_id = ?",
          [now, now, resolved.id, ctx.profileId]
        );
      }
      return { activity_id: actId, contact_id: resolved.id, type: activityType, author: "agent", status: "logged" };
    }
  },
  {
    name: "crm_add_note",
    domain: "crm",
    description: "Add a CRM note on a contact (and optionally a deal).",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        deal_id: { type: "string", description: "Optional deal ID" },
        body: { type: "string", description: "Note content" },
        pinned: { type: "boolean", description: "Pin note to top (default false)" },
        idempotency_key: { type: "string", description: "Optional dedupe key" }
      },
      required: ["contact_id", "body"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const body = String(args.body || "").trim();
      if (!body) throw new Error("Missing required field: body");
      const noteId = generateId("note");
      const now = nowTs();
      await execute(
        `INSERT OR IGNORE INTO crm_notes (id, profile_id, contact_id, deal_id, body, pinned, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [noteId, ctx.profileId, resolved.id, args.deal_id ?? null, body, args.pinned ? 1 : 0, args.idempotency_key ?? null, now, now]
      );
      return { note_id: noteId, contact_id: resolved.id, author: "agent", status: "created" };
    }
  },
  {
    name: "crm_create_task",
    domain: "crm",
    description: "Create a follow-up task in crm_tasks.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Task title" },
        contact_id: { type: "string", description: "Optional contact ID or email" },
        deal_id: { type: "string", description: "Optional deal ID" },
        description: { type: "string", description: "Task details" },
        due_at: { type: "string", description: "Due date (YYYY-MM-DD or Unix timestamp)" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        idempotency_key: { type: "string", description: "Optional dedupe key" }
      },
      required: ["title"]
    },
    handler: async (args, ctx) => {
      const title = String(args.title || "").trim();
      if (!title) throw new Error("Missing required field: title");
      const contactId = args.contact_id ? (await resolveContactId(ctx.profileId, String(args.contact_id))).id : null;
      const dueAt = parseTsOrDate(args.due_at);
      const priority = ["low", "high"].includes(String(args.priority)) ? String(args.priority) : "medium";
      const taskId = generateId("tsk");
      const now = nowTs();
      await execute(
        `INSERT OR IGNORE INTO crm_tasks
         (id, profile_id, contact_id, deal_id, title, description, due_at, priority, status, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        [taskId, ctx.profileId, contactId, args.deal_id ?? null, title, args.description ?? null, dueAt, priority, args.idempotency_key ?? null, now, now]
      );
      return { task_id: taskId, contact_id: contactId, title, due_at: dueAt, priority, author: "agent", status: "created" };
    }
  },
  {
    name: "crm_add_tag",
    domain: "crm",
    description: "Append a tag to a CRM contact idempotently.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        tag: { type: "string", description: "Tag name to add" }
      },
      required: ["contact_id", "tag"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const tag = String(args.tag || "").trim();
      if (!tag) throw new Error("Missing required field: tag");
      const rows = await query("SELECT tags FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1", [resolved.id, ctx.profileId]);
      let tags = [];
      try {
        tags = JSON.parse(rows[0]?.tags || "[]");
      } catch {
        tags = [];
      }
      if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
      await execute("UPDATE crm_contacts SET tags = ?, updated_at = ? WHERE id = ? AND profile_id = ?", [
        JSON.stringify(tags),
        nowTs(),
        resolved.id,
        ctx.profileId
      ]);
      return { contact_id: resolved.id, tag, tags, status: "updated" };
    }
  },
  {
    name: "crm_create_contact_from_mail",
    domain: "crm",
    description: "Propose creating a new CRM contact from an Inbox sender. Queues an approval item for the human instead of auto-creating.",
    inputSchema: {
      type: "object",
      properties: {
        email: { type: "string", description: "Sender email address" },
        name: { type: "string", description: "Display name" },
        company: { type: "string", description: "Optional company name" },
        thread_id: { type: "string", description: "Source Inbox thread ID" },
        reason: { type: "string", description: "One-line context why this contact should be added" },
        sources: { type: "array", items: { type: "string" } }
      },
      required: ["email"]
    },
    handler: async (args, ctx) => {
      const email = String(args.email || "").trim().toLowerCase();
      if (!email) throw new Error("Missing required field: email");
      const existing = await query(
        "SELECT id FROM crm_contacts WHERE profile_id = ? AND LOWER(email) = LOWER(?) LIMIT 1",
        [ctx.profileId, email]
      );
      if (existing.length > 0) return { contact_id: existing[0].id, email, status: "already_exists" };
      const name = String(args.name || "").trim() || email;
      const threadId = args.thread_id ? String(args.thread_id) : null;
      const sources = Array.isArray(args.sources) ? args.sources.map(String) : threadId ? [`thread:${threadId}`] : [];
      return queueApprovalItem(
        ctx.profileId,
        "crm_create_contact_from_mail",
        `New contact: ${name} (${email})`,
        args,
        String(args.reason || "New sender spotted in Inbox email"),
        sources,
        threadId,
        `new_contact:${ctx.profileId}:${email}`
      );
    }
  },
  {
    name: "crm_propose_deal",
    domain: "crm",
    description: "Propose a new pipeline deal for human approval (does not create the deal until approved).",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        title: { type: "string", description: "Deal title" },
        value_cents: { type: "number", description: "Deal value in minor units (cents)" },
        currency: { type: "string", description: "Currency code (default 'usd')" },
        stage: { type: "string", description: "Initial stage (default 'new')" },
        expected_close_at: { type: "string", description: "Expected close date (YYYY-MM-DD or Unix timestamp)" },
        notes: { type: "string", description: "Deal context" },
        reason: { type: "string", description: "Why this deal is proposed" },
        sources: { type: "array", items: { type: "string" } }
      },
      required: ["contact_id", "title"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const title = String(args.title || "").trim();
      if (!title) throw new Error("Missing required field: title");
      return queueApprovalItem(
        ctx.profileId,
        "crm_propose_deal",
        `Create deal "${title}" for ${resolved.name}`,
        { ...args, contact_id: resolved.id },
        String(args.reason || "Deal signal detected"),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        resolved.id,
        `propose_deal:${ctx.profileId}:${resolved.id}:${title.toLowerCase()}`
      );
    }
  },
  {
    name: "crm_update_deal_stage",
    domain: "crm",
    description: "Propose moving a deal to a new pipeline stage (queued for human approval).",
    inputSchema: {
      type: "object",
      properties: {
        deal_id: { type: "string", description: "Deal ID" },
        stage: { type: "string", description: "Target stage" },
        lost_reason: { type: "string", description: "Required when stage is 'lost'" },
        reason: { type: "string", description: "Why the stage change is proposed" },
        sources: { type: "array", items: { type: "string" } }
      },
      required: ["deal_id", "stage"]
    },
    handler: async (args, ctx) => {
      const dealId = String(args.deal_id || "");
      const stage = String(args.stage || "");
      const deals = await query(
        "SELECT title, stage FROM crm_deals WHERE id = ? AND profile_id = ? LIMIT 1",
        [dealId, ctx.profileId]
      );
      if (deals.length === 0) throw new Error(`Deal not found: ${dealId}`);
      return queueApprovalItem(
        ctx.profileId,
        "crm_update_deal_stage",
        `Move deal "${deals[0].title}" (${deals[0].stage} -> ${stage})`,
        args,
        String(args.reason || "Pipeline stage update proposed by agent"),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        dealId,
        `deal_stage:${ctx.profileId}:${dealId}:${stage}`
      );
    }
  },
  {
    name: "crm_merge_contacts",
    domain: "crm",
    description: "Propose merging a duplicate contact into a primary contact (queued for human approval).",
    inputSchema: {
      type: "object",
      properties: {
        primary_contact_id: { type: "string", description: "Contact ID to keep" },
        duplicate_contact_id: { type: "string", description: "Duplicate contact ID to archive and merge" },
        reason: { type: "string", description: "Why these are duplicates" },
        sources: { type: "array", items: { type: "string" } }
      },
      required: ["primary_contact_id", "duplicate_contact_id"]
    },
    handler: async (args, ctx) => {
      const primary = await resolveContactId(ctx.profileId, String(args.primary_contact_id));
      const dup = await resolveContactId(ctx.profileId, String(args.duplicate_contact_id));
      if (primary.id === dup.id) throw new Error("Cannot merge a contact with itself");
      return queueApprovalItem(
        ctx.profileId,
        "crm_merge_contacts",
        `Merge contact "${dup.name}" into "${primary.name}"`,
        { ...args, primary_contact_id: primary.id, duplicate_contact_id: dup.id },
        String(args.reason || "Duplicate contact merge proposed"),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        primary.id,
        `merge:${ctx.profileId}:${primary.id}:${dup.id}`
      );
    }
  },
  {
    name: "crm_create_proposal_draft",
    domain: "crm",
    description: "Propose creating a client proposal draft in crm_proposals (queued for human approval).",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        deal_id: { type: "string", description: "Optional deal ID" },
        title: { type: "string", description: "Proposal title" },
        body: { type: "string", description: "Proposal body text or HTML" },
        excerpt: { type: "string", description: "Short summary" },
        payment_amount_cents: { type: "number", description: "Optional payment amount in cents" },
        currency: { type: "string", description: "Currency code (default 'usd')" },
        expires_days: { type: "number", description: "Days until expiry (default 14)" },
        reason: { type: "string", description: "Context for approval queue" },
        sources: { type: "array", items: { type: "string" } }
      },
      required: ["contact_id", "title", "body"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const title = String(args.title || "").trim();
      const body = String(args.body || "").trim();
      if (!title || !body) throw new Error("Missing required fields: title and body");
      return queueApprovalItem(
        ctx.profileId,
        "crm_create_proposal_draft",
        `Create proposal draft "${title}" for ${resolved.name}`,
        { ...args, contact_id: resolved.id },
        String(args.reason || "Proposal draft prepared for review"),
        Array.isArray(args.sources) ? args.sources.map(String) : [],
        resolved.id,
        `proposal_draft:${ctx.profileId}:${resolved.id}:${title.toLowerCase()}`
      );
    }
  },
  {
    name: "crm_draft_followup",
    domain: "crm",
    description: "Save an email follow-up draft for a contact in Inbox (author='agent', send_status='draft'). Never sends email.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        thread_id: { type: "string", description: "Optional existing Inbox thread ID" },
        mailbox_id: { type: "string", description: "Optional Inbox mailbox ID" },
        subject: { type: "string", description: "Email subject" },
        body: { type: "string", description: "Draft email body" },
        goal: { type: "string", description: "Goal/topic if body is generated" }
      },
      required: ["contact_id"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      if (!resolved.email) throw new Error("Contact does not have an email address");
      const voice = await loadBrandVoice(ctx.profileId);
      const subject = args.subject ? String(args.subject) : `Following up \u2014 ${resolved.name}`;
      const goal = String(args.goal || args.context || "checking in on our next steps");
      const co = resolved.company ? ` (${resolved.company})` : "";
      const body = args.body && String(args.body).trim() ? String(args.body) : `Hi ${resolved.name}${co},

Just following up regarding ${goal}.

Let me know what works best for you this week.

Best,`;
      const res = await saveInboxDraftForContact(
        ctx.profileId,
        resolved.id,
        resolved.email,
        args.thread_id,
        args.mailbox_id,
        subject,
        body
      );
      return { ...res, contact_id: resolved.id, brand_voice_used: voice };
    }
  },
  {
    name: "crm_draft_payment_chase",
    domain: "crm",
    description: "Save an unpaid/overdue invoice payment reminder draft in Inbox (author='agent', send_status='draft'). Never sends email.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        invoice_id: { type: "string", description: "Optional invoice ID or number" },
        thread_id: { type: "string", description: "Optional Inbox thread ID" },
        mailbox_id: { type: "string", description: "Optional Inbox mailbox ID" },
        subject: { type: "string", description: "Optional custom subject" },
        body: { type: "string", description: "Optional custom body" }
      },
      required: ["contact_id"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      if (!resolved.email) throw new Error("Contact does not have an email address");
      const now = nowTs();
      const invFilter = args.invoice_id ? String(args.invoice_id) : null;
      let invNumber = "";
      let amountDisplay = "";
      let daysPastDue = 0;
      const crmRows = await query(
        `SELECT id, invoice_number, total_cents, currency, due_at FROM crm_invoices
         WHERE profile_id = ? AND contact_id = ? AND (? IS NULL OR id = ? OR invoice_number = ?)
           AND status IN ('sent','viewed','overdue') AND paid_at IS NULL
         ORDER BY COALESCE(due_at, created_at) ASC LIMIT 1`,
        [ctx.profileId, resolved.id, invFilter, invFilter, invFilter]
      );
      if (crmRows.length > 0) {
        const r = crmRows[0];
        invNumber = r.invoice_number;
        amountDisplay = `${String(r.currency || "usd").toUpperCase()} ${(Number(r.total_cents || 0) / 100).toFixed(2)}`;
        if (typeof r.due_at === "number") daysPastDue = Math.floor(Math.max(0, now - r.due_at) / 86400);
      } else {
        const shopRows = await query(
          `SELECT d.doc_number, d.amount_due, d.currency, d.due_date
           FROM shop_documents d
           JOIN shop_customers c ON c.id = d.customer_id AND c.profile_id = d.profile_id
           WHERE d.profile_id = ? AND (c.contact_id = ? OR LOWER(c.email) = LOWER(?))
             AND d.doc_type = 'invoice' AND d.amount_due > 0 AND d.status NOT IN ('paid','cancelled','void')
             AND (? IS NULL OR d.id = ? OR d.doc_number = ?)
           ORDER BY d.doc_date ASC LIMIT 1`,
          [ctx.profileId, resolved.id, resolved.email, invFilter, invFilter, invFilter]
        );
        if (shopRows.length > 0) {
          const r = shopRows[0];
          invNumber = r.doc_number;
          amountDisplay = `${String(r.currency || "INR").toUpperCase()} ${Number(r.amount_due || 0).toFixed(2)}`;
          if (typeof r.due_date === "number") daysPastDue = Math.floor(Math.max(0, now - r.due_date) / 86400);
        }
      }
      if (!invNumber) throw new Error("No unpaid invoice found for this contact");
      const voice = await loadBrandVoice(ctx.profileId);
      const subject = args.subject ? String(args.subject) : `Reminder: Invoice ${invNumber} (${amountDisplay})`;
      const body = args.body && String(args.body).trim() ? String(args.body) : daysPastDue > 0 ? `Hi ${resolved.name},

Friendly reminder that invoice ${invNumber} for ${amountDisplay} is ${daysPastDue} day(s) past due.

Could you let us know when payment is scheduled or if anything is needed from our side?

Thanks,` : `Hi ${resolved.name},

Checking in on invoice ${invNumber} for ${amountDisplay}. Let us know if you need a fresh copy or payment link.

Thanks,`;
      const res = await saveInboxDraftForContact(
        ctx.profileId,
        resolved.id,
        resolved.email,
        args.thread_id,
        args.mailbox_id,
        subject,
        body
      );
      return { ...res, invoice_number: invNumber, amount: amountDisplay, days_past_due: daysPastDue, brand_voice_used: voice };
    }
  },
  {
    name: "crm_list_stages",
    domain: "crm",
    description: "List configured CRM deal pipeline stages.",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, ctx) => {
      const rows = await query(
        "SELECT pipeline_stages FROM settings WHERE profile_id = ? LIMIT 1",
        [ctx.profileId]
      );
      let stages = ["new", "contacted", "proposal", "negotiation", "won", "lost"];
      if (rows[0]?.pipeline_stages) {
        try {
          const parsed = JSON.parse(rows[0].pipeline_stages);
          if (Array.isArray(parsed) && parsed.length > 0) stages = parsed;
        } catch {
        }
      }
      return { stages };
    }
  },
  {
    name: "crm_set_stages",
    domain: "crm",
    description: "Configure the CRM deal pipeline stages in settings.pipeline_stages.",
    inputSchema: {
      type: "object",
      properties: {
        stages: { type: "array", items: { type: "string" }, description: "Ordered stage names" }
      },
      required: ["stages"]
    },
    handler: async (args, ctx) => {
      const stages = (Array.isArray(args.stages) ? args.stages : []).map((s) => String(s).trim()).filter(Boolean);
      if (stages.length === 0) throw new Error("stages must contain at least one stage name");
      const sid = generateId("set");
      await execute(
        "INSERT OR IGNORE INTO settings (id, profile_id, timezone, language, theme, updated_at) VALUES (?, ?, 'UTC', 'en', 'system', strftime('%s','now'))",
        [sid, ctx.profileId]
      );
      await execute(
        "UPDATE settings SET pipeline_stages = ?, updated_at = strftime('%s','now') WHERE profile_id = ?",
        [JSON.stringify(stages), ctx.profileId]
      );
      return { stages, status: "updated" };
    }
  },
  {
    name: "crm_create_group",
    domain: "crm",
    description: "Create a named CRM contact group (e.g. Clients, VIP, Retainers).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Group name" },
        icon: { type: "string", description: "Optional emoji/icon" },
        color: { type: "string", description: "Optional hex color" }
      },
      required: ["name"]
    },
    handler: async (args, ctx) => {
      const name = String(args.name || "").trim();
      if (!name) throw new Error("Missing required field: name");
      const existing = await query(
        "SELECT id FROM crm_groups WHERE profile_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
        [ctx.profileId, name]
      );
      if (existing.length > 0) return { group_id: existing[0].id, name, status: "already_exists" };
      const groupId = generateId("grp");
      await execute(
        "INSERT INTO crm_groups (id, profile_id, name, icon, color, contact_count, created_at) VALUES (?, ?, ?, ?, ?, 0, strftime('%s','now'))",
        [groupId, ctx.profileId, name, args.icon ?? null, args.color ?? null]
      );
      return { group_id: groupId, name, status: "created" };
    }
  },
  {
    name: "crm_add_to_group",
    domain: "crm",
    description: "Add a CRM contact to a contact group.",
    inputSchema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "Contact ID or email" },
        group_id: { type: "string", description: "Group ID or name" },
        group_name: { type: "string", description: "Alternative group name" }
      },
      required: ["contact_id"]
    },
    handler: async (args, ctx) => {
      const resolved = await resolveContactId(ctx.profileId, String(args.contact_id));
      const groupRef = String(args.group_id || args.group_name || "").trim();
      if (!groupRef) throw new Error("Missing required field: group_id or group_name");
      const groups = await query(
        "SELECT id, name FROM crm_groups WHERE profile_id = ? AND (id = ? OR LOWER(name) = LOWER(?)) LIMIT 1",
        [ctx.profileId, groupRef, groupRef]
      );
      if (groups.length === 0) throw new Error(`Group not found: ${groupRef}`);
      const group = groups[0];
      await execute(
        "INSERT OR IGNORE INTO crm_contact_groups (contact_id, group_id, added_at) VALUES (?, ?, strftime('%s','now'))",
        [resolved.id, group.id]
      );
      const cRows = await query("SELECT groups FROM crm_contacts WHERE id = ? AND profile_id = ? LIMIT 1", [
        resolved.id,
        ctx.profileId
      ]);
      let arr = [];
      try {
        arr = JSON.parse(cRows[0]?.groups || "[]");
      } catch {
        arr = [];
      }
      if (!arr.includes(group.id)) {
        arr.push(group.id);
        await execute("UPDATE crm_contacts SET groups = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?", [
          JSON.stringify(arr),
          resolved.id,
          ctx.profileId
        ]);
      }
      await execute(
        "UPDATE crm_groups SET contact_count = (SELECT COUNT(*) FROM crm_contact_groups WHERE group_id = ?) WHERE id = ?",
        [group.id, group.id]
      );
      return { contact_id: resolved.id, group_id: group.id, group_name: group.name, status: "added" };
    }
  },
  {
    name: "crm_create_template",
    domain: "crm",
    description: "Create a reusable outreach or follow-up template in crm_templates.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Template name" },
        template_type: { type: "string", enum: ["email", "dm", "follow_up", "proposal"] },
        subject: { type: "string", description: "Subject template" },
        body: { type: "string", description: "Body template" },
        platform: { type: "string", description: "Optional platform" },
        tags: { type: "array", items: { type: "string" } }
      },
      required: ["name", "body"]
    },
    handler: async (args, ctx) => {
      const name = String(args.name || "").trim();
      const body = String(args.body || "").trim();
      if (!name || !body) throw new Error("Missing required fields: name and body");
      const tplId = generateId("tpl");
      const templateType = String(args.template_type || "email");
      const tags = JSON.stringify(args.tags || []);
      const now = nowTs();
      await execute(
        `INSERT INTO crm_templates (id, profile_id, name, type, subject, body, platform, tags, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tplId, ctx.profileId, name, templateType, args.subject ?? null, body, args.platform ?? null, tags, now, now]
      );
      return { template_id: tplId, name, template_type: templateType, status: "created" };
    }
  }
];

// src/tools/content.ts
var contentTools = [
  {
    name: "blog_post_create",
    domain: "content",
    description: "Create or publish a rich HTML blog post, newsletter, docs article, guide, or custom CMS entry. Clean semantic HTML body in body_html.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Title of the blog post, newsletter, doc, or guide" },
        body_html: {
          type: "string",
          description: "Clean semantic HTML body supporting all blocks (<h2>, <h3>, <p>, lists, taskList, tables, pre data-filename, info-card, steps, accordion-group, kbd, images, video embeds). NEVER Markdown or <h1>."
        },
        content_type: {
          type: "string",
          description: "Target hub slug: 'blog' (default), 'n' (newsletter), 'docs', 'guides', or custom CMS slug."
        },
        cms_id: { type: "string", description: "Optional target CMS UUID." },
        collection: { type: "string", description: "Collection name, slug, or ID for Docs/Guides." },
        slug: { type: "string", description: "Optional custom URL slug." },
        excerpt: { type: "string", description: "1-2 sentence teaser summary." },
        ai_summary: { type: "string", description: "Concise TL;DR summary." },
        hero_image_url: { type: "string", description: "Optional cover/hero image URL." },
        media_id: { type: "string", description: "Optional Media Library item ID." },
        cta_button_text: { type: "string", description: "Optional CTA button label." },
        cta_button_url: { type: "string", description: "Optional CTA button URL." },
        additional_details: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              value: { type: "string" }
            }
          }
        },
        seo_title: { type: "string", description: "Optional SEO meta title." },
        seo_description: { type: "string", description: "Optional SEO meta description." },
        seo_keywords: { type: "string", description: "Optional SEO keywords." },
        status: { type: "string", enum: ["draft", "publish", "published"], default: "draft" },
        published: { type: "boolean", description: "Publish immediately (true) or draft (false)." },
        hidden: { type: "boolean", default: false },
        hide_author: { type: "boolean", default: false }
      },
      required: ["title", "body_html"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const title = String(args.title || "").trim();
      const bodyHtml = String(args.body_html || "");
      const contentType = args.content_type || "blog";
      const postId = generateId("post");
      const rawSlug = args.slug || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const slug = rawSlug || `post-${Date.now()}`;
      const isPublished = args.published === true || args.status === "publish" || args.status === "published" ? 1 : 0;
      const isHidden = args.hidden ? 1 : 0;
      const isHideAuthor = args.hide_author ? 1 : 0;
      const plainText = bodyHtml.replace(/<[^>]+>/g, " ");
      const words = plainText.trim().split(/\s+/).filter(Boolean);
      const wordCount = words.length;
      const readingTime = Math.max(1, Math.ceil(wordCount / 200));
      await execute(
        `INSERT INTO content
         (id, profile_id, category_id, collection_id, cms_id, slug, title, body_html, excerpt, ai_summary, hero_image_url, media_id, cta_button_text, cta_button_url, additional_details, seo_title, seo_description, seo_keywords, published, hidden, hide_author, word_count, reading_time_mins, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'), strftime('%s','now'))`,
        [
          postId,
          profileId,
          contentType,
          args.collection || null,
          args.cms_id || null,
          slug,
          title,
          bodyHtml,
          args.excerpt || null,
          args.ai_summary || null,
          args.hero_image_url || null,
          args.media_id || null,
          args.cta_button_text || null,
          args.cta_button_url || null,
          args.additional_details ? JSON.stringify(args.additional_details) : "[]",
          args.seo_title || title,
          args.seo_description || args.excerpt || null,
          args.seo_keywords || null,
          isPublished,
          isHidden,
          isHideAuthor,
          wordCount,
          readingTime
        ]
      );
      return {
        id: postId,
        title,
        slug,
        content_type: contentType,
        published: isPublished === 1,
        word_count: wordCount,
        reading_time_mins: readingTime,
        status: isPublished === 1 ? "published" : "draft"
      };
    }
  },
  {
    name: "content_list",
    domain: "content",
    description: "List existing blog posts, newsletters, docs, guides, and custom hub entries for the active profile.",
    inputSchema: {
      type: "object",
      properties: {
        content_type: { type: "string", description: "Optional hub slug filter (e.g. 'blog', 'n', 'docs', 'guides')." },
        cms_id: { type: "string", description: "Optional target CMS UUID filter." },
        published_only: { type: "boolean", description: "If true, return only published entries.", default: false },
        limit: { type: "integer", description: "Maximum rows to return (default 30, max 100)." }
      }
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const limit = Math.min(Number(args.limit || 30), 100);
      let sql = "SELECT id, title, slug, excerpt, category_id, published, word_count, created_at FROM content WHERE profile_id = ?";
      const params = [profileId];
      if (args.content_type) {
        sql += " AND category_id = ?";
        params.push(args.content_type);
      }
      if (args.cms_id) {
        sql += " AND cms_id = ?";
        params.push(args.cms_id);
      }
      if (args.published_only) {
        sql += " AND published = 1";
      }
      sql += " ORDER BY created_at DESC LIMIT ?";
      params.push(limit);
      const rows = await query(sql, params);
      return {
        total: rows.length,
        items: rows.map((r) => ({
          id: r.id,
          title: r.title,
          slug: r.slug,
          excerpt: r.excerpt,
          content_type: r.category_id,
          published: Boolean(r.published),
          word_count: r.word_count,
          created_at: r.created_at
        }))
      };
    }
  },
  {
    name: "content_get",
    domain: "content",
    description: "Fetch full HTML content and metadata for an existing blog post, newsletter, doc, guide, or custom hub entry by ID or slug.",
    inputSchema: {
      type: "object",
      properties: {
        content_id_or_slug: { type: "string", description: "Content ID (e.g. 'post_...') or URL slug." },
        content_type: { type: "string", description: "Optional hub slug filter." },
        cms_id: { type: "string", description: "Optional target CMS UUID filter." }
      },
      required: ["content_id_or_slug"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.content_id_or_slug).trim();
      const rows = await query(
        "SELECT * FROM content WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1",
        [profileId, ref, ref]
      );
      if (rows.length === 0) {
        throw new Error(`Content not found with identifier: ${ref}`);
      }
      const row = rows[0];
      return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        body_html: row.body_html,
        excerpt: row.excerpt,
        ai_summary: row.ai_summary,
        hero_image_url: row.hero_image_url,
        content_type: row.category_id,
        published: Boolean(row.published),
        word_count: row.word_count,
        reading_time_mins: row.reading_time_mins,
        seo_title: row.seo_title,
        seo_description: row.seo_description
      };
    }
  },
  {
    name: "content_update",
    domain: "content",
    description: "Update an existing blog post, newsletter, doc, guide, or custom hub entry (HTML body, title, slug, collection, publish status, CTA, SEO).",
    inputSchema: {
      type: "object",
      properties: {
        content_id_or_slug: { type: "string", description: "Target content ID or URL slug." },
        title: { type: "string" },
        slug: { type: "string" },
        body_html: { type: "string" },
        collection: { type: "string" },
        excerpt: { type: "string" },
        ai_summary: { type: "string" },
        hero_image_url: { type: "string" },
        cta_button_text: { type: "string" },
        cta_button_url: { type: "string" },
        seo_title: { type: "string" },
        seo_description: { type: "string" },
        seo_keywords: { type: "string" },
        status: { type: "string", enum: ["draft", "publish", "published"] },
        published: { type: "boolean" },
        hidden: { type: "boolean" },
        hide_author: { type: "boolean" }
      },
      required: ["content_id_or_slug"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.content_id_or_slug).trim();
      const rows = await query("SELECT id FROM content WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1", [
        profileId,
        ref,
        ref
      ]);
      if (rows.length === 0) {
        throw new Error(`Content not found with identifier: ${ref}`);
      }
      const id = rows[0].id;
      const updates = [];
      const params = [];
      const stringFields = [
        "title",
        "slug",
        "body_html",
        "collection",
        "excerpt",
        "ai_summary",
        "hero_image_url",
        "cta_button_text",
        "cta_button_url",
        "seo_title",
        "seo_description",
        "seo_keywords"
      ];
      for (const field of stringFields) {
        if (args[field] !== void 0) {
          const col = field === "collection" ? "collection_id" : field;
          updates.push(`${col} = ?`);
          params.push(args[field]);
        }
      }
      if (args.published !== void 0) {
        updates.push("published = ?");
        params.push(args.published ? 1 : 0);
      } else if (args.status !== void 0) {
        updates.push("published = ?");
        params.push(args.status === "publish" || args.status === "published" ? 1 : 0);
      }
      if (args.hidden !== void 0) {
        updates.push("hidden = ?");
        params.push(args.hidden ? 1 : 0);
      }
      if (args.hide_author !== void 0) {
        updates.push("hide_author = ?");
        params.push(args.hide_author ? 1 : 0);
      }
      if (args.body_html) {
        const words = args.body_html.replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean);
        updates.push("word_count = ?", "reading_time_mins = ?");
        params.push(words.length, Math.max(1, Math.ceil(words.length / 200)));
      }
      if (updates.length === 0) {
        return { id, status: "no_changes" };
      }
      updates.push("updated_at = strftime('%s','now')");
      params.push(id, profileId);
      await execute(`UPDATE content SET ${updates.join(", ")} WHERE id = ? AND profile_id = ?`, params);
      return {
        id,
        status: "updated",
        updated_fields: Object.keys(args).filter((k) => k !== "content_id_or_slug")
      };
    }
  }
];

// src/tools/pages.ts
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
var __dirname = dirname(fileURLToPath(import.meta.url));
var sectionsCatalogCache = null;
function getSectionsCatalog() {
  if (sectionsCatalogCache) return sectionsCatalogCache;
  const candidates = [
    join(__dirname, "..", "skills", "pages", "references", "sections-catalog.json"),
    join(__dirname, "..", "..", "skills", "pages", "references", "sections-catalog.json"),
    join(__dirname, "..", "data", "sections-catalog.json")
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        sectionsCatalogCache = JSON.parse(readFileSync(p, "utf-8"));
        return sectionsCatalogCache;
      } catch (err) {
        console.error(`[Pages] Failed parsing ${p}:`, err);
      }
    }
  }
  console.error("[Pages] Could not locate sections-catalog.json in:", candidates);
  return { sections: [], themes: [] };
}
function parseAndNormalizeSections(rawVal, contentFallback = "") {
  let parsedList = [];
  if (Array.isArray(rawVal)) {
    parsedList = [...rawVal];
  } else if (typeof rawVal === "string") {
    try {
      const parsed = JSON.parse(rawVal);
      if (Array.isArray(parsed)) parsedList = parsed;
      else if (parsed && typeof parsed === "object") parsedList = [parsed];
    } catch {
    }
  } else if (rawVal && typeof rawVal === "object") {
    parsedList = [rawVal];
  }
  if (parsedList.length === 0 && contentFallback.trim()) {
    parsedList.push({
      id: generateId("sec"),
      type: "text",
      enabled: true,
      order: 0,
      data: {
        text: contentFallback.trim()
      }
    });
  }
  const sectionTypes = [];
  const normalized = [];
  parsedList.forEach((item, idx) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = { ...item };
      const id = typeof obj.id === "string" && obj.id.trim().length > 0 ? obj.id : generateId("sec");
      const secType = typeof obj.type === "string" && obj.type.trim().length > 0 ? obj.type : "text";
      obj.id = id;
      obj.type = secType;
      if (obj.enabled === void 0) obj.enabled = true;
      if (obj.order === void 0) obj.order = idx;
      if (obj.data === void 0) obj.data = {};
      sectionTypes.push(secType);
      normalized.push(obj);
    }
  });
  return {
    sectionsJson: JSON.stringify(normalized),
    sectionCount: normalized.length,
    sectionTypes
  };
}
function parseFaqJson(rawVal) {
  if (Array.isArray(rawVal)) {
    return JSON.stringify(rawVal);
  }
  if (typeof rawVal === "string") {
    try {
      const parsed = JSON.parse(rawVal);
      if (Array.isArray(parsed)) return JSON.stringify(parsed);
    } catch {
    }
  }
  return "[]";
}
function extractOrNormalizeSchema(args, html) {
  if (args.schema !== void 0) {
    if (Array.isArray(args.schema) && args.schema.length > 0) {
      return JSON.stringify(args.schema);
    }
    if (typeof args.schema === "string") {
      try {
        const parsed = JSON.parse(args.schema);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return args.schema;
        }
      } catch {
      }
    }
  }
  const fields = [];
  const seen = /* @__PURE__ */ new Set();
  const regex = /data-field=(?:"([^"]+)"|'([^']+)')/g;
  let match;
  while ((match = regex.exec(html)) !== null) {
    const fieldName = (match[1] ?? match[2] ?? "").trim();
    if (fieldName && !seen.has(fieldName) && /^[a-zA-Z0-9_-]+$/.test(fieldName)) {
      seen.add(fieldName);
      const lower = fieldName.toLowerCase();
      const fieldType = lower.includes("desc") || lower.includes("subtitle") || lower.includes("text") || lower.includes("content") ? "textarea" : "text";
      let label = "";
      let prevIsLower = false;
      for (const ch of fieldName) {
        if (ch >= "A" && ch <= "Z" && prevIsLower) {
          label += " ";
        }
        if (label.length === 0) {
          label += ch.toUpperCase();
        } else if (ch === "_" || ch === "-") {
          label += " ";
        } else {
          label += ch;
        }
        prevIsLower = ch >= "a" && ch <= "z";
      }
      fields.push({ name: fieldName, label, type: fieldType });
    }
  }
  if (!fields.some((f) => f.name === "bgColor" || f.name === "backgroundColor")) {
    fields.push({ name: "bgColor", label: "Background Color", type: "color" });
  }
  if (!fields.some((f) => f.name === "textColor" || f.name === "color")) {
    fields.push({ name: "textColor", label: "Text Color", type: "color" });
  }
  const btnUrlFields = [];
  for (const f of fields) {
    const lower = f.name.toLowerCase();
    if ((lower.includes("btn") || lower.includes("button")) && !lower.endsWith("url") && !lower.endsWith("link")) {
      const urlName = `${f.name}Url`;
      if (!fields.some((x) => x.name === urlName)) {
        btnUrlFields.push({
          name: urlName,
          label: `${f.label} Link (URL)`,
          type: "url"
        });
      }
    }
  }
  fields.push(...btnUrlFields);
  return JSON.stringify(fields);
}
function resolveCanonicalCategories(queryStr) {
  const q = queryStr.trim().toLowerCase();
  switch (q) {
    case "hero":
    case "banner":
    case "intro":
    case "landing_hero":
      return ["Hero"];
    case "navigation":
    case "nav":
    case "navbar":
    case "header":
    case "menu":
      return ["Navigation"];
    case "features":
    case "feature":
    case "use_cases":
    case "use-cases":
    case "usecases":
    case "services":
    case "benefits":
      return ["Features"];
    case "showcase":
    case "workspace":
    case "under_the_hood":
    case "split":
    case "demo":
    case "product":
      return ["Showcase"];
    case "conversion":
    case "commercial":
    case "pricing":
    case "price":
    case "plans":
    case "cta":
    case "call to action":
    case "sales":
    case "buy":
      return ["Conversion"];
    case "content":
    case "faq":
    case "faqs":
    case "questions":
    case "about":
    case "text":
    case "rich_text":
    case "copy":
    case "misc":
      return ["Content"];
    case "social proof":
    case "social_proof":
    case "socialproof":
    case "testimonials":
    case "testimonial":
    case "reviews":
    case "review":
    case "ratings":
    case "trust":
      return ["Social Proof"];
    case "footer":
    case "bottom":
      return ["Footer"];
    case "education":
    case "curriculum":
    case "course":
    case "syllabus":
    case "modules":
      return ["Education"];
    default:
      return [];
  }
}
function mapFullSection(sec) {
  return {
    type: sec.type ?? null,
    name: sec.name ?? null,
    theme: sec.theme ?? null,
    category: sec.category ?? null,
    description: sec.description ?? null,
    ai_summary: sec.ai_summary ?? null,
    when_to_use: sec.when_to_use ?? null,
    schema: sec.schema ?? null,
    sample_data: sec.default_data ?? null,
    reference_html: sec.reference_html ?? null,
    reference_css: sec.reference_css ?? null
  };
}
var pagesTools = [
  {
    name: "page_create",
    domain: "pages",
    description: 'Create a complete website page or landing page with title, slug, and visual sections. Use native sections by default (sc_navbar, sc_hero, sc_use_cases, sc_workspace, sc_under_the_hood, sc_footer, hero_section, pricing, faq, text). For custom HTML/CSS blocks, use component_create first and pass { "type": "custom", "component_id": id }.',
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Website page title (e.g. 'Home', 'About Us', 'Pricing', 'Services')" },
        slug: { type: "string", description: "URL slug for the page (e.g. 'home', 'about', 'pricing'), optional" },
        excerpt: { type: "string", description: "Short summary or meta excerpt for the page, optional" },
        sections: {
          type: "array",
          description: "List of visual section blocks. Common types & data schemas:\n- sc_navbar: { brandName, brandLogoUrl, links: [{label, url}], ctaText, ctaUrl, loginText, loginUrl, bgColor, isSticky }\n- sc_hero: { title, subtitle, primaryButtonText, primaryButtonUrl, secondaryButtonText, secondaryButtonUrl, noteText, githubRepo, bgColor }\n- sc_use_cases: { badgeText, title, subtitle, pillText, tabs: [{id, icon, title, eyebrow, subtitle, headline, body, code}], bgColor }\n- sc_workspace: { badgeText, title, subtitle, stats: [{value, label, description}], overviewTitle, overviewIcon, overviewSubtitle, tabs: [{id, title, subtitle, breadcrumb, code}], bgColor }\n- sc_under_the_hood: { badgeText, title, stats: [{value, label, description}], overviewTitle, overviewIcon, overviewSubtitle, tabs: [{id, title, subtitle, breadcrumb, code}], bgColor }\n- sc_footer: { brandName, brandLogoUrl, brandUrl, tagline, statusText, statusDotColor, columns: [{title, links: [{label, url}]}], copyright, githubUrl, twitterUrl, discordUrl, bgColor }\n- hero_section: { logoUrl, text1, text2, heading, text3, mediaUrl, text4, bgColor, highlightBoxColor }\n- pricing: { title, description, plans: [{offer, title, description, scarcity, price, sale_price, price_text, features: [{key, value}], cta_text, cta_url}], bgColor }\n- faq: { title, description, items: [{question, answer}], bgColor }\n- testimonials: { title, description, items: [{name, role, platform, url, quote, avatar_url, rating}], bgColor }\n- cta_section: { title, h3, description, richtext, buttonText, buttonUrl, bgColor }\n- text: { title, description, htmlContent, bgColor }\n- custom: { component_id: 'comp_...' } (must reference a component created via component_create)",
          items: { type: "object" }
        },
        content: { type: "string", description: "Fallback text or markdown if sections is not provided, optional" },
        faq: {
          type: "array",
          description: "Optional FAQ list [{ 'question': '...', 'answer': '...' }]",
          items: { type: "object" }
        },
        seo_title: { type: "string", description: "SEO page title, optional" },
        seo_description: { type: "string", description: "SEO meta description, optional" },
        seo_og_image: { type: "string", description: "OpenGraph image URL, optional" },
        published: { type: "boolean", description: "Whether to publish immediately (defaults to false for draft)", default: false }
      },
      required: ["title"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const title = String(args.title || "").trim();
      if (!title) {
        throw new Error("Title cannot be empty");
      }
      const defaultSlug = title.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().split(/\s+/).filter(Boolean).join("-");
      const slug = typeof args.slug === "string" && args.slug.trim() || defaultSlug || `page-${Date.now()}`;
      const contentMarkdown = String(
        args.content ?? args.body ?? args.content_markdown ?? ""
      );
      const { sectionsJson, sectionCount, sectionTypes } = parseAndNormalizeSections(
        args.sections,
        contentMarkdown
      );
      const faqJson = parseFaqJson(args.faq);
      const published = Boolean(args.published);
      const now = Math.floor(Date.now() / 1e3);
      const pageId = generateId("page");
      try {
        await execute(
          `INSERT INTO pages
           (id, profile_id, user_id, updated_by, slug, title, excerpt, sections, faq,
            published, nav_active, menu_active, footer_active,
            seo_title, seo_description, seo_og_image, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?, ?, ?, ?)`,
          [
            pageId,
            profileId,
            "agent",
            "agent",
            slug,
            title,
            args.excerpt ?? null,
            sectionsJson,
            faqJson,
            published ? 1 : 0,
            args.seo_title ?? null,
            args.seo_description ?? null,
            args.seo_og_image ?? null,
            now,
            now
          ]
        );
      } catch (err) {
        if (String(err?.message || err).includes("no column named updated_by")) {
          try {
            await execute("ALTER TABLE pages ADD COLUMN updated_by TEXT", []);
          } catch {
          }
          await execute(
            `INSERT INTO pages
             (id, profile_id, user_id, slug, title, excerpt, sections, faq,
              published, nav_active, menu_active, footer_active,
              seo_title, seo_description, seo_og_image, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?, ?, ?, ?)`,
            [
              pageId,
              profileId,
              "agent",
              slug,
              title,
              args.excerpt ?? null,
              sectionsJson,
              faqJson,
              published ? 1 : 0,
              args.seo_title ?? null,
              args.seo_description ?? null,
              args.seo_og_image ?? null,
              now,
              now
            ]
          );
        } else {
          throw err;
        }
      }
      return {
        success: true,
        page: {
          id: pageId,
          title,
          slug,
          published,
          section_count: sectionCount,
          section_types: sectionTypes,
          url: `/dashboard/pages/${pageId}`
        },
        message: `Website page '${title}' created successfully with ${sectionCount} section(s) (slug: /${slug})`
      };
    }
  },
  {
    name: "page_get",
    domain: "pages",
    description: "Fetch a website page and all its visual sections, faq, and metadata by page ID or slug.",
    inputSchema: {
      type: "object",
      properties: {
        page_id_or_slug: { type: "string", description: "Page ID or slug (e.g. 'about', 'pricing', 'page_xyz')" }
      },
      required: ["page_id_or_slug"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? "").trim();
      if (!target) {
        throw new Error("Missing required parameter: page_id_or_slug");
      }
      const rows = await query(
        `SELECT id, profile_id, slug, title, excerpt, sections, faq, published,
                nav_active, menu_active, footer_active, seo_title, seo_description,
                seo_og_image, created_at, updated_at
         FROM pages
         WHERE profile_id = ? AND (id = ? OR slug = ?)
         LIMIT 1`,
        [profileId, target, target]
      );
      if (rows.length === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }
      const p = rows[0];
      let sections = [];
      let faq = [];
      try {
        const parsed = JSON.parse(p.sections || "[]");
        if (Array.isArray(parsed)) sections = parsed;
      } catch {
      }
      try {
        const parsed = JSON.parse(p.faq || "[]");
        if (Array.isArray(parsed)) faq = parsed;
      } catch {
      }
      return {
        success: true,
        page: {
          id: p.id,
          profile_id: p.profile_id,
          slug: p.slug,
          title: p.title,
          excerpt: p.excerpt ?? null,
          sections,
          faq,
          section_count: sections.length,
          published: Number(p.published || 0) !== 0,
          nav_active: Number(p.nav_active ?? 1) !== 0,
          menu_active: Number(p.menu_active ?? 1) !== 0,
          footer_active: Number(p.footer_active ?? 1) !== 0,
          seo_title: p.seo_title ?? null,
          seo_description: p.seo_description ?? null,
          seo_og_image: p.seo_og_image ?? null,
          created_at: p.created_at,
          updated_at: p.updated_at,
          url: `/dashboard/pages/${p.id}`
        }
      };
    }
  },
  {
    name: "page_update",
    domain: "pages",
    description: "Update an existing website page's visual sections, title, slug, excerpt, FAQ, SEO metadata, or published status.",
    inputSchema: {
      type: "object",
      properties: {
        page_id_or_slug: { type: "string", description: "Page ID or slug (e.g. 'about', 'pricing', 'page_xyz')" },
        title: { type: "string", description: "New website page title, optional" },
        slug: { type: "string", description: "New URL slug, optional" },
        excerpt: { type: "string", description: "New excerpt or summary, optional" },
        sections: {
          type: "array",
          description: "Updated list of section blocks (see page_create for section schemas)",
          items: { type: "object" }
        },
        faq: { type: "array", description: "Updated FAQ items, optional", items: { type: "object" } },
        published: { type: "boolean", description: "Publish (true) or draft (false) status, optional" },
        seo_title: { type: "string", description: "Updated SEO title, optional" },
        seo_description: { type: "string", description: "Updated SEO description, optional" },
        seo_og_image: { type: "string", description: "Updated OpenGraph image URL, optional" }
      },
      required: ["page_id_or_slug"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? "").trim();
      if (!target) {
        throw new Error("Missing required parameter: page_id_or_slug");
      }
      const pages = await query(
        "SELECT id, slug, title FROM pages WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1",
        [profileId, target, target]
      );
      if (pages.length === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }
      const pageId = pages[0].id;
      let finalTitle = pages[0].title;
      let finalSlug = pages[0].slug;
      const updates = [];
      const params = [];
      if (typeof args.title === "string" && args.title.trim()) {
        finalTitle = args.title.trim();
        updates.push("title = ?");
        params.push(finalTitle);
      }
      if (typeof args.slug === "string" && args.slug.trim()) {
        finalSlug = args.slug.trim();
        updates.push("slug = ?");
        params.push(finalSlug);
      }
      if (typeof args.excerpt === "string") {
        updates.push("excerpt = ?");
        params.push(args.excerpt);
      }
      let sectionCount = null;
      let sectionTypes = null;
      if (args.sections !== void 0 || args.content !== void 0 || args.body !== void 0 || args.content_markdown !== void 0) {
        const contentFb = String(
          args.content ?? args.body ?? args.content_markdown ?? ""
        );
        const normalized = parseAndNormalizeSections(args.sections, contentFb);
        updates.push("sections = ?");
        params.push(normalized.sectionsJson);
        sectionCount = normalized.sectionCount;
        sectionTypes = normalized.sectionTypes;
      }
      if (args.faq !== void 0) {
        updates.push("faq = ?");
        params.push(parseFaqJson(args.faq));
      }
      if (typeof args.published === "boolean") {
        updates.push("published = ?");
        params.push(args.published ? 1 : 0);
      }
      if (typeof args.seo_title === "string") {
        updates.push("seo_title = ?");
        params.push(args.seo_title);
      }
      if (typeof args.seo_description === "string") {
        updates.push("seo_description = ?");
        params.push(args.seo_description);
      }
      if (typeof args.seo_og_image === "string") {
        updates.push("seo_og_image = ?");
        params.push(args.seo_og_image);
      }
      const now = Math.floor(Date.now() / 1e3);
      const baseParams = [...params];
      const baseUpdates = [...updates];
      updates.push("updated_at = ?", "updated_by = ?");
      params.push(now, "agent", profileId, pageId);
      try {
        await execute(
          `UPDATE pages SET ${updates.join(", ")} WHERE profile_id = ? AND id = ?`,
          params
        );
      } catch (err) {
        if (String(err?.message || err).includes("no column named updated_by")) {
          baseUpdates.push("updated_at = ?");
          baseParams.push(now, profileId, pageId);
          await execute(
            `UPDATE pages SET ${baseUpdates.join(", ")} WHERE profile_id = ? AND id = ?`,
            baseParams
          );
        } else {
          throw err;
        }
      }
      return {
        success: true,
        page: {
          id: pageId,
          title: finalTitle,
          slug: finalSlug,
          section_count: sectionCount,
          section_types: sectionTypes,
          url: `/dashboard/pages/${pageId}`
        },
        message: `Website page '${finalTitle}' updated successfully`
      };
    }
  },
  {
    name: "page_publish",
    domain: "pages",
    description: "Toggle published or draft status for a website page by ID or slug.",
    inputSchema: {
      type: "object",
      properties: {
        page_id_or_slug: { type: "string", description: "Page ID or slug (e.g. 'about', 'page_xyz')" },
        published: {
          type: "boolean",
          description: "True to publish, false to unpublish/draft (defaults to true)",
          default: true
        }
      },
      required: ["page_id_or_slug"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? "").trim();
      if (!target) {
        throw new Error("Missing required parameter: page_id_or_slug");
      }
      const rawPub = args.published !== void 0 ? args.published : args.publish;
      const publishState = typeof rawPub === "boolean" ? rawPub : true;
      const now = Math.floor(Date.now() / 1e3);
      let res;
      try {
        res = await execute(
          `UPDATE pages
           SET published = ?, updated_at = ?, updated_by = ?
           WHERE profile_id = ? AND (id = ? OR slug = ?)`,
          [publishState ? 1 : 0, now, "agent", profileId, target, target]
        );
      } catch (err) {
        if (String(err?.message || err).includes("no column named updated_by")) {
          res = await execute(
            `UPDATE pages
             SET published = ?, updated_at = ?
             WHERE profile_id = ? AND (id = ? OR slug = ?)`,
            [publishState ? 1 : 0, now, profileId, target, target]
          );
        } else {
          throw err;
        }
      }
      if (res.rowsAffected === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }
      return {
        success: true,
        target,
        published: publishState,
        message: `Page '${target}' is now ${publishState ? "published" : "draft"}`
      };
    }
  },
  {
    name: "page_list",
    domain: "pages",
    description: "List all website pages, URLs, slugs, and publication statuses for the profile.",
    inputSchema: {
      type: "object",
      properties: {
        published_only: { type: "boolean", description: "Filter to only show published pages, optional" }
      }
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      let sql = "SELECT id, title, slug, excerpt, published, sections, updated_at FROM pages WHERE profile_id = ?";
      if (args.published_only) {
        sql += " AND published = 1";
      }
      sql += " ORDER BY updated_at DESC LIMIT 50";
      const rows = await query(sql, [profileId]);
      return {
        total: rows.length,
        pages: rows.map((r) => {
          let sectionCount = 0;
          try {
            const parsed = JSON.parse(r.sections || "[]");
            if (Array.isArray(parsed)) sectionCount = parsed.length;
          } catch {
          }
          return {
            id: r.id,
            title: r.title,
            slug: r.slug,
            excerpt: r.excerpt ?? null,
            published: Number(r.published || 0) !== 0,
            section_count: sectionCount,
            updated_at: r.updated_at
          };
        })
      };
    }
  },
  {
    name: "component_create",
    domain: "pages",
    description: "Create a bespoke custom HTML/CSS/JS section component saved in user_components. To make it editable in the Visual Builder, every text element must have `contenteditable=\"true\"` and `data-field=\"fieldName\"`, and buttons/images should have `data-element-type=\"button|image|link\"`. Include `schema` with field types ('text', 'textarea', 'url', 'color', 'image') for full editing in the Section Editor slideover.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Component name (e.g. 'ROI Profit Calculator', 'Interactive Timeline', 'Hero Banner')" },
        html: {
          type: "string",
          description: 'Complete HTML markup. MUST include `contenteditable="true"` and `data-field="..."` on text elements, and `data-element-type="..."` on interactive elements so they can be edited inline in the Visual Builder.'
        },
        css: { type: "string", description: "Scoped CSS styles for the component (e.g. `.comp-name { ... }`), optional" },
        js: { type: "string", description: "Client-side JavaScript interaction logic, optional" },
        ts: { type: "string", description: "TypeScript / TSX component source if maintaining a Qwik or React component definition, optional" },
        schema: {
          type: "array",
          description: "Form fields for the Section Editor slideover. REQUIRED for full field editing. Array of objects: [{ name: 'title', label: 'Headline', type: 'text' }, { name: 'primaryBtnUrl', label: 'Button URL', type: 'url' }, { name: 'bgColor', label: 'Background Color', type: 'color' }, { name: 'textColor', label: 'Text Color', type: 'color' }]. Supported types: 'text', 'textarea', 'color', 'url', 'image', 'select'.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              label: { type: "string" },
              type: { type: "string", enum: ["text", "textarea", "color", "url", "image", "select", "boolean"] },
              options: { type: "array", items: { type: "string" } }
            },
            required: ["name", "label", "type"]
          }
        },
        collection: { type: "string", description: "Category or collection name (e.g. 'Hero', 'Marketing', 'Widgets', 'Custom'), default 'Custom'" }
      },
      required: ["name", "html"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const name = String(args.name || "").trim();
      if (!name) throw new Error("Parameter name cannot be empty");
      const html = String(args.html || "").trim();
      if (!html) throw new Error("Parameter html cannot be empty");
      const css = typeof args.css === "string" ? args.css : "";
      const js = typeof args.js === "string" ? args.js : "";
      const ts = typeof args.ts === "string" ? args.ts : "";
      const rawCollection = typeof args.collection === "string" ? args.collection.trim() : "";
      const rawType = typeof args.type === "string" ? args.type.trim() : "";
      let collection = "Custom";
      let compType = "custom";
      if (rawCollection) {
        const colMap = {
          hero: "Hero",
          navigation: "Navigation",
          nav: "Navigation",
          header: "Navigation",
          content: "Content",
          conversion: "Conversion",
          pricing: "Conversion",
          commercial: "Conversion",
          "social proof": "Social Proof",
          social_proof: "Social Proof",
          testimonials: "Social Proof",
          showcase: "Showcase",
          footer: "Footer",
          education: "Education",
          curriculum: "Education"
        };
        collection = colMap[rawCollection.toLowerCase()] ?? rawCollection;
        compType = rawType || collection.toLowerCase();
      } else {
        const nameLower = name.toLowerCase();
        const typeLower = rawType.toLowerCase();
        if (nameLower.includes("hero") || typeLower.includes("hero")) {
          collection = "Hero";
          compType = "hero";
        } else if (nameLower.includes("nav") || nameLower.includes("header") || typeLower.includes("nav")) {
          collection = "Navigation";
          compType = "sc_navbar";
        } else if (nameLower.includes("footer") || typeLower.includes("footer")) {
          collection = "Footer";
          compType = "sc_footer";
        } else if (nameLower.includes("price") || nameLower.includes("pricing") || typeLower.includes("pricing")) {
          collection = "Conversion";
          compType = "pricing";
        } else if (nameLower.includes("testimonial") || nameLower.includes("review")) {
          collection = "Social Proof";
          compType = "testimonials";
        } else if (nameLower.includes("faq") || nameLower.includes("question")) {
          collection = "Content";
          compType = "faq";
        } else if (nameLower.includes("showcase") || nameLower.includes("feature")) {
          collection = "Showcase";
          compType = "features";
        }
      }
      const isGlobal = args.is_global === true || Number(args.is_global) === 1 ? 1 : 0;
      const compId = generateId("comp");
      const now = Math.floor(Date.now() / 1e3);
      const schemaJson = extractOrNormalizeSchema(args, html);
      try {
        await execute(
          `INSERT INTO user_components
             (id, profile_id, name, thumbnail_url, html, css, js, ts, schema, source, type, collection, is_primary, is_global, created_at)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'agent', ?, ?, 0, ?, ?)`,
          [compId, profileId, name, html, css, js, ts, schemaJson, compType, collection, isGlobal, now]
        );
      } catch (err) {
        const msg = String(err?.message || err);
        if (msg.includes("no column named is_global")) {
          try {
            await execute("ALTER TABLE user_components ADD COLUMN is_global INTEGER DEFAULT 0", []);
          } catch {
          }
          await execute(
            `INSERT INTO user_components
               (id, profile_id, name, thumbnail_url, html, css, js, ts, schema, source, type, collection, is_primary, is_global, created_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'agent', ?, ?, 0, ?, ?)`,
            [compId, profileId, name, html, css, js, ts, schemaJson, compType, collection, isGlobal, now]
          );
        } else if (msg.includes("no column named ts")) {
          try {
            await execute("ALTER TABLE user_components ADD COLUMN ts TEXT", []);
          } catch {
          }
          await execute(
            `INSERT INTO user_components
               (id, profile_id, name, thumbnail_url, html, css, js, schema, source, type, collection, is_primary, created_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'agent', ?, ?, 0, ?)`,
            [compId, profileId, name, html, css, js, schemaJson, compType, collection, now]
          );
        } else {
          throw err;
        }
      }
      return {
        success: true,
        component: {
          id: compId,
          name,
          collection,
          is_global: isGlobal,
          section_reference: {
            type: "custom",
            component_id: compId
          }
        },
        message: `Custom component '${name}' created successfully with ID '${compId}'. Add to a page with {'type': 'custom', 'component_id': '${compId}'}.`
      };
    }
  },
  {
    name: "component_list",
    domain: "pages",
    description: "List all custom components stored in user_components for the profile.",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string", description: "Optional collection filter, optional" }
      }
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const collectionFilter = typeof args.collection === "string" ? args.collection.trim() : "";
      let rows = [];
      try {
        const sql = collectionFilter ? "SELECT id, name, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 50" : "SELECT id, name, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? ORDER BY created_at DESC LIMIT 50";
        rows = await query(sql, collectionFilter ? [profileId, collectionFilter] : [profileId]);
      } catch {
        const fbSql = collectionFilter ? "SELECT id, name, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 50" : "SELECT id, name, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? ORDER BY created_at DESC LIMIT 50";
        rows = await query(fbSql, collectionFilter ? [profileId, collectionFilter] : [profileId]);
      }
      return {
        total: rows.length,
        components: rows.map((r) => ({
          id: r.id,
          name: r.name,
          collection: r.collection || "Custom",
          type: r.type || "custom",
          source: r.source || "manual",
          is_global: Number(r.is_global || 0),
          created_at: r.created_at
        }))
      };
    }
  },
  {
    name: "component_get",
    domain: "pages",
    description: "Fetch a custom component by its ID with full HTML, CSS, and JS source.",
    inputSchema: {
      type: "object",
      properties: {
        component_id: { type: "string", description: "Component ID (e.g. 'comp_xyz')" }
      },
      required: ["component_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const componentId = String(args.component_id ?? args.id ?? "").trim();
      if (!componentId) {
        throw new Error("Missing required parameter: component_id");
      }
      let rows = [];
      try {
        rows = await query(
          "SELECT id, name, html, css, js, schema, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? AND id = ? LIMIT 1",
          [profileId, componentId]
        );
      } catch {
        rows = await query(
          "SELECT id, name, html, css, js, schema, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? AND id = ? LIMIT 1",
          [profileId, componentId]
        );
      }
      if (rows.length === 0) {
        throw new Error(`Custom component with ID '${componentId}' not found`);
      }
      const c = rows[0];
      return {
        component: {
          id: c.id,
          name: c.name,
          html: c.html || "",
          css: c.css || "",
          js: c.js || "",
          schema: c.schema || "[]",
          collection: c.collection || "Custom",
          type: c.type || "custom",
          source: c.source || "manual",
          is_global: Number(c.is_global || 0),
          created_at: c.created_at
        }
      };
    }
  },
  {
    name: "page_get_section_schema",
    domain: "pages",
    description: `Inspect JSON schema, data fields, and reference HTML/CSS blueprints for native sections. MANDATORY before designing a custom component: inspect blueprints from the MATCHING native category ('category: "Content"' for FAQs/text, 'category: "Conversion"' for pricing/CTA, 'category: "Hero"' for hero headers, 'category: "Features"' for feature tabs/grids, 'category: "Showcase"' for split previews, 'category: "Social Proof"' for testimonials). Also supports specific 'section_types' or 'theme'.`,
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "PRIMARY FILTER: Section category to inspect blueprints for ('Hero', 'Features', 'Conversion', 'Content', 'Social Proof', 'Showcase', 'Navigation', 'Footer', or 'list' to see all categories). Returns all native sections in that category."
        },
        section_type: {
          type: "string",
          description: "Specific section type (e.g. 'sc_hero', 'pricing', 'faq'), comma-separated types, or theme discovery ('themes')."
        },
        section_types: {
          type: "array",
          items: { type: "string" },
          description: "Array of specific section types to inspect simultaneously (e.g. ['sc_hero', 'hero_section'])."
        },
        theme: {
          type: "string",
          description: "Theme name filter (e.g. 'superconsole', 'classic', 'nike', 'tesla', or 'list' to discover all themes)."
        },
        limit: {
          type: "number",
          description: "Max number of sections to return (e.g. 5). Defaults to returning all matching sections."
        }
      }
    },
    handler: async (args, _ctx) => {
      const catalog = getSectionsCatalog();
      const sections = Array.isArray(catalog.sections) ? catalog.sections : [];
      const themesList = Array.isArray(catalog.themes) ? catalog.themes : [];
      const requestedTypes = [];
      const arrInput = args.section_types ?? args.types;
      if (Array.isArray(arrInput)) {
        for (const v of arrInput) {
          if (typeof v === "string") {
            const t = v.trim().toLowerCase();
            if (t && !requestedTypes.includes(t)) requestedTypes.push(t);
          }
        }
      } else if (typeof args.section_type === "string") {
        for (const part of args.section_type.split(",")) {
          const t = part.trim().toLowerCase();
          if (t && !requestedTypes.includes(t)) requestedTypes.push(t);
        }
      }
      const themeFilter = String(args.theme ?? "").trim().toLowerCase();
      const categoryFilter = String(args.category ?? "").trim().toLowerCase();
      const limit = typeof args.limit === "number" && args.limit >= 0 ? Math.floor(args.limit) : void 0;
      if (requestedTypes.includes("themes") || themeFilter === "list" || themeFilter === "all") {
        return {
          available_themes: themesList,
          usage: "To fetch all section blocks tailored to a specific theme, call page_get_section_schema with theme (e.g. 'superconsole', 'classic', 'nike', 'tesla')."
        };
      }
      if (categoryFilter) {
        if (categoryFilter === "list" || categoryFilter === "all") {
          return {
            categories: [
              { name: "Hero", description: "Hero banners, main headlines, intro sections", sections: ["sc_hero", "hero_section"] },
              { name: "Navigation", description: "Top navigation header with brand and links", sections: ["sc_navbar"] },
              { name: "Features", description: "Feature highlights, interactive tabs, capability grids", sections: ["sc_use_cases"] },
              { name: "Showcase", description: "Split product previews, architecture, live terminals", sections: ["sc_workspace", "sc_under_the_hood"] },
              { name: "Conversion", description: "Pricing tiers, subscription plans, CTA banners", sections: ["pricing", "cta_section"] },
              { name: "Content", description: "FAQ accordions, about company, rich text articles", sections: ["faq", "about_section", "text"] },
              { name: "Social Proof", description: "Customer testimonials, reviews, trust badges", sections: ["testimonials"] },
              { name: "Footer", description: "Site footer, copyright, legal links, status indicator", sections: ["sc_footer"] },
              { name: "Education", description: "Curriculum, course modules, lesson plans", sections: ["curriculum"] }
            ],
            guidance: "MANDATORY: When designing any custom component, first inspect the matching category via page_get_section_schema(category: '<Category>') to learn layout, typography, CSS variables, and data-fields."
          };
        }
        const matchedCategories = resolveCanonicalCategories(categoryFilter);
        let matches = sections.filter((sec) => {
          const secCat = String(sec.category ?? "");
          if (matchedCategories.length > 0) {
            return matchedCategories.some((c) => c.toLowerCase() === secCat.toLowerCase());
          }
          return secCat.toLowerCase().includes(categoryFilter) || String(sec.type ?? "").toLowerCase() === categoryFilter;
        }).map(mapFullSection);
        if (limit !== void 0) matches = matches.slice(0, limit);
        return {
          category: matchedCategories[0] ?? categoryFilter,
          filter: `category: ${categoryFilter}`,
          count: matches.length,
          sections: matches,
          guidance: "MANDATORY: Learn layout structure, typography scale, responsive breakpoints, and CSS variables from these matching category blueprints before building custom components."
        };
      }
      if (requestedTypes.length > 1) {
        let matches = [];
        for (const req of requestedTypes) {
          const found = sections.find((sec) => {
            const matchesType = String(sec.type ?? "").toLowerCase() === req;
            const matchesAlias = Array.isArray(sec.aliases) && sec.aliases.some((a) => String(a).toLowerCase() === req);
            return matchesType || matchesAlias;
          });
          if (found) matches.push(mapFullSection(found));
        }
        if (limit !== void 0) matches = matches.slice(0, limit);
        return {
          requested_types: requestedTypes,
          count: matches.length,
          sections: matches,
          guidance: "Compare the reference blueprints to craft your bespoke custom component."
        };
      }
      if (requestedTypes.length === 1) {
        const singleType = requestedTypes[0];
        if (singleType !== "list" && singleType !== "all") {
          const canonicalCats = resolveCanonicalCategories(singleType);
          const isCategoryWord = [
            "hero",
            "content",
            "features",
            "showcase",
            "conversion",
            "commercial",
            "social proof",
            "social_proof",
            "footer",
            "navigation",
            "education"
          ].includes(singleType);
          if (isCategoryWord && canonicalCats.length > 0) {
            let categoryMatches = sections.filter(
              (sec) => canonicalCats.some(
                (c) => c.toLowerCase() === String(sec.category ?? "").toLowerCase()
              )
            ).map(mapFullSection);
            if (categoryMatches.length > 0) {
              if (limit !== void 0) categoryMatches = categoryMatches.slice(0, limit);
              return {
                query: singleType,
                category: canonicalCats[0],
                category_matches: categoryMatches.length,
                sections: categoryMatches,
                guidance: "Compare reference blueprints and 'when_to_use' to choose or craft the best section."
              };
            }
          }
          const exactMatch = sections.find((sec) => {
            const matchesType = String(sec.type ?? "").toLowerCase() === singleType;
            const matchesAlias = Array.isArray(sec.aliases) && sec.aliases.some((a) => String(a).toLowerCase() === singleType);
            return matchesType || matchesAlias;
          });
          if (exactMatch) {
            const secCat = exactMatch.category || "Custom";
            return {
              ...mapFullSection(exactMatch),
              rules: exactMatch.rules ?? null,
              category_guidance: `To inspect all native blueprints in the '${secCat}' category, call page_get_section_schema(category: '${secCat}')`
            };
          }
          let subMatches = sections.filter((sec) => String(sec.category ?? "").toLowerCase().includes(singleType)).map(mapFullSection);
          if (subMatches.length > 0) {
            if (limit !== void 0) subMatches = subMatches.slice(0, limit);
            return {
              query: singleType,
              category_matches: subMatches.length,
              sections: subMatches,
              guidance: "Compare reference blueprints and 'when_to_use' to choose or craft the best section."
            };
          }
        }
      }
      if (themeFilter) {
        let matches = sections.filter((sec) => String(sec.theme ?? "").toLowerCase() === themeFilter).map(mapFullSection);
        if (limit !== void 0) matches = matches.slice(0, limit);
        return {
          filter: `theme: ${themeFilter}`,
          count: matches.length,
          sections: matches,
          guidance: "Assemble landing page using sections from this theme to ensure unified visual aesthetics."
        };
      }
      const effectiveLimit = limit ?? 12;
      const list = sections.slice(0, effectiveLimit).map((sec) => ({
        type: sec.type ?? null,
        name: sec.name ?? null,
        theme: sec.theme ?? null,
        category: sec.category ?? null,
        description: sec.description ?? null,
        ai_summary: sec.ai_summary ?? null,
        when_to_use: sec.when_to_use ?? null
      }));
      return {
        catalog_summary: "BusinessKit native visual sections catalog (single source of truth from pagex).",
        returned_sections: list.length,
        total_available: sections.length,
        available_sections: list,
        usage: "To inspect the exact code blueprint, schema, and HTML/CSS for specific sections, call page_get_section_schema with section_type (e.g. 'sc_hero'), section_types (e.g. ['sc_hero', 'hero_section']), or category (e.g. 'hero')."
      };
    }
  }
];

// src/tools/domains.ts
var domainTools = [
  {
    name: "domain_list_expiring",
    domain: "domains",
    description: "List tracked domains from my_domains that are expired or expiring within N days (defaults to 30 days). Returns days left, registrar, auto-renew status, renewal price, and notes.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "Lookahead horizon in days (e.g. 7, 30, 60). Defaults to 30." }
      }
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const days = Number(args.days || 30);
      const horizonSecs = Math.floor(Date.now() / 1e3) + days * 86400;
      const rows = await query(
        `SELECT id, domain_name, registrar, expiry_date, auto_renew, renewal_price, agent_notes, status
         FROM my_domains
         WHERE profile_id = ? AND (expiry_date <= ? OR status = 'expired')
         ORDER BY expiry_date ASC LIMIT 50`,
        [profileId, horizonSecs]
      );
      return {
        lookahead_days: days,
        total: rows.length,
        domains: rows.map((r) => ({
          id: r.id,
          domain: r.domain_name,
          registrar: r.registrar,
          expiry_date: r.expiry_date,
          auto_renew: Boolean(r.auto_renew),
          renewal_price: r.renewal_price,
          agent_notes: r.agent_notes,
          status: r.status
        }))
      };
    }
  },
  {
    name: "domain_set_agent_notes",
    domain: "domains",
    description: "Record agent analysis, recommendation, or renewal reminders into agent_notes on a domain without overwriting user notes.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Domain row ID or domain name (e.g. 'dom_xyz' or 'example.com')" },
        text: { type: "string", description: "Agent analysis or notes to save" }
      },
      required: ["id", "text"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const ref = String(args.id).trim();
      const text = String(args.text).trim();
      const domains = await query(
        "SELECT id, domain_name FROM my_domains WHERE profile_id = ? AND (id = ? OR domain_name = ?) LIMIT 1",
        [profileId, ref, ref]
      );
      if (domains.length === 0) {
        throw new Error(`Domain not found with identifier: ${ref}`);
      }
      const domain = domains[0];
      await execute(
        "UPDATE my_domains SET agent_notes = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [text, domain.id, profileId]
      );
      return {
        id: domain.id,
        domain: domain.domain_name,
        agent_notes: text,
        status: "updated"
      };
    }
  }
];

// src/tools/inbox.ts
var inboxTools = [
  {
    name: "inbox_tool_set_category",
    domain: "inbox",
    description: "Classify an email thread into a named category bucket (e.g. 'billing', 'support', 'sales', 'spam').",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID to classify (e.g. th_...)" },
        category: { type: "string", description: "Category label to apply (e.g. 'billing', 'support', 'sales')" }
      },
      required: ["thread_id", "category"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      const category = String(args.category).trim();
      await execute(
        "UPDATE inbox_threads SET category = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [category, threadId, profileId]
      );
      return { thread_id: threadId, category, status: "updated" };
    }
  },
  {
    name: "inbox_tool_set_state",
    domain: "inbox",
    description: "Transition an email thread state: open \u2192 snoozed, closed, or archived.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID (e.g. th_...)" },
        state: { type: "string", enum: ["open", "snoozed", "closed", "archived"], description: "New thread state" }
      },
      required: ["thread_id", "state"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      const state = String(args.state).trim();
      await execute(
        "UPDATE inbox_threads SET state = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [state, threadId, profileId]
      );
      return { thread_id: threadId, state, status: "updated" };
    }
  },
  {
    name: "inbox_tool_add_label",
    domain: "inbox",
    description: "Append a label tag to a thread's label list.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID" },
        label: { type: "string", description: "Label to add (e.g. 'vip', 'follow-up')" }
      },
      required: ["thread_id", "label"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      const label = String(args.label).trim();
      const threads = await query(
        "SELECT labels FROM inbox_threads WHERE id = ? AND profile_id = ? LIMIT 1",
        [threadId, profileId]
      );
      let labels = [];
      if (threads.length > 0 && threads[0].labels) {
        try {
          labels = JSON.parse(threads[0].labels);
        } catch {
        }
      }
      if (!labels.includes(label)) {
        labels.push(label);
      }
      await execute(
        "UPDATE inbox_threads SET labels = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [JSON.stringify(labels), threadId, profileId]
      );
      return { thread_id: threadId, labels, status: "updated" };
    }
  },
  {
    name: "inbox_tool_link_entity",
    domain: "inbox",
    description: "Link an email thread to a CRM entity such as a contact, deal, or order.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID" },
        entity_type: { type: "string", description: "Entity type (e.g. 'contact', 'deal', 'order')" },
        entity_id: { type: "string", description: "Entity ID (e.g. ct_..., deal_...)" }
      },
      required: ["thread_id", "entity_type", "entity_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      const entityType = String(args.entity_type).trim();
      const entityId = String(args.entity_id).trim();
      await execute(
        "UPDATE inbox_threads SET entity_type = ?, entity_id = ?, updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [entityType, entityId, threadId, profileId]
      );
      return { thread_id: threadId, entity_type: entityType, entity_id: entityId, status: "linked" };
    }
  },
  {
    name: "inbox_tool_draft_reply",
    domain: "inbox",
    description: "Draft an outbound email reply stored with author=agent.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID to reply to" },
        mailbox_id: { type: "string", description: "Mailbox ID to send from" },
        body: { type: "string", description: "Email body text" },
        subject: { type: "string", description: "Email subject line (default: 'Re:')" },
        to_addrs: { type: "string", description: "Comma-separated recipient addresses" }
      },
      required: ["thread_id", "mailbox_id", "body"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const msgId = generateId("msg");
      const threadId = String(args.thread_id).trim();
      const mailboxId = String(args.mailbox_id).trim();
      const body = String(args.body);
      const subject = String(args.subject || "Re:");
      const toAddrs = String(args.to_addrs || "");
      await execute(
        `INSERT INTO inbox_messages
         (id, profile_id, thread_id, mailbox_id, direction, author, subject, body_html, to_addrs, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'outbound', 'agent', ?, ?, ?, 'draft', strftime('%s','now'), strftime('%s','now'))`,
        [msgId, profileId, threadId, mailboxId, subject, body, toAddrs]
      );
      return {
        message_id: msgId,
        thread_id: threadId,
        status: "draft_created",
        author: "agent"
      };
    }
  },
  {
    name: "inbox_tool_schedule_send",
    domain: "inbox",
    description: "Schedule a draft message to be sent at a future Unix timestamp.",
    inputSchema: {
      type: "object",
      properties: {
        message_id: { type: "string", description: "Draft message ID" },
        send_after: { type: "integer", description: "Unix timestamp (seconds) when to send" }
      },
      required: ["message_id", "send_after"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const msgId = String(args.message_id).trim();
      const sendAfter = Number(args.send_after);
      await execute(
        "UPDATE inbox_messages SET send_after = ?, state = 'scheduled', updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [sendAfter, msgId, profileId]
      );
      return { message_id: msgId, send_after: sendAfter, status: "scheduled" };
    }
  },
  {
    name: "inbox_tool_archive",
    domain: "inbox",
    description: "Archive an email thread \u2014 sets state=archived.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID to archive" }
      },
      required: ["thread_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      await execute(
        "UPDATE inbox_threads SET state = 'archived', updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
        [threadId, profileId]
      );
      return { thread_id: threadId, status: "archived" };
    }
  },
  {
    name: "inbox_tool_extract_verification_code",
    domain: "inbox",
    description: "Extract an OTP, PIN, or verification code from the latest inbound message in a thread.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string", description: "Thread ID to scan for verification codes" }
      },
      required: ["thread_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const threadId = String(args.thread_id).trim();
      const msgs = await query(
        "SELECT body_html FROM inbox_messages WHERE thread_id = ? AND profile_id = ? AND direction = 'inbound' ORDER BY created_at DESC LIMIT 1",
        [threadId, profileId]
      );
      if (msgs.length === 0) {
        return { thread_id: threadId, code: null, message: "No inbound messages found in thread" };
      }
      const text = msgs[0].body_html || "";
      const match = text.match(/\b(?:\d{4}|\d{6}|\d{8})\b/);
      return {
        thread_id: threadId,
        code: match ? match[0] : null
      };
    }
  },
  {
    name: "inbox_tool_save_attachments",
    domain: "inbox",
    description: "Flag all attachments on a message to be auto-filed into the media library.",
    inputSchema: {
      type: "object",
      properties: {
        message_id: { type: "string", description: "Message ID whose attachments should be filed" }
      },
      required: ["message_id"]
    },
    handler: async (args, ctx) => {
      const profileId = ctx.profileId;
      const messageId = String(args.message_id).trim();
      await execute(
        "UPDATE inbox_attachments SET storage = 'media' WHERE message_id = ? AND profile_id = ?",
        [messageId, profileId]
      );
      return { message_id: messageId, status: "attachments_filed" };
    }
  }
];

// src/tools/system.ts
var systemTools = [
  {
    name: "system_get_capabilities",
    domain: "system",
    description: "Discover all available BusinessKit platform capabilities, domains, tool counts, and features. Call when the user asks what abilities, tools, or domains exist.",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Optional domain filter (e.g. 'shop', 'crm', 'content', 'pages', 'domains')" }
      }
    },
    handler: async (args, _ctx) => {
      const filter = args.domain?.toLowerCase()?.trim();
      const domains = [
        { name: "shop", description: "Shop, inventory restock, purchase invoices, billing, and stock ledger" },
        { name: "crm", description: "Customer relationship management, leads, contacts, and outreach" },
        {
          name: "content",
          description: "Multi-hub CMS content publishing (blog, docs, guides, notes, newsletter) with rich HTML"
        },
        { name: "pages", description: "Website pages, landing pages, site content, and publishing" },
        { name: "domains", description: "Domain portfolio management, RDAP status, expiry tracking, and renewal reminders" },
        { name: "inbox", description: "Unified inbox \u2014 thread triage, labelling, reply drafting, scheduling, and archiving" },
        { name: "system", description: "Platform introspection, profile switching, and agent system utilities" }
      ];
      const matchingDomains = filter && filter !== "all" ? domains.filter((d) => d.name === filter) : domains;
      return {
        platform: "BusinessKit",
        architecture: "Model Context Protocol (MCP) stdio JSON-RPC server",
        active_domains: matchingDomains,
        database_connected: isDbConfigured(),
        total_tools: 36
      };
    }
  },
  {
    name: "profile_list",
    domain: "system",
    description: "List all business/organization profiles available in the active database and check which one is active.",
    inputSchema: {
      type: "object",
      properties: {}
    },
    handler: async (_args, ctx) => {
      let profiles = [];
      if (isDbConfigured()) {
        try {
          profiles = await query("SELECT id, title, slug FROM profiles LIMIT 50");
        } catch (err) {
          console.error("[Profile] Profiles query error:", err);
        }
      }
      return {
        active_profile: ctx.profileId,
        available_profiles: profiles.length > 0 ? profiles : [{ id: ctx.profileId, title: "Default Business" }],
        total: profiles.length > 0 ? profiles.length : 1
      };
    }
  },
  {
    name: "profile_switch",
    domain: "system",
    description: "Switch the active business/organization profile for this MCP session.",
    inputSchema: {
      type: "object",
      properties: {
        profile_id: { type: "string", description: "The profile ID to switch to" }
      },
      required: ["profile_id"]
    },
    handler: async (args, _ctx) => {
      const newProfileId = String(args.profile_id).trim();
      if (!newProfileId) {
        throw new Error("profile_id is required");
      }
      setActiveProfileId(newProfileId);
      return {
        success: true,
        active_profile: newProfileId,
        status: "switched"
      };
    }
  }
];

// src/tools/index.ts
var allTools = [
  ...shopTools,
  ...crmTools,
  ...contentTools,
  ...pagesTools,
  ...domainTools,
  ...inboxTools,
  ...systemTools
];
var toolMap = /* @__PURE__ */ new Map();
for (const tool of allTools) {
  toolMap.set(tool.name, tool);
}
var WRITE_TOOLS = /* @__PURE__ */ new Set([
  "inventory_receive_purchase_invoice",
  "product_update_pricing",
  "inventory_add_stock",
  "invoice_create",
  "invoice_send",
  "shop_create_new_bill",
  "contact_create",
  "contact_update",
  "crm_log_activity",
  "crm_add_note",
  "crm_create_task",
  "crm_add_tag",
  "crm_create_contact_from_mail",
  "crm_propose_deal",
  "crm_update_deal_stage",
  "crm_merge_contacts",
  "crm_create_proposal_draft",
  "crm_draft_followup",
  "crm_draft_payment_chase",
  "crm_set_stages",
  "crm_create_group",
  "crm_add_to_group",
  "crm_create_template",
  "blog_post_create",
  "content_update",
  "page_create",
  "page_update",
  "page_publish",
  "component_create",
  "domain_set_agent_notes",
  "inbox_tool_set_category",
  "inbox_tool_set_state",
  "inbox_tool_add_label",
  "inbox_tool_link_entity",
  "inbox_tool_draft_reply",
  "inbox_tool_schedule_send",
  "inbox_tool_archive",
  "inbox_tool_save_attachments",
  "profile_switch"
]);
function getAllToolDefinitions() {
  return allTools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema
  }));
}
async function dispatchTool(name, args) {
  const tool = toolMap.get(name);
  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }
  const offlineTools = ["system_get_capabilities", "page_get_section_schema"];
  if (offlineTools.includes(name)) {
    return await tool.handler(args, { profileId: "system" });
  }
  if (!isDbConfigured()) {
    throw new Error(
      `Database connection not configured. To execute '${name}', please set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your .env file or environment variables.`
    );
  }
  if (WRITE_TOOLS.has(name) && isDbReadOnly()) {
    throw new Error(
      `Operation rejected: Database is connected in read-only mode (read-only token). Write tool '${name}' is disabled.`
    );
  }
  const profileId = await getActiveProfileId();
  const ctx = {
    profileId
  };
  return await tool.handler(args, ctx);
}

// src/server.ts
async function startServer() {
  const server = new Server(
    {
      name: "io.github.businesskitai/agent",
      version: "1.0.7"
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: getAllToolDefinitions()
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      const result = await dispatchTool(name, args || {});
      return {
        content: [
          {
            type: "text",
            text: typeof result === "string" ? result : JSON.stringify(result, null, 2)
          }
        ],
        isError: false
      };
    } catch (err) {
      console.error(`[MCP Error] tool '${name}' failed:`, err);
      return {
        content: [
          {
            type: "text",
            text: err?.message || String(err)
          }
        ],
        isError: true
      };
    }
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[BusinessKit MCP] Server listening on stdio transport.");
  console.error(`[BusinessKit MCP] Database connection status: ${isDbConfigured() ? "CONFIGURED" : "NOT CONFIGURED (set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env)"}`);
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("server.js") || process.argv[1]?.endsWith("server.ts")) {
  startServer().catch((err) => {
    console.error("[BusinessKit MCP] Fatal startup error:", err);
    process.exit(1);
  });
}
export {
  startServer
};
