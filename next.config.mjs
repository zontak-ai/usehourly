import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

import { securityHeaders } from "./src/lib/security-policy.mjs";

/** Where usehourly.app/nightshift sends people (the Claude Night Shift board). */
export const NIGHT_SHIFT_URL = "https://claude.ai/artifact/W2bbs2n4KaQDUtxo831tV7";

// Expose Cloudflare bindings (D1) to `next dev`, and to `next start` when the browser tests serve a built copy
// (E2E_SERVE=1; never set while building, where every page-data worker would boot its own local database).
if (process.env.NODE_ENV === "development" || process.env.E2E_SERVE === "1") {
  // Browser tests give their copy of the app its own database folder (E2E_PERSIST), so it never shares files with the
  // normal dev server: two servers on the same local D1 files corrupt each other ("Failed to get session commit token").
  await initOpenNextCloudflareForDev(
    process.env.E2E_PERSIST ? { persist: { path: `${process.env.E2E_PERSIST}/v3` } } : undefined,
  );
}

// The Content-Security-Policy is built per request (a fresh nonce for scripts) in src/proxy.ts; see src/lib/security-policy.mjs.
// The static landing page `/` gets its policy and these headers from `_headers` (scripts/landing-static.mjs).

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Browser tests build into their own folder so they can run beside the normal dev server (NEXT_DIST_DIR=.next-e2e).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Development only: lets a second browser session on 127.0.0.1 (separate cookies from localhost) load the app's scripts.
  allowedDevOrigins: ["127.0.0.1"],
  reactCompiler: true,
  experimental: {
    // Two root layouts leave no shared layout for an unmatched address; src/app/global-not-found.tsx renders its 404.
    globalNotFound: true,
  },
  // Do not announce the framework in an X-Powered-By header.
  poweredByHeader: false,
  // Keep Prisma external so workerd resolves the bare specifier OpenNext bundles.
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
  compiler: {
    // Strip console.log in production but keep console.error: it is how server errors (the tRPC
    // route logs INTERNAL_SERVER_ERROR) reach the Worker logs.
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error"] } : false,
  },
  async headers() {
    return [
      // The service worker script is always re-checked, so a new version reaches people promptly.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      { source: "/(.*)", headers: securityHeaders({ isStaging: process.env.NEXT_PUBLIC_APP_ENV === "staging" }) },
    ];
  },
  async redirects() {
    return [
      // "/" is the public landing page (a static file); its SignedInRedirect sends signed-in users on to their day.
      { source: "/dashboard", destination: "/dashboard/month", permanent: false },
      // Claude Night Shift: the live board of the overnight ticket run (a private claude.ai page; its Share setting decides
      // who can open it). Temporary on purpose, so the address can point elsewhere later.
      { source: "/nightshift", destination: NIGHT_SHIFT_URL, permanent: false },
    ];
  },
};

export default nextConfig;
