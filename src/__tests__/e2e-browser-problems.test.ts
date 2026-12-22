import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { isSpeculativePrefetch, watchBrowserProblems } from "../../e2e/browser-problems";
import { EventEmitter } from "node:events";

/**
 * What the browser tests count as a problem on a page.
 * Server errors: Cloudflare Speed Brain answers its own prefetch of a page with 503 when its cache cannot serve it. Only
 * a request marked `Sec-Purpose: prefetch` is let off; every other 5xx still fails a test.
 * Console errors: each is listed with its source, and only those from Cloudflare's robot check are let off.
 */
describe("browser tests: a speculative prefetch is told apart from a real visit", () => {
  it.each(["prefetch", "prefetch;prerender", "prefetch;anonymous-client-ip", "Prefetch"])(
    "sec-purpose %s is a prefetch",
    (value) => {
      expect(isSpeculativePrefetch({ "sec-purpose": value })).toBe(true);
    },
  );

  it.each([
    ["no headers", {}],
    ["a navigation", { "sec-fetch-mode": "navigate" }],
    ["another purpose header", { purpose: "other" }],
  ])("%s is not a prefetch", (_label, headers: Record<string, string>) => {
    expect(isSpeculativePrefetch(headers)).toBe(false);
  });
});

describe("browser tests: a console error is judged by its source", () => {
  const NOISE = "%c%d font-size:0;color:transparent NaN";

  /** A page that emits what a browser would, and the problems found on it. */
  function fakePage() {
    const page = new EventEmitter();
    const problems = watchBrowserProblems(page as unknown as Page);
    const logError = (text: string, url: string) =>
      page.emit("console", { type: () => "error", text: () => text, location: () => ({ url }) });
    const answer = (status: number, url: string, headers: Record<string, string>) =>
      page.emit("response", {
        status: () => status,
        url: () => url,
        request: () => ({ allHeaders: async () => headers }),
      });
    return { problems, logError, answer };
  }

  it("leaves out the noise of Cloudflare's robot check", async () => {
    const page = fakePage();
    page.logError(NOISE, "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    page.logError("%c%o font-size:0;color:transparent {}", "https://challenges.cloudflare.com/cdn-cgi/challenge");
    expect(await page.problems()).toEqual([]);
  });

  it.each([
    ["our own address", "https://usehourly.app/auth/v2/register", "at https://usehourly.app/auth/v2/register"],
    [
      "a look-alike host",
      "https://challenges.cloudflare.com.example/",
      "at https://challenges.cloudflare.com.example/",
    ],
    ["no source", "", "(no source)"],
  ])("lists the same text from %s", async (_label, url, source) => {
    const page = fakePage();
    page.logError(NOISE, url);
    expect(await page.problems()).toEqual([`console error ${source}: ${NOISE}`]);
  });

  it("prints the source without its query string or fragment", async () => {
    const page = fakePage();
    page.logError("boom", "https://usehourly.app/a.js?token=abc#x");
    page.logError("bang", "https://usehourly.app/b.js#x?y");
    expect(await page.problems()).toEqual([
      "console error at https://usehourly.app/a.js: boom",
      "console error at https://usehourly.app/b.js: bang",
    ]);
  });

  it("leaves out the echo of a prefetch answered 503 only when the full address is the same", async () => {
    const text = "Failed to load resource: the server responded with a status of 503 ()";
    const page = fakePage();
    page.answer(503, "https://usehourly.app/help?a=1", { "sec-purpose": "prefetch" });
    page.logError(text, "https://usehourly.app/help?a=1");
    page.logError(text, "https://usehourly.app/help?a=2");
    expect(await page.problems()).toEqual([`console error at https://usehourly.app/help: ${text}`]);
  });
});
