import { dayPanel, entryAction, expect, test } from "../helpers";

/**
 * The after-deploy smoke test (docs/operations.md, "After a deploy"). It runs against the REAL site and touches nothing
 * of anyone's: it uses "Try it with sample data" (a throwaway account the app deletes itself within 24 hours) and does
 * a little of everything a person does: look at every main page, add a day entry, edit it, delete it. Any uncaught
 * error, console error or HTTP 5xx fails it (the shared `test` fixture watches for them). After a production
 * deploy, a failure is tried once more after 60 s, with only the tests that failed (E2E_SMOKE_REPEAT=1); a repeated
 * failure opens an urgent issue (scripts/live-walk.mjs). The sample-account limit skips the sample account test only
 * when it has not failed before. On a live site the phone runs only the public pages test.
 *
 *   E2E_BASE_URL=https://usehourly.app npx playwright test e2e/smoke --project=desktop --project=phone
 */
test.describe.configure({ retries: 1 });
// The real site can be slow on a first request (a cold Worker, a cold database): wait longer than the usual 5 seconds
// before calling anything a failure, so a slow load never opens an urgent issue.
test.setTimeout(120_000);
expect.configure({ timeout: 30_000 });

test("public pages and the health check answer", async ({ page, request }) => {
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ ok: true });
  for (const path of ["/", "/auth/v2/login", "/auth/v2/register", "/help", "/privacy"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
});

test("sample account: every main page loads, and an entry can be added, edited and deleted", async ({
  page,
  isPhone,
}) => {
  // The walk must stay under 60 s, and this test takes about 28 s of it on the desktop.
  test.skip(isPhone && Boolean(process.env.E2E_BASE_URL), "on a live site the phone checks only the public pages");
  await page.goto("/");
  await page
    .getByRole("button", { name: /try the demo|try it with sample data/i })
    .first()
    .click();
  // A shared connection (the CI runner) can hit the sample-account limit (5 an hour). On a first try that says nothing
  // about the deploy: skip. After a failure it must fail, because Playwright counts a skipped test as passed (failed,
  // then skipped is "flaky", exit code 0), so a broken site would be recorded as healthy.
  const started = await Promise.race([
    page.waitForURL(/dashboard/).then(() => "started"),
    page
      .getByRole("alert")
      .filter({ hasText: /limit may have been reached/ })
      .waitFor()
      .then(() => "limited"),
  ]);
  const hasFailedBefore = test.info().retry > 0 || process.env.E2E_SMOKE_REPEAT === "1";
  if (started === "limited" && hasFailedBefore) {
    throw new Error("This test failed before, and the sample-account limit prevents a new check");
  }
  test.skip(started === "limited", "sample accounts are rate limited from this connection");

  await test.step("Month: add an entry to today", async () => {
    await expect(page).toHaveURL(/\/dashboard\/month/);
    await expect(dayPanel(page)).toBeVisible();
    await page.getByLabel("Time to add").fill("1");
    await page.getByLabel("Description").fill("smoke test entry");
    await page.getByRole("button", { name: /^Log time/ }).click();
    await expect(page.getByText("smoke test entry").first()).toBeVisible();
  });

  const row = () => page.getByRole("listitem").filter({ hasText: "smoke test entry" }).first();

  await test.step("Month: edit it", async () => {
    await row().getByRole("button", { name: "Edit", exact: true }).click();
    await row().getByLabel("Time", { exact: true }).fill("2:00");
    await row().getByRole("button", { name: "Save", exact: true }).click();
    await expect(row()).toContainText("2:00");
  });

  await test.step("Month: delete it (the question opens in its card)", async () => {
    await entryAction(row(), "Delete");
    await row()
      .getByRole("region", { name: "Delete this entry?" })
      .getByRole("button", { name: "Delete entry" })
      .click();
    await expect(page.getByText("smoke test entry")).toHaveCount(0);
  });

  const pages: [string, RegExp | string][] = [
    ["/dashboard/month", "Monthly calendar"],
    ["/dashboard/invoices", "Invoices"],
    ["/dashboard/clients", "Clients"],
    ["/dashboard/report", "Totals"],
    ["/dashboard/report?period=tax", /Year summary/],
  ];
  for (const [path, heading] of pages) {
    await test.step(`${path} loads`, async () => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toContainText(heading);
      await page.waitForLoadState("networkidle");
    });
  }

  await test.step("Month: a picked day shows beside the calendar, and Whole month lists the month", async () => {
    await page.goto("/dashboard/month");
    // The 15th is always in the month. Today's own address carries no date, so on the 15th pick the 14th.
    const dayOf = (n: number) => page.getByRole("button", { name: new RegExp(`^\\d{4}-\\d\\d-${n}: `) });
    const isTodayThe15th = (await dayOf(15).getAttribute("aria-current")) === "date";
    const day = dayOf(isTodayThe15th ? 14 : 15);
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/date=\d{4}-\d\d-\d\d/);
    await expect(page.getByRole("region", { name: /^\w+day, \w+ \d+$/ })).toBeVisible();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await expect(page).toHaveURL(/view=month/);
  });
});
