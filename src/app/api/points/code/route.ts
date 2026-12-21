import { AppError } from "@/lib/errors";
import { isMobile } from "@/lib/validation";
import { originOf, readJson, route } from "@/server/http";
import { sendPointsCode } from "@/server/points";

/** POST /api/points/code { phone } → emails a 6-digit code to the email saved on that number. */
export const POST = route("points-code", async (req) => {
  const b = await readJson<{ phone: string }>(req);
  const phone = String(b.phone ?? "").replace(/\D/g, "").slice(-10);
  if (!isMobile(phone)) throw new AppError("invalid", "Enter a 10-digit mobile number.");
  return Response.json(await sendPointsCode(phone, originOf(req)));
});
