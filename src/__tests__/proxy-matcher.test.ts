import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";

import { describe, expect, it, vi } from "vitest";

import { accessDecision, LOGIN_PATH, NOT_FOUND_PATH } from "@/lib/route-access";
import proxy, { config } from "@/proxy";

import { routeFiles } from "../../e2e/odd-addresses";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

// next-auth does not load under vitest (it imports "next/server" without an extension). This stand-in returns the
// handler itself, so the tests here cover the matcher and the proxy's own answers for a signed-out visitor.
vi.mock("next-auth", () => ({ default: () => ({ auth: (handler: unknown) => handler }) }));
vi.mock("@/lib/auth.config", () => ({ default: {} }));

const runsOn = (path: string, headers?: Record<string, string>) =>
  unstable_doesMiddlewareMatch({ config, url: `http://localhost${path}`, headers });

describe("where the proxy runs (issue 424)", () => {
  it("skips the landing page: / is a static file served before the Worker", () => {
    expect(runsOn("/")).toBe(false);
  });

  it("runs on / only for a request with a body and no action id, so the stray-form guard sees bot posts there", () => {
    expect(runsOn("/", { "content-type": "multipart/form-data; boundary=x" })).toBe(true);
    expect(runsOn("/", { "content-type": "multipart/form-data; boundary=x", "next-action": "7f3a9c" })).toBe(false);
  });

  it("still runs on every page that needs the sign-in check or a CSP nonce, unknown addresses included", () => {
    for (const path of ["/dashboard/today", "/auth/v2/login", "/help", "/privacy", "/no-such-page"]) {
      expect(runsOn(path), path).toBe(true);
    }
  });

  it("still skips the API, Next.js's own files, the metadata files and the public folders", () => {
    const staticFiles = [
      "/api/health",
      "/api/mcp",
      "/_next/static/chunks/app.js",
      "/favicon.ico",
      "/icon.svg",
      "/robots.txt",
      "/sitemap.xml",
      "/apple-icon.png",
      "/opengraph-image.png",
      "/twitter-image.png",
      "/icons/icon-192.png",
      "/landing/week-v3.webp",
      "/examples/example-invoice.pdf",
    ];
    for (const path of staticFiles) {
      expect(runsOn(path), path).toBe(false);
    }
  });

  it("runs on a page address whatever it ends with, so no page skips the sign-in check or the CSP", () => {
    const pages = [
      "/dashboard/clients/abc.png",
      "/dashboard/invoices/x.webp",
      "/help/guide.txt",
      "/no-such-page.xml",
      "/timesheet/tok.svg",
      "/invoice/tok.jpg",
      "/apiary",
      "/favicon.icox",
      "/robots.txt/x",
    ];
    for (const path of pages) {
      expect(runsOn(path), path).toBe(true);
    }
  });
});

// The default export has the type of next-auth's wrapper; with the mock above it is the plain handler.
const answer = proxy as unknown as (req: NextRequest) => Response;
const visit = (path: string) => answer(new NextRequest(`http://localhost${path}`));

describe("a page address with broken percent-encoding", () => {
  it("#1087: GET /help/% answers 400 from the proxy, before the router fails to decode it", async () => {
    expect(runsOn("/help/%")).toBe(true);
    const res = visit("/help/%");
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Bad request");
  });

  it("answers 400 for other broken escapes, and on a dashboard page before the sign-in check", () => {
    for (const path of ["/help/%zz", "/help/%C3%28", "/dashboard/clients/%"]) {
      expect(visit(path).status, path).toBe(400);
    }
  });

  it("lets valid addresses through, escaped characters included", () => {
    for (const path of ["/help/faq", "/help/100%25", "/help/caf%C3%A9"]) {
      expect(visit(path).status, path).toBe(200);
    }
  });
});

/** The path a header of the proxy's answer points to, or null without that header. */
const pathIn = (res: Response, header: "location" | "x-middleware-rewrite") => {
  const target = res.headers.get(header);
  return target && new URL(target, "http://localhost").pathname;
};
const isPassedOn = (res: Response) => res.headers.get("x-middleware-next") === "1";
/** next-auth puts the session on the request as `auth`. */
const visitSignedIn = (path: string) =>
  answer(Object.assign(new NextRequest(`http://localhost${path}`), { auth: { user: { id: "u1" } } }));

/** The route patterns of an app folder, each with an address it serves. */
const routesIn = (root?: string) =>
  [...routeFiles(root).keys()].map((pattern) => ({ pattern, path: pattern.replace(/\[[^\]]+\]/g, "abc") }));

/** The routes the proxy runs on that a signed-out visitor gets as not found: those no rule of route-access names. */
const unlistedRoutes = (root?: string) =>
  routesIn(root)
    .filter(({ path }) => runsOn(path) && pathIn(visit(path), "x-middleware-rewrite") === NOT_FOUND_PATH)
    .map(({ path }) => path);

describe("an unknown address (issue 1342)", () => {
  it("#1342: answers a signed-out visitor with the 404 page under the nonce CSP, not with the log-in page", () => {
    const res = visit("/no-such-page");
    expect(pathIn(res, "location")).toBeNull();
    expect(pathIn(res, "x-middleware-rewrite")).toBe(NOT_FOUND_PATH);
    const csp = res.headers.get("content-security-policy");
    expect(csp).toContain("'nonce-");
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(csp).toContain(`'nonce-${res.headers.get("x-middleware-request-x-nonce")}'`);
  });

  it("is rewritten to an address that no route serves and the proxy runs on", () => {
    const serving = [...routeFiles().keys()].filter((pattern) =>
      new RegExp(`^${pattern.replace(/\[\.\.\.[^\]]+\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+")}$`).test(
        NOT_FOUND_PATH,
      ),
    );
    expect(serving).toEqual([]);
    expect(runsOn(NOT_FOUND_PATH)).toBe(true);
  });

  it("leaves every page of the app behind the sign-in check", () => {
    const signedInPages = routesIn().filter(({ pattern }) => pattern === "/team" || pattern.startsWith("/dashboard"));
    expect(signedInPages.map(({ pattern }) => pattern)).toContain("/dashboard/invoices/[id]");
    for (const { path } of signedInPages) {
      expect(pathIn(visit(path), "location"), path).toBe(LOGIN_PATH);
    }
  });

  it("is no route of the app: a new page that route-access does not list fails here", () => {
    expect(unlistedRoutes()).toEqual([]);

    const appDir = mkdtempSync(join(tmpdir(), "unlisted-route-"));
    try {
      mkdirSync(join(appDir, "(main)", "prices"), { recursive: true });
      writeFileSync(join(appDir, "(main)", "prices", "page.tsx"), "");
      expect(unlistedRoutes(appDir)).toEqual(["/prices"]);
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("is never passed on signed out, an escaped form of a real address included", () => {
    for (const path of ["/prices", "/auth/no-such-page", "/dashboard/no-such-page", "/dash%62oard/today"]) {
      const res = visit(path);
      expect(pathIn(res, "x-middleware-rewrite"), path).toBe(NOT_FOUND_PATH);
      expect(isPassedOn(res), path).toBe(false);
    }
  });

  it("is left to Next.js when signed in, while the log-in page still leads to the dashboard", () => {
    for (const path of ["/no-such-page", "/auth/no-such-page"]) {
      const res = visitSignedIn(path);
      expect(isPassedOn(res), path).toBe(true);
      expect(pathIn(res, "location"), path).toBeNull();
    }
    expect(pathIn(visitSignedIn("/auth/v2/login"), "location")).toBe("/dashboard");
  });
});

describe("the data form of a sign-off link (issue 879)", () => {
  const LINK = "/timesheet/abcDEF123";
  /** Where the proxy sends the request instead, or null when it goes on to the page. */
  const rewrittenTo = (path: string, headers: Record<string, string>, method = "GET") => {
    const res = answer(new NextRequest(`http://localhost${path}`, { method, headers }));
    const target = res.headers.get("x-middleware-rewrite");
    return target && new URL(target, "http://localhost").pathname;
  };

  it("goes to the API route when a read accepts JSON or a POST sends JSON", () => {
    expect(rewrittenTo(LINK, { accept: "application/json" })).toBe(`/api${LINK}`);
    expect(rewrittenTo(LINK, { accept: "Application/JSON;q=0.9, text/plain" })).toBe(`/api${LINK}`);
    expect(rewrittenTo(LINK, { accept: "application/json" }, "HEAD")).toBe(`/api${LINK}`);
    expect(rewrittenTo(LINK, { "content-type": "application/json" }, "POST")).toBe(`/api${LINK}`);
    expect(rewrittenTo(LINK, { "content-type": "application/json; charset=utf-8" }, "POST")).toBe(`/api${LINK}`);
  });

  it("is not what a browser, a plain fetch or a Server Action gets: they keep the page with its CSP", () => {
    const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    expect(rewrittenTo(LINK, { accept: browser })).toBeNull();
    expect(rewrittenTo(LINK, { accept: "text/html, application/json" })).toBeNull();
    expect(rewrittenTo(LINK, { accept: "*/*" })).toBeNull();
    expect(rewrittenTo(LINK, {})).toBeNull();
    const action = { accept: "text/x-component", "content-type": "text/plain;charset=UTF-8", "next-action": "7f3a9c" };
    expect(rewrittenTo(LINK, action, "POST")).toBeNull();
    expect(visit(LINK).headers.get("content-security-policy")).toContain("nonce-");
  });

  it("exists only for a sign-off link", () => {
    for (const path of ["/invoice/abcDEF123", "/dashboard/month", "/timesheet/", `${LINK}/more`]) {
      expect(rewrittenTo(path, { accept: "application/json" }), path).toBeNull();
    }
  });
});

/** Every file under `public/`, as the address it is served at. */
function publicAddresses(): string[] {
  const publicDir = join(process.cwd(), "public");
  return readdirSync(publicDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/${relative(publicDir, join(entry.parentPath, entry.name)).split(sep).join("/")}`);
}

describe("files under public/", () => {
  it("each one skips the proxy or is open to a signed-out visitor, so none is sent to log in", () => {
    const addresses = publicAddresses();
    expect(addresses).toContain("/icons/icon-192.png");
    const sentToLogin = addresses.filter((path) => runsOn(path) && accessDecision(path, false) !== "allow");
    expect(sentToLogin).toEqual([]);
  });
});
