import { isMobile, isUuid } from "@/lib/validation";
import { originOf, readJson, route } from "@/server/http";
import { sendPointsEmail } from "@/server/points";

/**
 * POST /api/points/notify { phone } or { token } — emails points earned but not yet
 * emailed (after a counter bill, a delivered/paid order, an udhaar payment). The
 * database hands each earning out once, so calling it again sends nothing.
 */
export const POST = route("points-notify", async (req) => {
  const b = await readJson<{ phone: string; token: string }>(req);
  const phone = isMobile(String(b.phone ?? "")) ? String(b.phone) : undefined;
  const token = isUuid(b.token) ? String(b.token) : undefined;
  if (!phone && !token) return Response.json({ ok: false, reason: "bad_request" });
  return Response.json(await sendPointsEmail({ phone, token }, originOf(req)));
});
