import { FEATURES } from "../src/lib/features";
import { anonymous, expect, signInByApi, signUpByApi, startFreshAccount, test, trpc } from "./helpers";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// A 1x1 PNG: the browser turns whatever is chosen into a 128x128 picture, so any real image will do.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** The signed-in person sits at the top right (picture or initials, name, a menu with Account and Log out). */
test("the top right shows who is signed in, with a menu for Account and Log out, and a picture of your own", async ({
  page,
}, info) => {
  const phone = info.project.name === "phone";
  const user = await startFreshAccount(page);
  const trigger = page.getByRole("button", { name: /Account menu for/ });

  await test.step("their initials show until they add a picture; the name is only in the menu (issue 217)", async () => {
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText(user.name.slice(0, 1).toUpperCase());
    await expect(trigger).not.toContainText(user.name); // a long name used to push the top bar onto two rows
    await expect(trigger.locator("img")).toHaveCount(0);
  });

  await test.step("the side menu no longer carries the name or Log out", async () => {
    if (phone || !FEATURES.appearanceExtras) return; // the side menu is a choice that is hidden in this release
    await page.context().addCookies([{ name: "nav_position", value: "left", url: new URL("/", page.url()).href }]); // journeys start on the tab strip; the side menu is a choice
    await page.reload();
    const side = page.getByRole("navigation", { name: "Side menu" });
    await expect(side).toBeVisible();
    await expect(side.getByRole("button", { name: "Log out" })).toHaveCount(0);
    await expect(side.getByText(user.email)).toHaveCount(0);
  });

  await test.step("a picture can be added straight from the menu, and removed from it", async () => {
    if (!FEATURES.avatar) {
      // Pictures are hidden in this release (src/lib/features.ts): the menu offers none.
      await trigger.click();
      await expect(page.getByRole("menuitem", { name: "Add a picture" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      return;
    }
    await trigger.click();
    await expect(page.getByRole("menuitem", { name: "Add a picture" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page
      .getByLabel("Choose your picture file")
      .setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PIXEL });
    await page.getByRole("button", { name: "Save picture" }).click(); // the position editor opens first
    await expect(page.getByText("Picture saved.")).toBeVisible();
    await expect(trigger.locator("img")).toBeVisible();
    await trigger.click();
    await expect(page.getByRole("menuitem", { name: "Change your picture" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Remove your picture" }).click();
    await expect(page.getByText("Picture removed.")).toBeVisible();
    await expect(trigger.locator("img")).toHaveCount(0);
  });

  await test.step("the menu names the person and links to Account", async () => {
    await trigger.click();
    await expect(page.getByRole("menu").getByText(user.email)).toBeVisible();
    await page.getByRole("menuitem", { name: "Account", exact: true }).click();
    await expect(page).toHaveURL(/dashboard\/account/);
  });

  await test.step("a picture added on Account replaces the initials in the top bar, and can be removed", async () => {
    if (!FEATURES.avatar) return; // pictures are hidden in this release (src/lib/features.ts)
    await page
      .getByLabel("Choose picture file")
      .setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PIXEL });
    await page.getByRole("button", { name: "Save picture" }).click();
    await expect(page.getByText("Picture saved.")).toBeVisible();
    await expect(trigger.locator("img")).toBeVisible();
    await page.reload();
    await expect(trigger.locator("img")).toBeVisible(); // kept on the account, not just on this page
    await page.getByRole("button", { name: "Remove picture" }).click();
    await expect(page.getByText("Picture removed.")).toBeVisible();
    await expect(trigger.locator("img")).toHaveCount(0);
    await expect(trigger).toContainText(user.name.slice(0, 1).toUpperCase());
  });

  await test.step("Log out ends the session and lands on the sign-in page", async () => {
    await trigger.click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/auth\/v2\/login/);
  });
});

/** Which half of the second tab's page load happens only after the log-out. */
type Held = "the answer" | "the request";

/**
 * A second tab's way to the app: its own address on localhost, so it shares the app's cookies (cookies ignore the
 * port) and the app's service worker does not control it. It passes on `GET /dashboard/invoices` only, and waits for
 * `release()` either before the request reaches the app or before the app's answer reaches the browser.
 */
async function startRelay(appUrl: string, held: Held) {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holdIf = async (half: Held) => {
    if (held !== half) return;
    arrive();
    await released;
  };
  const path = "/dashboard/invoices";
  const server = createServer(async (request, response) => {
    if (request.method !== "GET" || request.url !== path) {
      response.writeHead(204).end();
      return;
    }
    const cookie = request.headers.cookie ?? ""; // as the browser sent it, before the log-out
    try {
      await holdIf("the request");
      const answer = await fetch(new URL(path, appUrl), { headers: { cookie }, redirect: "manual" });
      await holdIf("the answer");
      // Only the app's cookies go on: plain text, so no app script runs in this tab.
      response.writeHead(200, { "content-type": "text/plain", "set-cookie": answer.headers.getSetCookie() });
      response.end("passed on");
    } catch (error) {
      console.error("relay: could not pass the request on", error);
      response.writeHead(502).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const { port } = server.address() as AddressInfo;
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return { url: `http://localhost:${port}${path}`, arrived, release, close };
}

for (const held of ["the answer", "the request"] as const) {
  test(`after Log out the browser stays signed out until the next sign-in (${held} arrives afterwards)`, async ({
    page,
    browser,
    baseURL,
  }, info) => {
    test.skip(Boolean(process.env.E2E_BASE_URL), "the relay is plain http on localhost");
    const user = await startFreshAccount(page);
    const secondDevice = await anonymous(browser, info);
    const other = await secondDevice.newPage();
    await signInByApi(other, user);
    const relay = await startRelay(baseURL ?? "", held);
    try {
      await test.step("a second tab is loading a page while the first one logs out", async () => {
        const secondTab = await page.context().newPage();
        const loading = secondTab.goto(relay.url);
        await relay.arrived;
        await page.getByRole("button", { name: /Account menu for/ }).click();
        await page.getByRole("menuitem", { name: "Log out" }).click();
        await expect(page).toHaveURL(/auth\/v2\/login/);
        relay.release();
        await loading;
        await secondTab.close();
      });

      await test.step("the browser holds a session cookie again, and it opens nothing", async () => {
        const cookies = await page.context().cookies();
        expect(cookies.find((cookie) => cookie.name === "authjs.session-token")?.value).toMatch(/.+/);
        // The API call comes first: opening a page clears the cookie.
        expect((await page.request.get("/api/trpc/clients.list")).status()).toBe(401);
        await page.goto("/dashboard/month");
        await expect(page).toHaveURL(/auth\/v2\/login/);
      });

      await test.step("signing in again in the same browser works at once", async () => {
        await page.waitForLoadState("networkidle"); // the form sends only once its script has loaded
        await page.getByLabel("Email", { exact: true }).fill(user.email);
        await page.getByLabel("Password", { exact: true }).fill(user.password);
        await page.getByRole("button", { name: "Log in" }).click();
        await expect(page).toHaveURL(/dashboard/);
        await page.goto("/dashboard/month");
        await page.reload();
        await expect(page).toHaveURL(/dashboard\/month/);
        await expect(page.getByRole("button", { name: /Account menu for/ })).toBeVisible();
      });

      await test.step("the second device of the account stays signed in", async () => {
        expect((await other.request.get("/api/trpc/clients.list")).status()).toBe(200);
        await other.goto("/dashboard/month");
        await expect(other).toHaveURL(/dashboard\/month/);
      });
    } finally {
      relay.release();
      await relay.close();
      await secondDevice.close();
    }
  });
}

test("a sign-out by the app itself leaves the same mark in the browser", async ({ page }) => {
  await signUpByApi(page);
  await trpc(page, "account.signOutEverywhere", {});
  await page.goto("/dashboard/month"); // the dashboard sends the stale session through /api/session-expired
  await expect(page).toHaveURL(/auth\/v2\/login/);
  const cookies = await page.context().cookies();
  expect(cookies.find((cookie) => cookie.name === "signed_out_at")?.httpOnly).toBe(true);
});
