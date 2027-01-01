// src/tools/shop-match.ts
// Catalog matching, normalization, strength/dosage guards, and vendor alias helpers
// (Mirrors src-tauri/src/commands/agents/tools/helpers.rs)

import { execute, generateId, query } from '../db.js';

export interface CatalogItemRecord {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  price: number;
  cost_price: number;
  default_mrp: number;
}

export interface MatchedItem {
  id: string;
  name: string;
  sku: string;
  price: number;
  costPrice: number;
  mrp: number;
}

export interface CandidateMatch {
  id: string;
  name: string;
  sku: string;
  price: number;
  score: number;
}

export type ItemMatchOutcome =
  | { kind: 'exact'; item: MatchedItem }
  | { kind: 'ambiguous'; candidates: CandidateMatch[] }
  | { kind: 'not_found' };

const STRENGTH_UNITS = new Set(['mg', 'mcg', 'gm', 'g', 'ml', 'l', 'iu', 'kg', 'pct']);

/**
 * Strips parenthetical filler instructions like "(ignore read notes)" before storing or matching.
 */
export function sanitizeCatalogItemName(raw: string): string {
  const input = String(raw || '').trim();
  if (!input) return '';
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (input[i] === '(') {
      const closeIdx = input.indexOf(')', i + 1);
      if (closeIdx !== -1) {
        const inner = input.slice(i + 1, closeIdx).toLowerCase();
        if (inner.includes('ignore') || inner.includes('read note') || inner.includes('note')) {
          i = closeIdx + 1;
          continue;
        }
      }
    }
    out += input[i];
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function stripAllParens(raw: string): string {
  let out = '';
  let depth = 0;
  for (const ch of raw) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  return out;
}

function isPackDimensionToken(tok: string): boolean {
  // e.g. "1x1ml", "10x10", "1x10", "10s", "15s"
  if (tok.includes('x')) {
    const parts = tok.split('x');
    if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+/.test(parts[1])) {
      return true;
    }
  }
  if (/^\d+s$/.test(tok)) {
    return true;
  }
  return false;
}

/**
 * Normalizes a catalog item name for deterministic matching (punctuation, spacing, number+unit glue).
 */
export function normalizeItemName(raw: string): string {
  const cleaned = sanitizeCatalogItemName(raw).toLowerCase();
  const spaced = cleaned
    .replace(/[.']/g, '') // collapse abbreviations: "D.D." -> "dd", "I.D." -> "id"
    .replace(/[^a-z0-9\s]/g, ' ');

  const rawTokens = spaced.split(/\s+/).filter(Boolean);
  const merged: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (/^\d+$/.test(tok) && i + 1 < rawTokens.length && STRENGTH_UNITS.has(rawTokens[i + 1])) {
      merged.push(`${tok}${rawTokens[i + 1]}`);
      i += 1;
      continue;
    }
    merged.push(tok);
  }
  return merged.join(' ');
}

/**
 * Looser canonical key stripping parenthetical notes and pack dimensions (`1x1ml`, `10x10`, `15s`).
 */
export function looseItemKey(raw: string): string {
  const noParens = stripAllParens(raw);
  const norm = normalizeItemName(noParens);
  return norm
    .split(/\s+/)
    .filter((tok) => tok && !isPackDimensionToken(tok))
    .join(' ');
}

function extractStrengthNumbers(norm: string): string[] {
  const nums: string[] = [];
  for (const tok of norm.split(/\s+/)) {
    if (!tok || isPackDimensionToken(tok)) continue;
    const m = tok.match(/^(\d+)([a-z]*)$/);
    if (!m) continue;
    const rest = m[2];
    if (!rest || STRENGTH_UNITS.has(rest)) {
      const trimmed = m[1].replace(/^0+/, '') || '0';
      nums.push(trimmed);
    }
  }
  return Array.from(new Set(nums)).sort();
}

function canonicalDosageForm(norm: string): string | null {
  for (const tok of norm.split(/\s+/)) {
    if (tok === 'tab' || tok === 'tabs' || tok === 'tablet' || tok === 'tablets') return 'tab';
    if (tok === 'cap' || tok === 'caps' || tok === 'capsule' || tok === 'capsules') return 'cap';
    if (
      tok === 'amp' ||
      tok === 'amps' ||
      tok === 'ampoule' ||
      tok === 'vial' ||
      tok === 'vials' ||
      tok === 'inj' ||
      tok === 'injection'
    ) {
      return 'inj';
    }
    if (tok === 'syr' || tok === 'syrup' || tok === 'susp' || tok === 'suspension' || tok === 'drop' || tok === 'drops') {
      return 'liq';
    }
    if (tok === 'oint' || tok === 'ointment' || tok === 'cream' || tok === 'gel') return 'topical';
  }
  return null;
}

function diceBigramSimilarity(a: string, b: string): number {
  const aClean = a.replace(/\s+/g, '');
  const bClean = b.replace(/\s+/g, '');
  if (!aClean || !bClean) return 0;
  if (aClean === bClean) return 1;
  if (aClean.length < 2 || bClean.length < 2) return 0;

  const aBigrams: string[] = [];
  for (let i = 0; i < aClean.length - 1; i += 1) aBigrams.push(aClean.slice(i, i + 2));

  const bBigrams: string[] = [];
  for (let i = 0; i < bClean.length - 1; i += 1) bBigrams.push(bClean.slice(i, i + 2));

  const total = aBigrams.length + bBigrams.length;
  let matches = 0;
  for (const pair of aBigrams) {
    const idx = bBigrams.indexOf(pair);
    if (idx !== -1) {
      matches += 1;
      bBigrams.splice(idx, 1);
    }
  }
  return (2 * matches) / total;
}

export function scoreItemPair(
  queryLoose: string,
  candLoose: string
): { score: number; superset: boolean } | null {
  if (!queryLoose || !candLoose) return null;

  // Strength guard: never match or propose 25mg vs 50mg / 100mg
  const qNums = extractStrengthNumbers(queryLoose);
  const cNums = extractStrengthNumbers(candLoose);
  if (qNums.length > 0 && cNums.length > 0) {
    if (qNums.length !== cNums.length || qNums.some((v, idx) => v !== cNums[idx])) {
      return null;
    }
  }

  // Form guard: never match Tab vs Amp/Vial/Ointment
  const qForm = canonicalDosageForm(queryLoose);
  const cForm = canonicalDosageForm(candLoose);
  if (qForm && cForm && qForm !== cForm) {
    return null;
  }

  const qTokens = queryLoose.split(/\s+/).filter(Boolean);
  const cTokens = candLoose.split(/\s+/).filter(Boolean);
  if (qTokens.length === 0 || cTokens.length === 0) return null;

  const cSet = new Set(cTokens);
  const common = qTokens.filter((t) => cSet.has(t)).length;
  const union = new Set([...qTokens, ...cTokens]).size;
  const jaccard = union > 0 ? common / union : 0;
  const allQInC = qTokens.every((t) => cSet.has(t));
  const dice = diceBigramSimilarity(queryLoose, candLoose);

  const superset = allQInC && qTokens.length >= 2;
  const score = superset ? Math.max(0.8 + 0.2 * jaccard, dice) : Math.max(dice, jaccard * 0.95);

  return score >= 0.55 ? { score, superset } : null;
}

function toMatchedItem(row: CatalogItemRecord): MatchedItem {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    price: Number(row.price || 0),
    costPrice: Number(row.cost_price || 0),
    mrp: Number(row.default_mrp || 0),
  };
}

/**
 * Resolves an item from active `shop_items`, `shop_vendor_items`, or `shop_item_variants`:
 * - Exact for SKU / ID / barcode / learned vendor alias / exact normalized or loose match
 * - Ambiguous with top active candidates when a fuzzy/close strength-safe match exists
 * - NotFound when no close active item exists
 */
export async function matchCatalogItem(opts: {
  profileId: string;
  queryRef: string;
  explicitSku?: string;
  barcode?: string;
  vendorId?: string;
  allowSingleTokenSuperset?: boolean;
}): Promise<ItemMatchOutcome> {
  const qTrim = String(opts.queryRef || '').trim();
  if (!qTrim) {
    throw new Error('Item identifier cannot be empty');
  }

  const rows = await query<CatalogItemRecord>(
    `SELECT id, name, COALESCE(sku, '') as sku, COALESCE(barcode, '') as barcode,
            COALESCE(price, 0) as price, COALESCE(cost_price, 0) as cost_price,
            COALESCE(default_mrp, 0) as default_mrp
     FROM shop_items
     WHERE profile_id = ? AND COALESCE(archived, 0) = 0`,
    [opts.profileId]
  );

  const catalog = rows.map((row) => ({
    row,
    norm: normalizeItemName(row.name),
    loose: looseItemKey(row.name),
  }));

  const explicitSkuClean = opts.explicitSku?.trim() || '';
  const barcodeClean = opts.barcode?.trim() || '';
  const qLower = qTrim.toLowerCase();

  // 1. Exact SKU (explicitSku or queryRef)
  if (explicitSkuClean) {
    const skuLower = explicitSkuClean.toLowerCase();
    const hit = catalog.find((c) => c.row.sku && c.row.sku.toLowerCase() === skuLower);
    if (hit) return { kind: 'exact', item: toMatchedItem(hit.row) };
  }
  {
    const hit = catalog.find((c) => c.row.sku && c.row.sku.toLowerCase() === qLower);
    if (hit) return { kind: 'exact', item: toMatchedItem(hit.row) };
  }

  // 2. Exact ID or Barcode
  for (const c of catalog) {
    if (c.row.id === qTrim) {
      return { kind: 'exact', item: toMatchedItem(c.row) };
    }
    if (c.row.barcode && (c.row.barcode === qTrim || (barcodeClean && c.row.barcode === barcodeClean))) {
      return { kind: 'exact', item: toMatchedItem(c.row) };
    }
  }

  // 3. Learned Vendor Alias (`shop_vendor_items.vendor_sku`)
  if (opts.vendorId && opts.vendorId.trim()) {
    try {
      const aliasRows = await query<{ item_id: string }>(
        `SELECT vi.item_id
         FROM shop_vendor_items vi
         JOIN shop_items i ON i.id = vi.item_id AND i.profile_id = vi.profile_id
         WHERE vi.profile_id = ? AND vi.vendor_id = ?
           AND COALESCE(i.archived, 0) = 0
           AND LOWER(TRIM(COALESCE(vi.vendor_sku, ''))) = LOWER(?)
         LIMIT 1`,
        [opts.profileId, opts.vendorId.trim(), qTrim]
      );
      if (aliasRows.length > 0) {
        const hit = catalog.find((c) => c.row.id === aliasRows[0].item_id);
        if (hit) return { kind: 'exact', item: toMatchedItem(hit.row) };
      }
    } catch {
      // Non-fatal if vendor_items lookup fails
    }
  }

  const qNorm = normalizeItemName(qTrim);
  const qLoose = looseItemKey(qTrim);

  // 4. Exact normalized name
  if (qNorm) {
    const normHits = catalog.filter((c) => c.norm === qNorm);
    if (normHits.length === 1) {
      return { kind: 'exact', item: toMatchedItem(normHits[0].row) };
    }
  }

  // 5. Exact loose key (punctuation, parenthetical notes, pack suffixes normalized)
  if (qLoose) {
    const looseHits = catalog.filter((c) => c.loose === qLoose);
    if (looseHits.length === 1) {
      return { kind: 'exact', item: toMatchedItem(looseHits[0].row) };
    }
    if (looseHits.length > 1) {
      return {
        kind: 'ambiguous',
        candidates: looseHits.slice(0, 3).map((c) => ({
          id: c.row.id,
          name: c.row.name,
          sku: c.row.sku,
          price: Number(c.row.price || 0),
          score: 1.0,
        })),
      };
    }
  }

  // 6. Active Variants by SKU / normalized name
  try {
    const varRows = await query<{
      item_id: string;
      item_name: string;
      sku: string;
      price: number;
      cost_price: number;
      mrp: number;
      v_name: string;
    }>(
      `SELECT v.item_id, i.name as item_name, COALESCE(v.sku, i.sku, '') as sku,
              COALESCE(v.price, i.price, 0) as price,
              COALESCE(v.cost_price, i.cost_price, 0) as cost_price,
              COALESCE(i.default_mrp, 0) as mrp,
              COALESCE(v.name, '') as v_name
       FROM shop_item_variants v
       JOIN shop_items i ON v.item_id = i.id
       WHERE i.profile_id = ? AND COALESCE(i.archived, 0) = 0`,
      [opts.profileId]
    );
    for (const v of varRows) {
      if ((v.sku && v.sku.toLowerCase() === qLower) || (qNorm && normalizeItemName(v.v_name) === qNorm)) {
        return {
          kind: 'exact',
          item: {
            id: v.item_id,
            name: v.item_name,
            sku: v.sku,
            price: Number(v.price || 0),
            costPrice: Number(v.cost_price || 0),
            mrp: Number(v.mrp || 0),
          },
        };
      }
    }
  } catch {
    // Non-fatal if variants table unavailable
  }

  // 7. Fuzzy / strength-safe candidate detection across active catalog items
  const scored: Array<{ candidate: CandidateMatch; superset: boolean }> = [];
  for (const c of catalog) {
    const pair = scoreItemPair(qLoose, c.loose);
    if (pair) {
      scored.push({
        candidate: {
          id: c.row.id,
          name: c.row.name,
          sku: c.row.sku,
          price: Number(c.row.price || 0),
          score: pair.score,
        },
        superset: pair.superset,
      });
    }
  }
  scored.sort((a, b) => b.candidate.score - a.candidate.score);

  if (opts.allowSingleTokenSuperset && scored.length === 1 && scored[0].superset) {
    const matched = catalog.find((c) => c.row.id === scored[0].candidate.id);
    if (matched) return { kind: 'exact', item: toMatchedItem(matched.row) };
  }

  if (scored.length > 0) {
    return {
      kind: 'ambiguous',
      candidates: scored.slice(0, 3).map((s) => s.candidate),
    };
  }

  return { kind: 'not_found' };
}

/**
 * Persists a vendor bill label (`vendor_sku`) -> `shop_items.id` mapping in `shop_vendor_items`
 * so future invoices from that vendor auto-resolve to the same canonical item.
 */
export async function recordVendorItemAlias(opts: {
  profileId: string;
  vendorId: string;
  itemId: string;
  vendorLabel: string;
  purchasePrice: number;
}): Promise<void> {
  const cleanLabel = opts.vendorLabel.trim();
  if (!cleanLabel || !opts.vendorId || !opts.itemId) return;
  try {
    const viId = generateId('vi');
    await execute(
      `INSERT INTO shop_vendor_items (id, profile_id, vendor_id, item_id, vendor_sku, purchase_price, is_preferred)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(vendor_id, item_id) DO UPDATE SET
         vendor_sku = CASE WHEN COALESCE(shop_vendor_items.vendor_sku, '') = '' THEN excluded.vendor_sku ELSE shop_vendor_items.vendor_sku END,
         purchase_price = CASE WHEN excluded.purchase_price > 0 THEN excluded.purchase_price ELSE shop_vendor_items.purchase_price END`,
      [viId, opts.profileId, opts.vendorId, opts.itemId, cleanLabel, opts.purchasePrice]
    );
  } catch {
    // Best-effort alias persistence
  }
}

export function formatCandidateSummary(
  candidates: CandidateMatch[],
  priceLabel = 'price'
): string {
  return candidates
    .map((c) => `'${c.name}' (SKU: ${c.sku || 'N/A'}, ${priceLabel}: ₹${c.price.toFixed(2)})`)
    .join(', ');
}
