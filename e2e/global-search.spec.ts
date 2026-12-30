import { expect, refuseBatchesWith, stamp, test, today, trpc, withSharedAccount } from "./helpers";

withSharedAccount(); // its own client and entry, named with stamp()

/**
 * The search in the top bar, on every signed-in page: one box finds pages, settings, clients and entries, and choosing a
 * result goes straight there.
 */
test("the top-bar search finds a setting, a client and an entry, and takes you there", async ({ page }) => {
  const id = stamp();
  const clientName = `Zebra Studio ${id}`;
  const note = `quarterly striped review ${id}`;
  const search = page.locator("header").getByRole("button", { name: "Search", exact: true });
  const box = page.getByRole("combobox", { name: /Search pages, settings/ });

  // a client and an entry to find later
  const client = await trpc<{ id: string }>(page, "clients.create", { name: clientName });
  const project = await trpc<{ id: string }>(page, "project.create", {
    clientId: client.id,
    name: "General",
    hourlyRate: 0,
  });
  await trpc(page, "entry.create", { projectId: project.id, date: today(), minutes: 60, note });
  await page.goto("/dashboard/month");
  await expect(page.getByText(note).first()).toBeVisible();

  // the button is on every page, not just this one
  for (const path of ["/dashboard/month", "/dashboard/invoices", "/dashboard/account"]) {
    await page.goto(path);
    await expect(search).toBeVisible();
  }

  // a setting: typing "export" offers it, Enter scrolls to Your data on the Account page
  await search.click();
  await box.fill("export");
  await expect(page.getByRole("option", { name: /Export everything/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/account#data$/);
  await expect(page.getByRole("heading", { name: "Your data", level: 2 })).toBeInViewport({ timeout: 15_000 });

  // a client, found by name, from any page
  await search.click();
  await box.fill(`zebra ${id}`);
  await expect(page.getByRole("option", { name: new RegExp(clientName) })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);

  // the shortcut opens it too, and an entry's words find that entry; choosing it opens its day
  await page.keyboard.press("Control+k");
  await box.fill(`striped review ${id}`);
  const entry = page.getByRole("option", { name: new RegExp(note) });
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page).toHaveURL(/\/dashboard\/month\?date=\d{4}-\d{2}-\d{2}/);
  await expect(page.getByText(note).first()).toBeVisible();

  // nothing found says so
  await search.click();
  await box.fill("qqqqzzzz");
  await expect(page.getByText(/Nothing found for/)).toBeVisible();
});

test("at 1440 px the header's search field reads Search in full and opens the panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dashboard/month");
  const field = page.locator("header").getByRole("button", { name: "Search", exact: true });
  const words = field.getByText("Search", { exact: true });
  await expect(words).toBeVisible();
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth), "the word is cut").toBe(true);
  await field.click();
  await expect(page.getByRole("combobox", { name: /Search pages, settings/ })).toBeVisible();
});

test("a failed search says so at 390 px, keeps the results it has, and Try again repeats it (issue 1060)", async ({
  page,
}) => {
  const PHONE = { width: 390, height: 844 };
  // The app repeats a failed request once after about a second, so the alert comes later than an answer would.
  const AFTER_RETRY = { timeout: 15_000 };
  const id = stamp();
  const clientName = `Walrus Works ${id}`;
  const unknown = `nomatch${id}`;
  await trpc(page, "clients.create", { name: clientName });
  await page.setViewportSize(PHONE);
  await page.goto("/dashboard/month");
  await page.locator("header").getByRole("button", { name: "Search", exact: true }).click();

  const panel = page.getByRole("dialog", { name: "Search" });
  const box = panel.getByRole("combobox", { name: /Search pages, settings/ });
  const alert = panel.getByRole("alert");
  const retry = alert.getByRole("button", { name: "Try again" });
  const nothingFound = panel.getByText(/Nothing found for/);
  const expectFits = async () => {
    for (const part of [alert, retry]) {
      const bounds = await part.boundingBox();
      if (!bounds) throw new Error("the alert is not on the page");
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(PHONE.width);
    }
    for (const scroller of [panel, page.locator("html")]) {
      const hiddenWidth = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(hiddenWidth, "scrolls sideways").toBeLessThanOrEqual(0);
    }
  };

  await expect(box).toBeVisible();
  const allowSearch = await refuseBatchesWith(page, /\/api\/trpc\/[^?]*(entry\.search|invoice\.list)/);
  await box.fill(unknown);
  await expect(alert).toContainText("The search didn't work.", AFTER_RETRY);
  await expect(retry).toBeVisible();
  await expect(nothingFound).toHaveCount(0);
  await expectFits();

  await box.fill(clientName);
  await expect(alert).toContainText("Part of the search didn't work", AFTER_RETRY);
  await expect(panel.getByRole("option", { name: new RegExp(clientName) })).toBeVisible();
  await expectFits();

  await box.fill(unknown);
  await expect(alert).toContainText("The search didn't work.", AFTER_RETRY);
  await allowSearch();
  await retry.click();
  await expect(nothingFound).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(box).toBeFocused();
});
