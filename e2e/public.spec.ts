import { test as plainTest } from "@playwright/test";

import { joinFlightScripts, landingHeaders, landingPolicy } from "../scripts/landing-static-headers.mjs";
import { isSpeculativePrefetch } from "./browser-problems";
import { watchCspViolations } from "./csp-violations";
import { expect, holdRoute, setTheme, signUpByApi, startDemo, test } from "./helpers";

/** What a stranger can reach without signing in: it must load cleanly, read well on a phone, and not leak or break. */
const PUBLIC_PAGES: [string, string][] = [
  ["/", "landing"],
  ["/auth/v2/login", "log in"],
  ["/auth/v2/register", "sign up"],
  ["/privacy", "privacy"],
  ["/terms", "terms"],
  ["/tools", "free tools"],
  ["/tools/hours-calculator", "hours calculator"],
  ["/tools/minutes-to-decimal", "minutes to decimal"],
  ["/tools/time-between", "time between"],
  ["/tools/time-zone", "time zone"],
  ["/help", "help"],
];

const HEADLINE = "Your agent keeps your timesheet. You say yes.";

test.describe("public pages", () => {
  for (const [path, name] of PUBLIC_PAGES) {
    test(`${name} loads cleanly`, async ({ page, shot, audit, a11y }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.locator("main, body").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await shot(name);
      await audit(name);
      await a11y(name);
    });
  }

  test("time between: an example link shows its times and is marked as current", async ({ page }) => {
    await page.goto("/tools/time-between");
    const example = page.getByRole("link", { name: "22:00 to 6:30" });
    await example.click();
    await expect(page.getByText("8:30, or 8.50 hours")).toBeVisible();
    await expect(page.getByText("From 22:00 to 6:30")).toBeVisible();
    await expect(example).toHaveAttribute("aria-current", "page");
  });

  test("hours calculator: the lines left out are quoted as typed, at most three", async ({ page, audit, isPhone }) => {
    const screenWidth = isPhone ? 390 : 1440;
    await page.setViewportSize({ width: screenWidth, height: isPhone ? 844 : 900 });
    await page.goto("/tools/hours-calculator");
    await page.waitForLoadState("networkidle"); // typed before the page's script runs, the text would be lost
    const longWord = "unbroken".repeat(15);
    const lines = ["1h", "<b>2h</b>", longWord, "aaa", "bbb", "ccc"];
    await page.getByLabel("One time per line").fill(lines.join("\n"));

    const message = page.getByText("couldn't be read");
    await expect(message).toHaveText(
      `5 lines couldn't be read and were left out: "<b>2h</b>", "${longWord}", "aaa", and 2 more.`,
    );
    await expect(message.locator("b")).toHaveCount(0);
    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);
      await audit(`hours calculator, lines left out, ${theme}`);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screenWidth);
  });

  test("hours calculator: from-to times are counted and each line shows how it was read", async ({ page, isPhone }) => {
    const screenWidth = isPhone ? 390 : 1440;
    await page.setViewportSize({ width: screenWidth, height: isPhone ? 844 : 900 });
    await page.goto("/tools/hours-calculator");
    await page.waitForLoadState("networkidle"); // typed before the page's script runs, the text would be lost
    await page.getByLabel("One time per line").fill("9-5\n22:00-01:00\n9-");

    await expect(page.getByText("11.00 hours")).toBeVisible();
    const rows = page.getByRole("list", { name: "How each line was read" }).getByRole("listitem");
    await expect(rows).toHaveText([/9:00 to 17:00, 8:00$/, /22:00 to 1:00 the next day, 3:00$/, /left out$/]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screenWidth);
  });

  test("the privacy page says how voice entry handles your speech", async ({ page }) => {
    await page.goto("/privacy");
    const uses = page.getByRole("heading", { name: "What we do with it" }).locator("xpath=following-sibling::ul[1]");
    const voice = uses
      .getByRole("listitem")
      .filter({ hasText: "Voice entry uses your browser's built-in speech recognition" });
    await expect(voice).toBeVisible();
    await expect(voice).toContainText("UseHourly does not receive or store the audio, only the text you confirm.");
    const items = await uses.getByRole("listitem").allInnerTexts();
    const voiceAt = items.findIndex((text) => text.startsWith("Voice entry"));
    expect(items[voiceAt - 1]).toContain("calendar");
    expect(items[voiceAt + 1]).toMatch(/^If you ask a question on the Help page/);
    await expect(page.getByText("Last updated December 2026")).toBeVisible();
  });

  test("the privacy page says what happens to client email addresses, Help questions and the stop list", async ({
    page,
  }) => {
    await page.goto("/privacy");
    const listAfter = (heading: string) =>
      page.getByRole("heading", { name: heading }).locator("xpath=following-sibling::ul[1]");
    const stored = listAfter("What we store");
    await expect(
      stored.getByRole("listitem").filter({ hasText: "a client's email address, if you add one" }),
    ).toHaveCount(1);
    await expect(
      stored.getByRole("listitem").filter({ hasText: "we keep a record of the address it went to and when" }),
    ).toHaveCount(1);

    const uses = listAfter("What we do with it");
    const items = await uses.getByRole("listitem").allInnerTexts();
    const helpAt = items.findIndex((text) => text.startsWith("If you ask a question on the Help page"));
    expect(helpAt).toBeGreaterThan(-1);
    expect(items[helpAt]).toContain("it is emailed to our support address");
    expect(items[helpAt]).toContain("the email stays in our support inbox after you delete your account");
    expect(items[helpAt + 1]).toMatch(/^We may email you about your account/);

    const choices = listAfter("Your choices");
    const stop = choices
      .getByRole("listitem")
      .filter({ hasText: "we put it on a stop list so we never email it again" });
    await expect(stop).toContainText("it is kept even after an account is deleted");
    await expect(page.getByText("we stop sending reminders to it")).toHaveCount(0);
    await expect(page.getByText("Last updated December 2026")).toBeVisible();
  });

  test("the privacy page names the cookie that remembers a log-out", async ({ page }) => {
    await page.goto("/privacy");
    const cookies = page
      .getByRole("heading", { name: "Cookies and your browser" })
      .locator("xpath=following-sibling::ul[1]");
    await expect(cookies.getByRole("listitem").first()).toContainText(
      "one that remembers when you last logged out in this browser",
    );
  });

  test("the privacy and terms pages link to the support address", async ({ page }) => {
    for (const path of ["/privacy", "/terms"]) {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "denis@zontak.ai" })).toHaveAttribute(
        "href",
        "mailto:denis@zontak.ai",
      );
    }
  });

  // The landing page is a static file now (issue 424): no proxy runs on /, so the page itself sends a signed-in visitor
  // on after it paints (SignedInRedirect asks /api/auth/session).
  test("signed out, the landing page shows its headline and stays on /", async ({ page }) => {
    const sessionAsked = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/session");
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: HEADLINE })).toBeVisible();
    await sessionAsked;
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: HEADLINE })).toBeVisible();
  });

  // The static page paints before its script runs. A tap on Try the demo in that gap did nothing, so a visitor (and a
  // test on a busy machine) stayed on /. The button now says it is unavailable until then.
  test("Try the demo is marked unavailable until the page's script has run, then starts the demo", async ({ page }) => {
    // Scripts only: the stylesheets sit in the same folder, and holding them would hold the whole page back.
    const scripts = await holdRoute(page, "**/_next/static/chunks/*.js");
    // Not "domcontentloaded": that waits for a held script. The page's HTML is all there once a script request arrives.
    await page.goto("/", { waitUntil: "commit" });
    await scripts.arrived;
    const button = page.getByRole("button", { name: /try the demo/i }).first();
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toBeDisabled();
    scripts.release();
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute("aria-disabled");
    await button.click();
    await expect(page).toHaveURL(/\/dashboard\/month$/);
  });

  test("signed in with no agent, the landing page ends on Time", async ({ page }) => {
    await startDemo(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard\/month$/);
  });

  // Local browser tests run `next start`, which never reads `_headers`. So the build's real landing page is served here
  // as scripts/landing-static.mjs writes it, under the policy it writes: the hashes must cover Next.js's own inline
  // scripts, and React must still hydrate from the joined ones.
  test("the built landing page runs under its by-hash policy with no violation", async ({ page, request }) => {
    const built = await (await request.get("/")).text();
    const html = joinFlightScripts(built);
    expect(html).not.toBe(built);
    const csp = landingPolicy(landingHeaders({ html, isProd: false, upgradeToHttps: false, isStaging: false }));
    expect(csp).toContain("'sha256-");
    expect(csp).not.toContain("'nonce-");
    const violations = await watchCspViolations(page);
    await page.route(
      (url) => url.pathname === "/",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          headers: { "content-security-policy": csp },
          body: html,
        }),
    );
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: HEADLINE })).toBeVisible();
    // the theme boot script (an inline script) ran: it sets the colour scheme on <html>
    await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toMatch(/^(light|dark)$/);
    // enabled only once React has hydrated the page
    await expect(page.getByRole("button", { name: /try the demo/i }).first()).toBeEnabled();
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });

  test("other pages keep the per-request nonce policy", async ({ request }) => {
    const res = await request.get("/help");
    expect(res.headers()["content-security-policy"]).toContain("'nonce-");
  });

  // The plain Playwright test: the shared page check fails a test on any console error, and the browser logs this
  // page's own 404 answer as one ("the server responded with a status of 404"), which is the point of the test.
  for (const visitor of ["signed out", "signed in"] as const) {
    plainTest(
      `${visitor}, an unknown address shows the 404 page with a nonce policy, and its links work (the page hydrated)`,
      async ({ page }) => {
        if (visitor === "signed in") await signUpByApi(page);
        const violations = await watchCspViolations(page);
        const res = await page.goto("/no-such-page");
        expect(res?.status()).toBe(404);
        expect(res?.headers()["content-security-policy"]).toContain("'nonce-");
        await expect(page).toHaveURL(/\/no-such-page$/);
        await expect(page.getByRole("heading", { name: "Page not found." })).toBeVisible();
        expect(await violations()).toEqual([]);
        const home = page.getByRole("link", { name: "Home page" });
        const logIn = page.getByRole("link", { name: "Log in" });
        await expect(home).toBeVisible();
        await expect(logIn).toBeVisible();
        // React attaches its props to the element only once the page has hydrated; without the nonce it never would.
        await expect
          .poll(() =>
            logIn.evaluate((el) =>
              Object.entries(el).some(
                ([key, props]) => key.startsWith("__reactProps$") && typeof props?.onClick === "function",
              ),
            ),
          )
          .toBe(true);
        if (visitor === "signed out") {
          await logIn.click();
          await expect(page).toHaveURL(/\/auth\/v2\/login$/);
        } else {
          await home.click();
          await expect(page).toHaveURL(/\/dashboard\/month$/);
        }
      },
    );
  }

  test("the landing page links to Help at the top", async ({ page, isMobile }) => {
    test.skip(isMobile, "the header link is hidden on a phone to save room");
    await page.goto("/");
    await page.getByRole("link", { name: "Help", exact: true }).first().click();
    await expect(page).toHaveURL(/\/help$/);
  });

  test("a 503 to a speculative prefetch of /help is not a server error, and the real visit to /help still loads", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "the header link is hidden on a phone to save room");
    // On a live site Cloudflare Speed Brain prefetches /help and answers 503 when its cache cannot serve it.
    await page.route(
      (url) => url.pathname === "/help",
      async (route) => {
        if (isSpeculativePrefetch(await route.request().allHeaders())) await route.fulfill({ status: 503 });
        else await route.continue();
      },
    );
    await page.goto("/");
    const prefetchAnswer = page.waitForResponse((r) => new URL(r.url()).pathname === "/help" && r.status() === 503);
    await page.evaluate(() => {
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.href = "/help";
      document.head.appendChild(link);
    });
    await prefetchAnswer;
    const visit = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/help" && r.request().isNavigationRequest(),
    );
    await page.getByRole("link", { name: "Help", exact: true }).first().click();
    await expect(page).toHaveURL(/\/help$/);
    expect((await visit).status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
  });

  test("on a phone the landing page fits the screen: header, the hero buttons and the footer links", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "this is about the phone layout");
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const screenWidth = await page.evaluate(() => window.screen.width);
    // The page is no wider than the screen (a header that is too wide makes the whole page slide sideways).
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screenWidth + 1);
    // Every header link ends inside the screen.
    for (const link of await page.locator("header nav a:visible").all()) {
      const box = await link.boundingBox();
      expect(box && box.x + box.width, `header link "${await link.textContent()}"`).toBeLessThanOrEqual(
        screenWidth - 8,
      );
    }
    // The hero has two buttons under the headline; both stay on the screen.
    const hero = page.locator("main section").first();
    for (const el of [
      hero.getByRole("link", { name: "Connect your agent" }),
      hero.getByRole("button", { name: /Try the demo/ }),
    ]) {
      const box = await el.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= screenWidth - 8, `hero button inside the screen`).toBe(true);
    }
    // A footer link never breaks onto two lines.
    for (const link of await page.locator("footer a").all()) {
      const box = await link.boundingBox();
      expect(box?.height ?? 0, `footer link "${await link.textContent()}"`).toBeLessThan(44);
    }
  });

  test("the health check answers and a signed-out visitor is sent to log in", async ({ page, request }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({
      ok: true,
      db: { selectMs: expect.any(Number), probeMs: expect.any(Number) },
    });
    await page.goto("/dashboard/month");
    await expect(page).toHaveURL(/\/auth\/v2\/login/);
    // The Year summary renders in the browser only (issue 280), and still sends a signed-out visitor to log in.
    await page.goto("/dashboard/report");
    await expect(page).toHaveURL(/\/auth\/v2\/login/);
  });

  test("a made-up shared link says it isn't available, for timesheets and invoices alike", async ({ page, audit }) => {
    for (const kind of ["timesheet", "invoice"]) {
      await page.goto(`/${kind}/${"a".repeat(43)}`);
      await expect(page.getByRole("heading", { name: /isn't available any more/i })).toBeVisible();
      await audit(`${kind} link not available`);
    }
  });

  test("a wrong password says so and stays on the log in page", async ({ page }) => {
    await page.goto("/auth/v2/login");
    await page.getByLabel("Email", { exact: true }).fill("nobody@example.test");
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page
      .getByRole("button", { name: /log in|sign in/i })
      .first()
      .click();
    await expect(page.getByText("Wrong email or password.")).toBeVisible();
    await expect(page).toHaveURL(/login/);
  });

  test("the sign-up form never puts what you typed in the address bar, even before the page's script runs", async ({
    page,
  }) => {
    await page.goto("/auth/v2/register");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create account" }) });
    expect(await form.getAttribute("method")).toBe("post");
  });
});
