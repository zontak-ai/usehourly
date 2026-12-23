/**
 * Who may see which page. Kept as a pure function so the rule can be tested without the
 * auth middleware: `src/proxy.ts` just asks it and acts on the answer.
 *
 * - `/` is the public landing page: allowed for everyone. It is a static file the proxy never sees
 *   on a normal visit (see the matcher in `src/proxy.ts`), so the page's own `SignedInRedirect`
 *   sends a signed-in visitor on to their day, in the browser.
 * - `/auth/*` are the log-in and create-account pages: public, but pointless once signed in.
 * - `/privacy`, `/terms`, `/reset-password`, `/verify-email`, `/reminders/off`, `/agent-digest/off`, the app manifest and the offline worker (`/sw.js`, `/offline.html`) are public for everyone, signed in or not.
 * - `/timesheet/<token>` is a private link a freelancer sends a client for sign-off: public for everyone, protected by the unguessable token.
 * - `/invoice/<token>` is a private link a freelancer sends a client to view an invoice: public for everyone, protected by the unguessable token.
 * - `/team/join/<token>` is the page a team invitation opens: public so it can send a signed-out visitor to log in and bring them back; the link is claimed only by the signed-in person's button.
 * - `/help` is the Help page and `/help/*` the old guide addresses that redirect to it: public for everyone, so a support reply can link to them and they can be read with no account.
 * - `/.well-known/*` is public (the MCP registry reads its domain-verification file there).
 * - everything else needs a signed-in user.
 */
export type AccessDecision = "allow" | "to-login" | "to-dashboard";

export const LOGIN_PATH = "/auth/v2/login";
/** Where a signed-in person starts. The page there sends each account to its own home (server/home-path.ts). */
export const DASHBOARD_PATH = "/dashboard";

/** Pages anyone may open, signed in or not: legal pages and the emailed-link pages. */
const PUBLIC_FOR_EVERYONE = new Set([
  "/privacy",
  "/terms",
  "/reset-password",
  "/verify-email",
  "/reminders/off",
  "/agent-digest/off",
  "/stop-emails",
  // Where deleting an account lands: the visitor is signed out by then.
  "/account-deleted",
  "/oauth/authorize",
  "/tools/hours-calculator",
  "/manifest.webmanifest",
  // The offline service worker and its fallback page: the browser fetches them before anyone is signed in.
  "/sw.js",
  "/offline.html",
]);

export function accessDecision(pathname: string, signedIn: boolean): AccessDecision {
  if (
    PUBLIC_FOR_EVERYONE.has(pathname) ||
    pathname === "/" ||
    pathname.startsWith("/.well-known/") ||
    pathname.startsWith("/timesheet/") ||
    pathname.startsWith("/invoice/") ||
    pathname.startsWith("/team/join/") ||
    pathname === "/help" ||
    pathname.startsWith("/help/")
  ) {
    return "allow";
  }
  const isAuthPage = pathname === "/auth" || pathname.startsWith("/auth/");
  if (signedIn) {
    return isAuthPage ? "to-dashboard" : "allow";
  }
  return isAuthPage ? "allow" : "to-login";
}

/**
 * A form posted to a page as `multipart/form-data` with no `next-action` header: no screen of the app sends one (every
 * form uses onSubmit; Server Actions are fetch calls that carry `next-action`). Bots do, and Next.js then logs
 * "Invalid Server Actions request." (incident usehourly:9bef45d27c59b510). A page-level `<form action={serverAction}>`
 * would send exactly this without JavaScript, so it needs this rule changed first.
 */
export function isStrayFormPost(method: string, contentType: string | null, nextActionHeader: string | null): boolean {
  return (
    method.toUpperCase() === "POST" &&
    (contentType ?? "").trimStart().toLowerCase().startsWith("multipart/form-data") &&
    !nextActionHeader
  );
}

/**
 * A page address whose percent-encoding cannot be decoded, such as `/help/%`: true when `decodeURIComponent` throws a
 * `URIError` for it. Any other error is thrown on.
 */
export function isMalformedPath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return false;
  } catch (err) {
    if (err instanceof URIError) return true;
    throw err;
  }
}

/** An address OpenNext or the app would fail to decode: a broken path, or a broken image path in `/_next/image?url=`. */
export function isMalformedAddress(url: URL): boolean {
  if (isMalformedPath(url.pathname)) return true;
  if (url.pathname !== "/_next/image") return false;
  // The image handler decodes only the part before the inner query.
  return url.searchParams.getAll("url").some((image) => isMalformedPath(image.split("?")[0] ?? ""));
}
