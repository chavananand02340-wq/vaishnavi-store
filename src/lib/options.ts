/**
 * Flavours, shades and sizes inside one product (part 41). Pure helpers, unit-tested.
 *
 *  • optionGroups(): the two rows on the product page (Flavour → Size).
 *  • suggestJoins(): spots separate products that are really one, by their names
 *    ("Asian 2pm Lemon Mint Stix", "Asian 2pm Masala Munch Stix" → "Asian 2pm Stix").
 */
import type { CardProduct, CardVariant } from "@/types/catalog";

export type OptionValue = { value: string; swatch: string | null; image: string | null; variants: CardVariant[]; inStock: boolean };
export type OptionGroups = { name: string; values: OptionValue[] };

export const sizeOf = (v: CardVariant) => v.size || v.label;

/** First row of choices, or null when the product only has pack sizes. */
export function optionGroups(p: CardProduct): OptionGroups | null {
  if (!p.optionName || !p.variants.some((v) => v.option)) return null;
  const map = new Map<string, OptionValue>();
  for (const v of p.variants) {
    const key = v.option || "Other";
    let g = map.get(key);
    if (!g) map.set(key, (g = { value: key, swatch: null, image: null, variants: [], inStock: false }));
    g.variants.push(v);
    g.swatch ??= v.swatch ?? null;
    g.image ??= v.image ?? null;
    if (v.stock > 0) g.inStock = true;
  }
  return { name: p.optionName, values: [...map.values()] };
}

/** How many flavours/shades a card should mention ("4 flavours"), 0 if none. */
export function optionCount(p: CardProduct): number {
  return optionGroups(p)?.values.length ?? 0;
}

export function plural(name: string, n: number): string {
  const w = name.toLowerCase();
  if (n === 1) return w;
  if (w.endsWith("s")) return w;
  if (w.endsWith("y")) return `${w.slice(0, -1)}ies`;
  return `${w}s`;
}

// ---------- Join suggestions ----------

export type JoinInput = { id: string; name: string; categoryId: string; image: string | null; variants: { id: string; label: string; price: number }[] };
export type JoinRow = { productId: string; name: string; image: string | null; value: string; variants: { id: string; size: string; price: number }[] };
export type JoinSuggestion = { key: string; name: string; option: string; rows: JoinRow[] };

const SHADE_WORDS = /\b(shade|lipstick|lip|kajal|foundation|concealer|nail|polish|eyeliner|compact|primer|blush|hair colou?r|mehendi|sindoor|bindi|cream|serum)\b/i;
const word = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

function commonPrefix(lists: string[][]): number {
  let n = 0;
  while (lists.every((l) => n < l.length && word(l[n]) === word(lists[0][n]))) n++;
  return n;
}
function commonSuffix(lists: string[][], skip: number): number {
  let n = 0;
  while (lists.every((l) => l.length - n - 1 >= skip && word(l[l.length - n - 1]) === word(lists[0][lists[0].length - n - 1]))) n++;
  return n;
}

/**
 * Groups of separate products that look like one product in several flavours/shades.
 * Same category, same start of the name (brand + kind), same price; the differing middle
 * or end becomes the flavour / shade. The owner checks every group before joining.
 */
export function suggestJoins(products: JoinInput[], max = 60): JoinSuggestion[] {
  const single = products.filter((p) => p.variants.length >= 1 && p.variants.length <= 3 && words(p.name).length >= 3);
  const buckets = new Map<string, JoinInput[]>();
  const add = (k: string, p: JoinInput) => {
    const list = buckets.get(k) ?? [];
    list.push(p);
    buckets.set(k, list);
  };
  for (const p of single) {
    const w = words(p.name).map(word);
    const price = Math.min(...p.variants.map((v) => v.price));
    // Flavour in the middle: "Asian 2pm <Lemon Mint> Stix", "Kurkure <Masala Munch> Puffs"
    add(`m|${p.categoryId}|${w[0]}|${w[w.length - 1]}|${price}`, p);
    // Shade / flavour at the end: "Lakme 9to5 Lipstick <Red Rush>"
    if (w.length >= 4) add(`e|${p.categoryId}|${w[0]} ${w[1]} ${w[2]}|${price}`, p);
  }

  const used = new Set<string>();
  const out: JoinSuggestion[] = [];
  // Bigger groups first; each product in one suggestion only.
  for (const [key, list] of [...buckets.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const free = list.filter((p) => !used.has(p.id));
    if (free.length < 2) continue;
    const names = free.map((p) => words(p.name));
    const pre = commonPrefix(names);
    if (pre < 1) continue;
    const suf = commonSuffix(names, pre);
    // Brand + kind in common (at least two words in all), else it's just the same brand.
    if (pre + suf < 2) continue;
    const rows = free
      .map((p, i) => ({
        productId: p.id,
        name: p.name,
        image: p.image,
        value: names[i].slice(pre, names[i].length - suf).join(" "),
        variants: p.variants.map((v) => ({ id: v.id, size: v.label, price: v.price })),
      }))
      .filter((r) => r.value.length > 0);
    // Two products with the same flavour name are not options of each other.
    const values = new Set(rows.map((r) => r.value.toLowerCase()));
    if (rows.length < 2 || values.size !== rows.length) continue;
    rows.forEach((r) => used.add(r.productId));
    const first = names[0];
    const name = [...first.slice(0, pre), ...first.slice(first.length - suf)].join(" ");
    out.push({ key, name, option: SHADE_WORDS.test(free.map((p) => p.name).join(" ")) ? "Shade" : "Flavour", rows });
    if (out.length >= max) break;
  }
  return out;
}

/** A join group from products the owner picked by hand (same splitting as the suggestions). */
export function groupFrom(products: JoinInput[]): JoinSuggestion | null {
  if (products.length < 2) return null;
  const names = products.map((p) => words(p.name));
  const pre = commonPrefix(names);
  const suf = commonSuffix(names, pre);
  const rows = products.map((p, i) => ({
    productId: p.id,
    name: p.name,
    image: p.image,
    value: names[i].slice(pre, names[i].length - suf).join(" ") || p.name,
    variants: p.variants.map((v) => ({ id: v.id, size: v.label, price: v.price })),
  }));
  const first = names[0];
  const name = [...first.slice(0, pre), ...first.slice(first.length - suf)].join(" ") || products[0].name;
  return { key: `manual|${products.map((p) => p.id).join(",")}`, name, option: SHADE_WORDS.test(products.map((p) => p.name).join(" ")) ? "Shade" : "Flavour", rows };
}
