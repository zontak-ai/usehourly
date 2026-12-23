import type { Page } from "@playwright/test";

import { expect, setTheme, signUpByApi, test } from "./helpers";

/**
 * The approve screen for connecting an agent (issue 1078), with the longest texts an app can bring: a name without
 * spaces and a long address. The words and the other states are in src/__tests__/oauth-consent-screen-journey.test.ts.
 */

const APP_ORIGIN = "https://agent.example.test";
const APP_NAME = "LongAgentName".repeat(5).slice(0, 60);
const REDIRECT = `${APP_ORIGIN}/callback/`.padEnd(300, "abcdefghij");
const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/** Registers the app and returns the address it sends the person to. One app per run: registrations are limited. */
async function registerApp(page: Page): Promise<string> {
  const made = await page.request.post("/api/oauth/register", {
    data: { client_name: APP_NAME, redirect_uris: [REDIRECT] },
  });
  expect(made.status()).toBe(201);
  const { client_id } = (await made.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    state: "e2e-state",
    scope: "write",
  });
  return `/oauth/authorize?${query}`;
}

const allowButton = (page: Page) => page.getByRole("button", { name: "Allow", exact: true });
const cancelButton = (page: Page) => page.getByRole("button", { name: "Cancel", exact: true });

async function box(locator: ReturnType<typeof allowButton>) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("The element is not on the page.");
  return found;
}

async function checkLayout(page: Page) {
  const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(pageWidth).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  expect((await box(page.getByRole("main"))).width).toBeLessThanOrEqual(520);
  const [cancel, allow] = [await box(cancelButton(page)), await box(allowButton(page))];
  expect(cancel.width).toBeCloseTo(allow.width, 0);
  expect(cancel.height).toBeCloseTo(48, 0);
  expect(allow.height).toBeCloseTo(48, 0);
}

/** In a window lower than the card, the card's top is still reachable and Allow can be scrolled to. */
async function checkScrolls(page: Page, width: number) {
  await page.setViewportSize({ width, height: 480 });
  const card = page.getByRole("main");
  expect((await box(card)).height).toBeGreaterThan(480);
  await page.evaluate(() => window.scrollTo(0, 0));
  expect((await box(card)).y).toBeGreaterThanOrEqual(0);
  await allowButton(page).scrollIntoViewIfNeeded();
  await expect(allowButton(page)).toBeInViewport({ ratio: 1 });
}

test("approve screen: fits at both widths, and both answers go back to the app", async ({ page, shot, audit }) => {
  // The app's own address is answered here, so nothing leaves the machine.
  await page.route(`${APP_ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Agent</title><h1>Back in the app</h1>" }),
  );
  const user = await signUpByApi(page);
  const address = await registerApp(page);
  const readOnly = page.getByRole("radio", { name: /^Read only/ });
  const readAndChange = page.getByRole("radio", { name: /^Read and change/ });

  await test.step("layout at 1440 and 390, light and dark", async () => {
    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await page.goto(address);
      await expect(page.getByRole("heading", { name: `Connect ${APP_NAME} to UseHourly?` })).toBeVisible();
      await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
      await expect(page.getByText(REDIRECT, { exact: true })).toBeVisible();
      await expect(readOnly).toBeChecked();
      await expect(allowButton(page)).not.toBeFocused();
      for (const theme of ["light", "dark"] as const) {
        await setTheme(page, theme);
        await checkLayout(page);
        await shot(`${size.width}-${theme}`);
      }
      await expect(readOnly).toHaveCSS("color-scheme", "dark");
      await audit(`approve screen at ${size.width}`);
      await checkScrolls(page, size.width);
    }
  });

  await test.step("Read and change can be chosen, and Cancel tells the app no", async () => {
    await readAndChange.check();
    await expect(readAndChange).toBeChecked();
    await expect(readOnly).not.toBeChecked();
    await cancelButton(page).click();
    await page.waitForURL((url) => url.origin === APP_ORIGIN);
    expect(new URL(page.url()).searchParams.get("error")).toBe("access_denied");
    expect(new URL(page.url()).searchParams.get("code")).toBeNull();
  });

  await test.step("on a second visit Allow sends the app a code", async () => {
    await page.goto(address);
    await allowButton(page).click();
    await page.waitForURL((url) => url.origin === APP_ORIGIN);
    const answer = new URL(page.url()).searchParams;
    expect(answer.get("code")).toBeTruthy();
    expect(answer.get("state")).toBe("e2e-state");
    expect(answer.get("error")).toBeNull();
  });
});
