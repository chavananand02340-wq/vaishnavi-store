import type { ImportRow } from "@/lib/pos-import";

/**
 * Before a Trade Soft import: find which rows are items already on the website
 * (added there without a Trade Soft code), so the import updates them instead of
 * adding them twice. Pure (no React, no database), so it is unit-tested.
 *
 * Sure match  = same barcode, or same name words + same size (+ MRP not different).
 * Maybe match = similar name, size not different. The owner ticks these by hand.
 * Each website item and each file row is used at most once.
 */

/** A website item with no Trade Soft code yet (from pos_match_candidates). */
export type Candidate = { v: string; n: string; l: string; b: string | null; m: number | null; p: number; on: boolean };

export type MatchPair = {
  row: number; // index in the import rows
  code: string;
  name: string;
  barcode: string | null;
  mrp: number | null;
  item: Candidate;
  score: number; // 0..1
  why: "barcode" | "name";
};

export type MatchResult = {
  sure: MatchPair[];
  maybe: MatchPair[];
  /** Rows whose code is already in the system: the import updates them, no matching needed. */
  known: number;
  /** Rows without an item code: can't be linked, the import always adds them. */
  noCode: number;
  /** Rows that will be added as new items. */
  fresh: number;
};

const STOP = new Set(["the", "and", "of", "new", "pack", "pkt", "rs", "mrp", "with", "for", "free", "offer", "combo", "x"]);
const UNIT: Record<string, [string, number]> = {
  kg: ["g", 1000], kgs: ["g", 1000], kilo: ["g", 1000],
  g: ["g", 1], gm: ["g", 1], gms: ["g", 1], gr: ["g", 1], grm: ["g", 1], gram: ["g", 1], grams: ["g", 1],
  l: ["ml", 1000], lt: ["ml", 1000], ltr: ["ml", 1000], ltrs: ["ml", 1000], litre: ["ml", 1000], liter: ["ml", 1000], litres: ["ml", 1000],
  ml: ["ml", 1], mls: ["ml", 1],
  pc: ["pc", 1], pcs: ["pc", 1], piece: ["pc", 1], pieces: ["pc", 1], nos: ["pc", 1], n: ["pc", 1],
};
const SIZE_RE = /(\d+(?:\.\d+)?)\s*(kgs?|kilo|grams?|grm|gms?|gr|g|litres?|liter|ltrs?|lt|l|mls?|pcs?|pieces?|piece|nos|n)(?![a-z])/g;

export type Parsed = { words: string[]; size: string | null };

/** Name + size → lowercase words without the size, and the size in g / ml / pc ("g:1000"). */
export function parseName(text: string): Parsed {
  let s = ` ${text.toLowerCase().replace(/&/g, " and ")} `;
  let size: string | null = null;
  s = s.replace(SIZE_RE, (_all, num: string, unit: string) => {
    const u = UNIT[unit];
    const q = Math.round(parseFloat(num) * u[1] * 100) / 100;
    if (size === null && q > 0) size = `${u[0]}:${q}`;
    return " ";
  });
  const words = s
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 2 && !STOP.has(w));
  return { words: [...new Set(words)], size };
}

const near = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));

/** Dice similarity on words (a short word can match the start of a longer one: "choc" ~ "chocolate"). */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const used = new Set<number>();
  let hit = 0;
  for (const x of a) {
    const j = b.findIndex((y, k) => !used.has(k) && near(x, y));
    if (j >= 0) {
      used.add(j);
      hit += x === b[j] ? 1 : 0.8;
    }
  }
  return (2 * hit) / (a.length + b.length);
}

type Prepared = { c: Candidate; words: string[]; size: string | null };

export function matchItems(rows: ImportRow[], items: Candidate[], knownCodes: Iterable<string>): MatchResult {
  const known = new Set(knownCodes);
  const prepared: Prepared[] = items.map((c) => {
    const p = parseName(`${c.n} ${c.l}`);
    return { c, ...p };
  });
  const byWord = new Map<string, number[]>();
  const byBarcode = new Map<string, number[]>();
  prepared.forEach((p, i) => {
    for (const w of p.words) {
      const key = w.slice(0, 3);
      byWord.set(key, [...(byWord.get(key) ?? []), i]);
    }
    if (p.c.b) byBarcode.set(p.c.b, [...(byBarcode.get(p.c.b) ?? []), i]);
  });

  let knownN = 0;
  let noCode = 0;
  type Cand = { row: number; item: number; score: number; why: "barcode" | "name"; sure: boolean };
  const all: Cand[] = [];
  const seenCode = new Set<string>();

  rows.forEach((r, ri) => {
    if (!r.code) {
      noCode++;
      return;
    }
    if (known.has(r.code)) {
      knownN++;
      return;
    }
    if (seenCode.has(r.code)) return; // same code twice in the file: link the first only
    seenCode.add(r.code);

    const me = parseName(r.label ? `${r.name} ${r.label}` : r.name);
    const pool = new Set<number>();
    for (const w of me.words) for (const i of byWord.get(w.slice(0, 3)) ?? []) pool.add(i);
    const barcodeHits = new Set(r.barcode ? byBarcode.get(r.barcode) ?? [] : []);
    for (const i of barcodeHits) pool.add(i);

    const found: Cand[] = [];
    for (const i of pool) {
      const p = prepared[i];
      const sizeClash = !!me.size && !!p.size && me.size !== p.size;
      const mrpClash = r.mrp != null && p.c.m != null && r.mrp !== p.c.m;
      if (barcodeHits.has(i) && !sizeClash) {
        found.push({ row: ri, item: i, score: 1, why: "barcode", sure: true });
        continue;
      }
      if (sizeClash) continue;
      const score = similarity(me.words, p.words);
      if (score < 0.5) continue;
      const sameSize = !!me.size && me.size === p.size;
      const sure = !mrpClash && ((score >= 0.8 && sameSize) || (score === 1 && !me.size && !p.size && r.mrp != null && r.mrp === p.c.m));
      found.push({ row: ri, item: i, score: Math.round(score * 100) / 100, why: "name", sure });
    }
    // Two equally good website items for one row: the owner has to choose.
    const sures = found.filter((f) => f.sure);
    if (sures.length > 1 && sures.every((f) => f.why === "name")) {
      const best = Math.max(...sures.map((f) => f.score));
      if (sures.filter((f) => f.score >= best - 0.05).length > 1) for (const f of sures) f.sure = false;
    }
    all.push(...found);
  });

  all.sort((a, b) => Number(b.sure) - Number(a.sure) || Number(b.why === "barcode") - Number(a.why === "barcode") || b.score - a.score);
  const rowTaken = new Set<number>();
  const itemTaken = new Set<number>();
  const sure: MatchPair[] = [];
  const maybe: MatchPair[] = [];
  for (const f of all) {
    if (rowTaken.has(f.row) || itemTaken.has(f.item)) continue;
    rowTaken.add(f.row);
    itemTaken.add(f.item);
    const r = rows[f.row];
    const pair: MatchPair = { row: f.row, code: r.code!, name: r.name, barcode: r.barcode, mrp: r.mrp, item: prepared[f.item].c, score: f.score, why: f.why };
    (f.sure ? sure : maybe).push(pair);
  }
  const byName = (a: MatchPair, b: MatchPair) => a.name.localeCompare(b.name);
  sure.sort(byName);
  maybe.sort((a, b) => b.score - a.score || byName(a, b));
  const linkable = seenCode.size;
  return { sure, maybe, known: knownN, noCode, fresh: linkable - sure.length - maybe.length };
}
