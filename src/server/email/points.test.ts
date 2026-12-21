import { describe, expect, it } from "vitest";
import { codeEmail, pointsEmail, type PointsNotify } from "@/server/email/points";

const shop = { store_name: "Vaishnavi Store", phone_primary: "9876543210", support_email: "help@shop.in", address: "Wardha" };
const n: PointsNotify = {
  email: "ravi@example.com",
  name: "Ravi <b>Kumar</b>",
  earned: [{ points: 36, note: "Website order #1042", value_paise: 120000 }],
  balance: 380,
  card: { redeem_points: 100, redeem_paise: 2500, min_redeem: 100, value_paise: 7500, expiry_months: 12 },
  next_reward: { name: "1 kg Shakkar", points: 500, need: 120 },
  unsub_token: null,
};

describe("points emails", () => {
  it("says what was earned, the total and the next reward", () => {
    const m = pointsEmail(shop, "https://vaishnavistores.shop", n);
    expect(m.subject).toBe("🎁 You earned 36 points at Vaishnavi Store · total 380");
    expect(m.html).toContain("Website order #1042");
    expect(m.html).toContain("+36");
    expect(m.html).toContain(">380<");
    expect(m.html).toContain("<b>120 points</b> more for <b>1 kg Shakkar</b>");
    expect(m.html).toContain("https://vaishnavistores.shop/points");
  });
  it("escapes names", () => {
    expect(pointsEmail(shop, "https://x.in", n).html).toContain("Thank you, Ravi!");
    expect(pointsEmail(shop, "https://x.in", { ...n, name: "<script>" }).html).not.toContain("<script>");
  });
  it("adds the stop-offers link only for customers who said yes", () => {
    expect(pointsEmail(shop, "https://x.in", n).html).not.toContain("unsubscribe");
    expect(pointsEmail(shop, "https://x.in", { ...n, unsub_token: "abc" }).html).toContain("https://x.in/points/unsubscribe?t=abc");
  });
  it("tells how far to the first use", () => {
    expect(pointsEmail(shop, "https://x.in", { ...n, balance: 40 }).html).toContain("Collect 100 points to start using them");
  });
  it("code email shows the code and its life", () => {
    const m = codeEmail(shop, "https://x.in", "Ravi", "048213");
    expect(m.subject).toBe("048213 is your code for Vaishnavi Store reward points");
    expect(m.html).toContain("048213");
    expect(m.html).toContain("10 minutes");
  });
});
