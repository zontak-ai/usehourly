import { describe, expect, it } from "vitest";

import {
  accessDecision,
  DASHBOARD_PATH,
  isMalformedAddress,
  isMalformedPath,
  isStrayFormPost,
} from "@/lib/route-access";

describe("Who can see which page", () => {
  describe("a visitor who is not signed in", () => {
    it("sees the landing page and the log-in and create-account pages", () => {
      expect(accessDecision("/", false)).toBe("allow");
      expect(accessDecision("/auth/v2/login", false)).toBe("allow");
      expect(accessDecision("/auth/v2/register", false)).toBe("allow");
    });

    it("is sent to log in from anything inside the app", () => {
      for (const path of ["/dashboard/today", "/dashboard/week", "/dashboard/invoices/new", "/dashboard"]) {
        expect(accessDecision(path, false)).toBe("to-login");
      }
    });

    it("does not treat look-alike paths as public", () => {
      // "/authors" or "/auth-secret" start with "/auth" but are not the auth pages
      expect(accessDecision("/authors", false)).toBe("not-found");
      expect(accessDecision("/auth-secret", false)).toBe("not-found");
      expect(accessDecision("/home", false)).toBe("not-found");
    });

    it("is told that an unknown address does not exist, under /auth and /dashboard too", () => {
      for (const path of ["/auth", "/auth/v1/login"]) {
        expect(accessDecision(path, false), path).toBe("not-found");
        expect(accessDecision(path, true), path).toBe("allow");
      }
      expect(accessDecision("/dashboard/no-such-page", false)).toBe("not-found");
    });

    it("is still sent to log in from an app address with a closing slash", () => {
      expect(accessDecision("/dashboard/today/", false)).toBe("to-login");
    });
  });

  describe("a signed-in user", () => {
    it("goes straight to their day instead of the log-in pages", () => {
      expect(accessDecision("/auth/v2/login", true)).toBe("to-dashboard");
      expect(accessDecision("/auth/v2/register", true)).toBe("to-dashboard");
    });

    it("can open every page in the app", () => {
      for (const path of [
        DASHBOARD_PATH,
        "/dashboard/inbox",
        "/dashboard/today",
        "/dashboard/week",
        "/dashboard/month",
        "/dashboard/report",
        "/dashboard/invoices",
      ]) {
        expect(accessDecision(path, true)).toBe("allow");
      }
    });
  });

  it("lets everyone through to the landing page: it sends a signed-in visitor on itself, in the browser", () => {
    expect(accessDecision("/", false)).toBe("allow");
    expect(accessDecision("/", true)).toBe("allow");
  });

  it("keeps the privacy and terms pages open to everyone, signed in or not", () => {
    for (const path of ["/privacy", "/terms", "/account-deleted"]) {
      expect(accessDecision(path, false)).toBe("allow");
      expect(accessDecision(path, true)).toBe("allow");
    }
    expect(accessDecision("/privacy/extra", false)).toBe("not-found");
  });

  it("keeps the evening email turn-off page public, signed in or not", () => {
    expect(accessDecision("/agent-digest/off", false)).toBe("allow");
    expect(accessDecision("/agent-digest/off", true)).toBe("allow");
  });

  it("serves the app manifest to signed-out visitors so phones can add it to the home screen", () => {
    expect(accessDecision("/manifest.webmanifest", false)).toBe("allow");
    expect(accessDecision("/manifest.webmanifest", true)).toBe("allow");
  });
});

// Incident usehourly:9bef45d27c59b510. A page-level <form action={serverAction}> would post exactly this without
// JavaScript and be refused: change the rule first if one is ever added.
describe("a stray form post (multipart, no action id) is refused by the proxy", () => {
  const multipart = "multipart/form-data; boundary=----x";

  it("is a multipart POST with no next-action header", () => {
    expect(isStrayFormPost("POST", multipart, null)).toBe(true);
  });

  it("matches the content type by prefix and in any case", () => {
    expect(isStrayFormPost("POST", "multipart/form-data", null)).toBe(true);
    expect(isStrayFormPost("POST", "MULTIPART/FORM-DATA; BOUNDARY=abc", null)).toBe(true);
    expect(isStrayFormPost("post", multipart, "")).toBe(true);
  });

  it("is not a real Server Action call: multipart WITH next-action", () => {
    expect(isStrayFormPost("POST", multipart, "7f3a9c")).toBe(false);
  });

  it("is not a GET, a urlencoded or text POST, or a POST with no content type", () => {
    expect(isStrayFormPost("GET", multipart, null)).toBe(false);
    expect(isStrayFormPost("POST", "application/x-www-form-urlencoded", null)).toBe(false);
    expect(isStrayFormPost("POST", "text/plain;charset=UTF-8", null)).toBe(false);
    expect(isStrayFormPost("POST", null, null)).toBe(false);
  });
});

describe("a page address with broken percent-encoding is refused by the proxy (#1087)", () => {
  it("is a path with a lone percent sign, a non-hex escape or bytes that are not UTF-8", () => {
    for (const path of ["/help/%", "/help/%zz", "/help/%C3%28"]) {
      expect(isMalformedPath(path), path).toBe(true);
    }
  });

  it("is not a plain path or a valid escape", () => {
    for (const path of ["/", "/help", "/help/faq", "/help/100%25", "/help/caf%C3%A9"]) {
      expect(isMalformedPath(path), path).toBe(false);
    }
  });
});

describe("an address with broken percent-encoding is refused by the Worker (#1092)", () => {
  const isMalformed = (address: string) => isMalformedAddress(new URL(address, "https://usehourly.app"));

  it("is an image optimizer address whose image path cannot be decoded, or any broken path", () => {
    for (const address of [
      "/_next/image?url=%2F%25&w=640&q=75",
      "/_next/image?url=/%&w=640&q=75",
      "/_next/image?url=%2Fa%25zz.png&w=640&q=75",
      "/help/%",
      "/api/trpc/%",
    ]) {
      expect(isMalformed(address), address).toBe(true);
    }
  });

  it("is not a valid image path, or a percent sign that is only in a query", () => {
    for (const address of [
      "/_next/image",
      "/_next/image?url=%2Ficons%2Ficon-192.png&w=640&q=75",
      "/_next/image?url=%2F100%2525.png&w=640&q=75",
      "/_next/image?url=%2Fa.png%3Fx%3D%25&w=640&q=75",
      "/help/faq?q=%",
    ]) {
      expect(isMalformed(address), address).toBe(false);
    }
  });
});
