# Security and caching (December 2026 review)

## What was checked
- **Database** (fresh install of parts 1–37, `supabase/tests/security_test.sql`, 29 checks): every public table has Row Level Security; the public role has no write rights, no TRUNCATE; the private schema (secrets, helpers) is closed; every SECURITY DEFINER function has a fixed `search_path`; the 14 functions the public can call are the checkout/order ones, and the payment/email ones need the server secret.
- **Live site** (`tools/smoke.mjs`, runs after every deploy and daily): HTTPS + HSTS, CSP, frame/nosniff/referrer headers, owner-only APIs refuse strangers, Razorpay webhook/verify refuse fake signatures, strangers can't read orders/bills/udhaar/purchases or the purchase price, can't run any `pos_*` function, can't change prices/settings/coupons, no secret key in browser code, `/img` serves photos with a year's cache and refuses odd paths.
- **Dependencies**: `npm audit` 0 vulnerabilities (postcss and terser pinned through `overrides`, vitest 5).
- **Secrets in git history**: none found (only `.env.example`).

## Fixed in this review
1. Purchase price (shop's cost) was readable by anyone through the public API → column-level grants (part 37). The owner sees cost only through owner-only reports.
2. Public role had table write rights (blocked by RLS, now removed) and everyone had TRUNCATE (ignores RLS) → removed (part 37), also for future tables.
3. Added HSTS, CSP (`frame-ancestors 'none'; object-src 'none'; base-uri 'self'`), COOP; photos get a sandbox CSP so an SVG can never run script.
4. API bodies over 32 KB are refused before parsing.

If part 15 is ever run again, run part 37 after it (15 re-grants full column access).

## Caching (free plan limits)
- **Pages**: kept 7 days in Workers KV, with a per-city copy in front (regional cache, Cache API) so most views don't read KV. KV allows 1,000 saves a day on the free plan; with 700+ product pages, a 6-hour refresh plus crawlers used that up (deploys then failed with "free usage limit"). Stock and price on cards load live, so long-kept pages stay correct. Owner changes (products, settings, import, new item, clean-up, auto put-away) refresh at once.
- **Stock and price** on cards and the product page come live from the database in the browser (`hooks/useLiveCard`, one request per page), so a kept page never shows wrong stock.
- **Photos**: `/img/<path>` keeps each photo for a year in Cloudflare's edge cache and the browser; Supabase's free 5 GB/month download allowance is used only the first time a city needs a photo. Set `NEXT_PUBLIC_IMAGE_PROXY=0` to go back to direct Supabase links.
- **Load spreading**: Cloudflare Workers already run in every Cloudflare city (no single server); a paid load balancer adds nothing with one database.
