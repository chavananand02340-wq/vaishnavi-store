import type { NextConfig } from "next";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : undefined;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Type errors still fail the build; linting is not set up yet.
  eslint: { ignoreDuringBuilds: true },
  images: {
    remotePatterns: supabaseHost
      ? [{ protocol: "https", hostname: supabaseHost, pathname: "/storage/v1/object/public/**" }]
      : [],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // geolocation=(self): checkout's "Use my current location" needs it.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
          // HTTPS only, for a year (the shop is never served over plain http).
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          // No other site may frame the shop; no plugins; <base> can't be hijacked.
          // Scripts are not restricted here (Razorpay checkout loads its own).
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
          // Razorpay's payment window is a popup that must talk back to the page.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
      {
        // Photos (app/img): never allowed to run script, even an SVG. Last rule wins.
        source: "/img/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox" }],
      },
    ];
  },
};

export default nextConfig;
