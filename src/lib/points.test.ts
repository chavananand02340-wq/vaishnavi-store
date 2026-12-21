import { describe, expect, it } from "vitest";
import { nextReward, pointsFor, pointsOptions, type PointsCard } from "@/lib/points";

const card = (x: Partial<PointsCard> = {}): PointsCard => ({
  points: 380, value_paise: 7500, redeem_points: 100, redeem_paise: 2500, min_redeem: 100, max_bill_pct: 20, points_per_100: 3, expiry_months: 12,
  rewards: [{ id: "r1", name: "1 kg Shakkar", points: 500, value_paise: 5500 }],
  ...x,
});

describe("pointsFor", () => {
  it("is 3 points per ₹100, rounded down", () => {
    expect(pointsFor(100000, 3)).toBe(30);
    expect(pointsFor(9999, 3)).toBe(2);
    expect(pointsFor(5000, 3)).toBe(1);
    expect(pointsFor(3300, 3)).toBe(0);
  });
  it("never goes negative", () => {
    expect(pointsFor(-500, 3)).toBe(0);
    expect(pointsFor(100000, 0)).toBe(0);
  });
});

describe("pointsOptions", () => {
  it("offers whole steps up to 20% of the bill", () => {
    const o = pointsOptions(card(), 100000); // ₹1000 bill → up to ₹200 → 8 steps, but only 3 steps of points
    expect(o.filter((x) => x.ok && !x.reward).map((x) => x.points)).toEqual([100, 200, 300]);
  });
  it("caps by the bill", () => {
    const o = pointsOptions(card(), 30000); // ₹300 → ₹60 → 2 steps
    expect(o.filter((x) => x.ok && !x.reward).map((x) => x.value_paise)).toEqual([2500, 5000]);
  });
  it("explains when nothing can be used", () => {
    expect(pointsOptions(card({ points: 40 }), 100000)[0]).toMatchObject({ ok: false, why: "Collect 60 more points" });
    expect(pointsOptions(card(), 5000)[0]).toMatchObject({ ok: false, why: "Bill too small (points pay up to 20%)" });
  });
  it("lists rewards with what is missing", () => {
    expect(pointsOptions(card(), 100000).find((x) => x.reward)).toMatchObject({ ok: false, why: "120 more points needed" });
    expect(pointsOptions(card({ points: 600 }), 100000).find((x) => x.reward)).toMatchObject({ ok: true });
  });
});

describe("nextReward", () => {
  it("is the cheapest one not reached", () => {
    expect(nextReward(card())).toMatchObject({ name: "1 kg Shakkar", need: 120 });
    expect(nextReward(card({ points: 900 }))).toBeNull();
  });
});
