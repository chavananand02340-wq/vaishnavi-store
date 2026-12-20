import { getCloudflareContext } from "@opennextjs/cloudflare";
import { publicEnv } from "@/config/env";
import { IMAGE_BUCKET } from "@/config/site";

/**
 * GET /img/<path> — product, category and banner photos through Cloudflare's edge cache.
 *
 * Photos are stored in Supabase Storage under random names that never change, so a copy
 * can be kept for a year: at Cloudflare (each city keeps its own copy) and in the
 * customer's browser. Supabase is asked only the first time a city needs a photo, which
 * keeps its free 5 GB/month download allowance for the rest of the site.
 */
export const dynamic = "force-dynamic";

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const YEAR = "public, max-age=31536000, immutable";

type EdgeCache = { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> };

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const p = path.join("/");
  if (!SAFE.test(p) || p.includes("..") || !publicEnv.supabaseUrl) return new Response("Not found", { status: 404 });

  const cache = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
  const key = new Request(new URL(req.url).origin + "/img/" + p);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }

  const upstream = await fetch(`${publicEnv.supabaseUrl}/storage/v1/object/public/${IMAGE_BUCKET}/${p.split("/").map(encodeURIComponent).join("/")}`);
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !type.startsWith("image/")) {
    // Missing photos are remembered for a short time only (it may be uploaded in a moment).
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
  }
  const res = new Response(upstream.body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": YEAR,
      "X-Content-Type-Options": "nosniff",
      // A photo can never run script on the shop's address (matters for SVG files).
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
  if (cache) {
    const copy = res.clone();
    try {
      getCloudflareContext().ctx.waitUntil(cache.put(key, copy));
    } catch {
      await cache.put(key, copy);
    }
  }
  return res;
}
