import { afterEach, describe, expect, it, vi } from "vitest";

const db = { pin: null as null | { area_name: string | null; city: string | null; state: string | null }, shop: { city: "Wardha", state: "Maharashtra" } };
vi.mock("@/server/db", () => ({
  anonDb: () => ({
    from: (table: string) => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: table === "store_settings" ? db.shop : db.pin, error: null }) };
      return q;
    },
  }),
}));

import { lookupPincode } from "@/server/pincode";

const indiaPostOk = [{ Status: "Success", PostOffice: [{ Name: "Wardha H.O", District: "Wardha", State: "Maharashtra" }, { Name: "Ramnagar", District: "Wardha", State: "Maharashtra" }] }];

afterEach(() => vi.unstubAllGlobals());

describe("lookupPincode", () => {
  it("uses India Post when it works", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(indiaPostOk))));
    expect(await lookupPincode("442001")).toEqual({ city: "Wardha", state: "Maharashtra", areas: ["Wardha H.O", "Ramnagar"], source: "india_post" });
  });

  it("tries India Post twice before giving up on it", async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(new Response(JSON.stringify(indiaPostOk)));
    vi.stubGlobal("fetch", f);
    expect((await lookupPincode("442001"))?.source).toBe("india_post");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("India Post down: answers from the shop's delivery PIN list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>502</html>", { status: 502 })));
    db.pin = { area_name: "Sawangi (Meghe)", city: null, state: null };
    expect(await lookupPincode("442001")).toEqual({ city: "Wardha", state: "Maharashtra", areas: ["Sawangi (Meghe)"], source: "shop" });
  });

  it("India Post down and the PIN isn't one the shop delivers to: still an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    db.pin = null;
    await expect(lookupPincode("110001")).rejects.toMatchObject({ code: "upstream" });
  });

  it("unknown PIN from India Post stays unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ Status: "Error", PostOffice: null }]))));
    expect(await lookupPincode("999999")).toBeNull();
  });
});
