import { describe, expect, it } from "vitest";
import { groupFrom, optionGroups, plural, suggestJoins, type JoinInput } from "@/lib/options";
import type { CardProduct } from "@/types/catalog";

const p = (id: string, name: string, price = 6000, label = "80g", cat = "chips"): JoinInput => ({
  id,
  name,
  categoryId: cat,
  image: null,
  variants: [{ id: `${id}v`, label, price }],
});

describe("suggestJoins", () => {
  it("joins flavours in the middle of the name", () => {
    const s = suggestJoins([
      p("1", "Asian 2pm Lemon Mint Stix"),
      p("2", "Asian 2pm Masala Munch Stix"),
      p("3", "Asian 2pm Hot 'n' Spicy Stix", 6000, "70g"),
      p("4", "Asian 2pm K Rings"),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0].name).toBe("Asian 2pm Stix");
    expect(s[0].option).toBe("Flavour");
    expect(s[0].rows.map((r) => r.value)).toEqual(["Lemon Mint", "Masala Munch", "Hot 'n' Spicy"]);
    expect(s[0].rows[2].variants[0].size).toBe("70g");
  });
  it("works with a one-word brand", () => {
    const s = suggestJoins([p("1", "Kurkure Masala Munch Puffs", 2000, "90g"), p("2", "Kurkure Green Chutney Puffs", 2000, "90g"), p("3", "Kurkure Chilli Chatka Puffs", 2000, "90g")]);
    expect(s).toHaveLength(1);
    expect(s[0].name).toBe("Kurkure Puffs");
    expect(s[0].rows.map((r) => r.value)).toEqual(["Masala Munch", "Green Chutney", "Chilli Chatka"]);
  });
  it("does not join two different things of one brand", () => {
    expect(suggestJoins([p("1", "Amul Taaza Toned Milk", 2700, "500ml"), p("2", "Amul Masti Spiced Buttermilk", 2700, "500ml")])).toEqual([]);
  });
  it("joins shades at the end and calls them shades", () => {
    const s = suggestJoins([
      p("1", "Lakme 9to5 Lipstick Red Rush", 49900, "3.6g", "cos"),
      p("2", "Lakme 9to5 Lipstick Pink Power", 49900, "3.6g", "cos"),
      p("3", "Lakme 9to5 Lipstick Coral Crush", 49900, "3.6g", "cos"),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0].name).toBe("Lakme 9to5 Lipstick");
    expect(s[0].option).toBe("Shade");
    expect(s[0].rows.map((r) => r.value).sort()).toEqual(["Coral Crush", "Pink Power", "Red Rush"]);
  });
  it("does not join different prices, categories or one-word differences in brand", () => {
    expect(suggestJoins([p("1", "Dr. Rashel Vitamin C Sunscreen SPF 30", 16875), p("2", "Dr. Rashel Vitamin C Sunscreen SPF 40", 28125)])).toEqual([]);
    expect(suggestJoins([p("1", "Haldiram's Aloo Bhujia Sev", 5500, "200g", "a"), p("2", "Haldiram's Moong Dal Sev", 5500, "200g", "b")])).toEqual([]);
    expect(suggestJoins([p("1", "Haldiram's Atta Bread"), p("2", "Amul Atta Bread")])).toEqual([]);
  });
  it("skips names that only differ by nothing", () => {
    expect(suggestJoins([p("1", "Simple vitamin c facial wash"), p("2", "Simple vitamin c facial wash")])).toEqual([]);
  });
});

describe("optionGroups", () => {
  const card: CardProduct = {
    id: "x",
    name: "Lay's",
    nameLocal: null,
    image: null,
    categoryId: "c",
    featured: false,
    optionName: "Flavour",
    variants: [
      { id: "a", label: "Magic Masala 52g", option: "Magic Masala", size: "52g", price: 2000, compare: null, stock: 3, image: "/a.jpg" },
      { id: "b", label: "Magic Masala 90g", option: "Magic Masala", size: "90g", price: 3000, compare: null, stock: 0 },
      { id: "c", label: "Classic 52g", option: "Classic", size: "52g", price: 2000, compare: null, stock: 0, swatch: null },
    ],
  };
  it("groups sizes under each flavour", () => {
    const g = optionGroups(card)!;
    expect(g.name).toBe("Flavour");
    expect(g.values.map((v) => [v.value, v.variants.length, v.inStock])).toEqual([
      ["Magic Masala", 2, true],
      ["Classic", 1, false],
    ]);
    expect(g.values[0].image).toBe("/a.jpg");
  });
  it("is null for plain pack sizes", () => expect(optionGroups({ ...card, optionName: null })).toBeNull());
  it("plurals", () => {
    expect(plural("Flavour", 4)).toBe("flavours");
    expect(plural("Shade", 1)).toBe("shade");
    expect(plural("Variety", 2)).toBe("varieties");
  });
});

describe("groupFrom", () => {
  it("splits names picked by hand", () => {
    const g = groupFrom([p("1", "Lay's Magic Masala"), p("2", "Lay's Classic Salted")])!;
    expect(g.name).toBe("Lay's");
    expect(g.rows.map((r) => r.value)).toEqual(["Magic Masala", "Classic Salted"]);
  });
  it("keeps the whole name when nothing is common", () => {
    const g = groupFrom([p("1", "Kurkure"), p("2", "Bingo")])!;
    expect(g.rows.map((r) => r.value)).toEqual(["Kurkure", "Bingo"]);
  });
});
