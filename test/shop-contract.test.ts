// test/shop-contract.test.ts
// Contract test running every TypeScript shop/inventory/billing tool against the REAL
// provisioned Rust SHOP_SCHEMA + SHOP_OPS_SCHEMA SQLite DDL.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { __setDbClientForTest } from '../src/db.js';
import { dispatchTool } from '../src/tools/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function extractRustSchemaStatements(rsRelPath: string, constName: string): string[] {
  const full = path.join(repoRoot, rsRelPath);
  const src = fs.readFileSync(full, 'utf8');
  const declRe = new RegExp(`(?:pub\\s+)?const\\s+${constName}\\b`);
  const mDecl = declRe.exec(src);
  assert.ok(mDecl, `Could not find ${constName} in ${rsRelPath}`);
  const start = mDecl.index;
  const end = src.indexOf('];', start);
  const block = src.slice(start, end);

  const stmts: string[] = [];
  const tokenRe = /r#"([\s\S]*?)"#/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(block)) !== null) {
    if (m[1]) stmts.push(m[1]);
  }
  assert.ok(stmts.length > 0, `Parsed 0 statements from ${constName}`);
  return stmts;
}

test('TS shop tools contract test against real Rust SHOP_SCHEMA & SHOP_OPS_SCHEMA', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');

  const coreStmts = extractRustSchemaStatements('src-tauri/src/db/provision.rs', 'SCHEMA_SQL');
  const shopStmts = extractRustSchemaStatements('src-tauri/src/db/schema/shop.rs', 'SHOP_SCHEMA');
  const shopOpsStmts = extractRustSchemaStatements('src-tauri/src/db/schema/shop-ops.rs', 'SHOP_OPS_SCHEMA');

  for (const sql of [...coreStmts, ...shopStmts, ...shopOpsStmts]) {
    await client.execute(sql);
  }

  const profileId = 'prof_shop_ts_contract';
  await client.execute({
    sql: `INSERT INTO profiles (id, user_id, slug, title) VALUES (?, 'u_test', ?, 'Shop Test')`,
    args: [profileId, profileId],
  });
  __setDbClientForTest(client, profileId);

  try {
    // 1. inventory_receive_purchase_invoice
    const grnRes: any = await dispatchTool(
      'inventory_receive_purchase_invoice',
      {
        vendor_name: 'Sun Pharma Distributors',
        invoice_number: 'SUP-9001',
        invoice_date: '2026-12-10',
        payment_status: 'paid',
        payment_method: 'bank_transfer',
        default_markup_pct: 20,
        line_items: [
          { item: 'BETADINE OINT 20GM', sku: 'BETA20', quantity: 10, free_qty: 2, cost_price: 80, mrp: 110 },
        ],
      }
    );
    assert.equal(grnRes.success, true);
    assert.equal(grnRes.doc_number, 'GR-0001');
    assert.equal(grnRes.grand_total, 800);
    assert.equal(grnRes.amount_paid, 800);
    assert.equal(grnRes.amount_due, 0);

    const grnRows = await client.execute({
      sql: 'SELECT doc_type, doc_number, ref_number, grand_total, amount_paid, amount_due, status FROM shop_documents WHERE id = ?',
      args: [grnRes.doc_id],
    });
    assert.equal(grnRows.rows[0].doc_type, 'goods_receipt');
    assert.equal(Number(grnRows.rows[0].grand_total), 800);
    assert.equal(Number(grnRows.rows[0].amount_paid), 800);
    assert.equal(grnRows.rows[0].ref_number, 'SUP-9001');

    const grnLines = await client.execute({
      sql: 'SELECT qty, free_qty, line_total FROM shop_document_lines WHERE document_id = ?',
      args: [grnRes.doc_id],
    });
    assert.equal(Number(grnLines.rows[0].qty), 10);
    assert.equal(Number(grnLines.rows[0].free_qty), 2);
    assert.equal(Number(grnLines.rows[0].line_total), 800);

    // 2. product_update_pricing
    const priceRes: any = await dispatchTool(
      'product_update_pricing',
      { sku: 'BETA20', selling_price: 105, mrp: 115, discount_pct: 5 }
    );
    assert.equal(priceRes.success, true);
    assert.equal(priceRes.new_price, 105);

    // 3. inventory_add_stock (+5 units -> 17 total)
    const adjRes: any = await dispatchTool(
      'inventory_add_stock',
      { sku: 'BETA20', quantity_delta: 5, movement_type: 'adjustment', unit_cost: 80 }
    );
    assert.equal(adjRes.success, true);
    assert.equal(adjRes.current_stock, 17);

    // 4. inventory_get_levels
    const lvlRes: any = await dispatchTool(
      'inventory_get_levels',
      { sku: 'BETA20' }
    );
    assert.equal(lvlRes.total, 1);
    assert.equal(lvlRes.items[0].stock_on_hand, 17);

    // 5. invoice_create
    const invRes: any = await dispatchTool(
      'invoice_create',
      {
        customer_name: 'Megha Enterprises',
        due_date: '2026-12-30',
        line_items: [{ description: 'BETADINE OINT 20GM', quantity: 2, unit_price: 105 }],
      }
    );
    assert.equal(invRes.success, true);
    assert.equal(invRes.invoice_number, 'INV-0001');
    assert.equal(invRes.grand_total, 210);

    const invDocRows = await client.execute({
      sql: 'SELECT grand_total, amount_due, status FROM shop_documents WHERE id = ?',
      args: [invRes.invoice_id],
    });
    assert.equal(Number(invDocRows.rows[0].grand_total), 210);
    assert.equal(Number(invDocRows.rows[0].amount_due), 210);
    assert.equal(invDocRows.rows[0].status, 'draft');

    // 6. invoice_send
    const sendRes: any = await dispatchTool(
      'invoice_send',
      { invoice_id: invRes.invoice_id, recipient_email: 'ap@megha.example' }
    );
    assert.equal(sendRes.success, true);
    assert.equal(sendRes.status, 'sent');

    // 7. shop_create_new_bill
    const billRes: any = await dispatchTool(
      'shop_create_new_bill',
      {
        customer_name: 'Megha Enterprises',
        bill_date: '2026-12-15',
        payment_status: 'paid',
        payment_method: 'upi',
        bill_discount_amt: 10,
        line_items: [{ item: 'BETA20', qty: 4, price: 105 }],
      }
    );
    assert.equal(billRes.success, true);
    assert.equal(billRes.doc_number, 'SAL-0001');
    assert.equal(billRes.subtotal, 420);
    assert.equal(billRes.grand_total, 410);

    const billDocRows = await client.execute({
      sql: 'SELECT subtotal, discount_amt, grand_total, amount_paid, amount_due, status FROM shop_documents WHERE id = ?',
      args: [billRes.doc_id],
    });
    assert.equal(Number(billDocRows.rows[0].subtotal), 420);
    assert.equal(Number(billDocRows.rows[0].discount_amt), 10);
    assert.equal(Number(billDocRows.rows[0].grand_total), 410);
    assert.equal(Number(billDocRows.rows[0].amount_paid), 410);
    assert.equal(Number(billDocRows.rows[0].amount_due), 0);

    const lvlAfterSale: any = await dispatchTool(
      'inventory_get_levels',
      { sku: 'BETA20' }
    );
    assert.equal(lvlAfterSale.items[0].stock_on_hand, 13);
  } finally {
    __setDbClientForTest(null);
    client.close();
  }
});

test('TS shop duplicate-product guard blocks OCR near-duplicates without merging different strengths', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');

  const coreStmts = extractRustSchemaStatements('src-tauri/src/db/provision.rs', 'SCHEMA_SQL');
  const shopStmts = extractRustSchemaStatements('src-tauri/src/db/schema/shop.rs', 'SHOP_SCHEMA');
  const shopOpsStmts = extractRustSchemaStatements('src-tauri/src/db/schema/shop-ops.rs', 'SHOP_OPS_SCHEMA');

  for (const sql of [...coreStmts, ...shopStmts, ...shopOpsStmts]) {
    await client.execute(sql);
  }

  const profileId = 'prof_shop_ts_dup';
  await client.execute({
    sql: `INSERT INTO profiles (id, user_id, slug, title) VALUES (?, 'u_test', ?, 'Dup Test')`,
    args: [profileId, profileId],
  });
  await client.execute({
    sql: `INSERT INTO shop_items (id, profile_id, name, sku, slug, price, cost_price, is_active, archived)
          VALUES
            ('it_dd25', ?, 'D.D 25MG VIAL', 'DD25SKU001', 'dd-25mg-vial', 252.66, 198.34, 1, 0),
            ('it_dd50', ?, 'D.D 50MG VIAL', 'DD50SKU001', 'dd-50mg-vial', 508.13, 449.59, 1, 0),
            ('it_arch', ?, 'D.D 25MG VIAL OLD', 'DD25ARCH', 'dd-25mg-vial-old', 100, 80, 0, 1)`,
    args: [profileId, profileId, profileId],
  });

  __setDbClientForTest(client, profileId);

  try {
    // 1. Normalized/loose match ("D.D. 25 mg VIAL 1X1ML" & "D.D 50MG VIAL (ignore read notes)") reuses active items
    const r1: any = await dispatchTool('inventory_receive_purchase_invoice', {
      vendor_name: 'Med Supply Co',
      invoice_number: 'INV-101',
      line_items: [
        { item: 'D.D. 25 mg VIAL 1X1ML', quantity: 5, cost_price: 200 },
        { item: 'D.D 50MG VIAL (ignore read notes)', quantity: 2, cost_price: 450 },
      ],
    });
    assert.equal(r1.success, true);
    assert.equal(r1.items[0].sku, 'DD25SKU001');
    assert.equal(r1.items[1].sku, 'DD50SKU001');

    // 2. OCR near-match ("I.D. 25MG VIAL 1X1ML") must trigger NEEDS_PRODUCT_CONFIRMATION and NOT suggest 50mg
    await assert.rejects(
      () =>
        dispatchTool('inventory_receive_purchase_invoice', {
          vendor_name: 'Med Supply Co',
          invoice_number: 'INV-102',
          line_items: [{ item: 'I.D. 25MG VIAL 1X1ML', quantity: 4, cost_price: 205 }],
        }),
      (err: Error) => {
        assert.ok(err.message.startsWith('NEEDS_PRODUCT_CONFIRMATION:'), `got: ${err.message}`);
        assert.ok(err.message.includes('DD25SKU001'));
        assert.ok(!err.message.includes('DD50SKU001'), '25mg must never suggest 50mg candidate');
        return true;
      }
    );

    const cntAfterReject = await client.execute({
      sql: 'SELECT COUNT(*) as cnt FROM shop_items WHERE profile_id = ?',
      args: [profileId],
    });
    assert.equal(Number(cntAfterReject.rows[0].cnt), 3);

    // 3. Multi-word inventory_get_levels excludes archived items
    const levels: any = await dispatchTool('inventory_get_levels', { sku: '25MG VIAL' });
    assert.equal(levels.total, 1);
    assert.equal(levels.items[0].sku, 'DD25SKU001');

    // 4. Learned vendor alias links future OCR label automatically
    await client.execute({
      sql: `INSERT INTO shop_vendors (id, profile_id, name, is_active) VALUES ('vend_alias', ?, 'Med Supply Co', 1)
            ON CONFLICT(id) DO NOTHING`,
      args: [profileId],
    });
    const vendRows = await client.execute({
      sql: `SELECT id FROM shop_vendors WHERE profile_id = ? AND name = 'Med Supply Co' LIMIT 1`,
      args: [profileId],
    });
    const vid = String(vendRows.rows[0].id);
    await client.execute({
      sql: `INSERT INTO shop_vendor_items (id, profile_id, vendor_id, item_id, vendor_sku, purchase_price, is_preferred)
            VALUES ('vi_test1', ?, ?, 'it_dd25', 'I.D. 25MG VIAL 1X1ML', 205, 0)
            ON CONFLICT(vendor_id, item_id) DO UPDATE SET vendor_sku = excluded.vendor_sku`,
      args: [profileId, vid],
    });

    const rAlias: any = await dispatchTool('inventory_receive_purchase_invoice', {
      vendor_name: 'Med Supply Co',
      invoice_number: 'INV-103',
      line_items: [{ item: 'I.D. 25MG VIAL 1X1ML', quantity: 3, cost_price: 205 }],
    });
    assert.equal(rAlias.success, true);
    assert.equal(rAlias.items[0].sku, 'DD25SKU001');

    // 5. Sale bill close match also triggers NEEDS_PRODUCT_CONFIRMATION unless confirm_create_new is true
    await assert.rejects(
      () =>
        dispatchTool('shop_create_new_bill', {
          line_items: [{ item: 'I.D 25MG VIAL', qty: 1, price: 255 }],
        }),
      (err: Error) => {
        assert.ok(err.message.startsWith('NEEDS_PRODUCT_CONFIRMATION:'), `got: ${err.message}`);
        assert.ok(err.message.includes('DD25SKU001'));
        return true;
      }
    );

    // 6. confirm_create_new creates clean sanitized product
    const rConfirm: any = await dispatchTool('inventory_receive_purchase_invoice', {
      vendor_name: 'Med Supply Co',
      invoice_number: 'INV-104',
      confirm_create_new: true,
      line_items: [{ item: 'IDD 75MG VIAL (ignore read notes)', quantity: 2, cost_price: 300 }],
    });
    assert.equal(rConfirm.success, true);
    assert.equal(rConfirm.items[0].name, 'IDD 75MG VIAL');
  } finally {
    __setDbClientForTest(null);
    client.close();
  }
});
