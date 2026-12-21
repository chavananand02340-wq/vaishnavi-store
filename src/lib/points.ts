/**
 * Reward points: shared types and pure rules (unit-tested). The database is the judge;
 * these only show the customer / cashier what will happen.
 */
export type Reward = { id: string; name: string; points: number; value_paise: number };

export type PointsCard = {
  points: number;
  value_paise: number;
  redeem_points: number;
  redeem_paise: number;
  min_redeem: number;
  max_bill_pct: number;
  points_per_100: number;
  expiry_months: number;
  rewards: Reward[];
};

export type PointsEntry = { at: string; kind: "earn" | "redeem" | "reverse" | "expire" | "adjust"; points: number; note: string | null };

/** Points a purchase earns (goods only, after discounts), like the database. */
export function pointsFor(paise: number, perHundred: number): number {
  if (!(paise > 0) || !(perHundred > 0)) return 0;
  return Math.floor((paise * perHundred) / 10000);
}

export type PointsOption = { key: string; label: string; points: number; value_paise: number; reward?: string; ok: boolean; why?: string };

/**
 * What the customer can choose on this cart / bill: discount steps (1×, 2×, … up to
 * the most allowed) and each reward. `ok` false explains why it can't be used.
 */
export function pointsOptions(card: PointsCard, billPaise: number): PointsOption[] {
  const cap = Math.floor((billPaise * card.max_bill_pct) / 100);
  const out: PointsOption[] = [];
  const steps = Math.floor(card.points / card.redeem_points);
  const maxSteps = Math.min(steps, Math.floor(cap / card.redeem_paise));
  const shown = new Set<number>();
  const first = Math.max(1, Math.ceil(card.min_redeem / card.redeem_points));
  for (const n of [first, first * 2, Math.floor(maxSteps / 2), maxSteps]) {
    if (n < first || n > maxSteps || shown.has(n)) continue;
    shown.add(n);
    out.push({ key: `p${n}`, label: `${n * card.redeem_points} points`, points: n * card.redeem_points, value_paise: n * card.redeem_paise, ok: true });
  }
  if (!out.length) {
    const need = first * card.redeem_points;
    out.push({
      key: "p0",
      label: `${need} points`,
      points: need,
      value_paise: first * card.redeem_paise,
      ok: false,
      why: card.points < need ? `Collect ${need - card.points} more points` : `Bill too small (points pay up to ${card.max_bill_pct}%)`,
    });
  }
  for (const r of card.rewards) {
    const ok = card.points >= r.points && r.value_paise <= cap;
    out.push({
      key: `r${r.id}`,
      label: r.name,
      points: r.points,
      value_paise: r.value_paise,
      reward: r.id,
      ok,
      why: ok ? undefined : card.points < r.points ? `${r.points - card.points} more points needed` : `Bill too small for this reward`,
    });
  }
  return out;
}

/** Next reward to aim for (the cheapest one not reached yet). */
export function nextReward(card: Pick<PointsCard, "points" | "rewards">): (Reward & { need: number }) | null {
  const r = [...card.rewards].sort((a, b) => a.points - b.points).find((x) => x.points > card.points);
  return r ? { ...r, need: r.points - card.points } : null;
}
