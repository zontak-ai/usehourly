import { FEATURES } from "../src/lib/features";
import { icsFor } from "./calendar-fixture";
import { expect, startFreshAccount, test } from "./helpers";

test.skip(!FEATURES.calendar, "The calendar import is hidden in this release (src/lib/features.ts)");

/**
 * A private calendar address (Google's "secret address in iCal format") read through the server,
 * which only passes the text along. The server's reply is a stand-in here (the real hosts are outside the test).
 */
const GOOGLE = "https://calendar.google.com/calendar/ical/me%40example.com/private-abc123/basic.ics";

test("a private calendar address shows the day's meetings, refreshes, and is forgotten on removal", async ({
  page,
}) => {
  await startFreshAccount(page);
  const card = page.getByRole("region", { name: "From your calendar" });
  const offer = page.getByRole("region", { name: "Turn meetings into time entries" });
  const requests: string[] = [];
  const ics = await icsFor(page);
  await page.route("**/api/calendar-feed", async (route) => {
    requests.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "text/calendar", body: ics });
  });

  await test.step("an address from another kind of site is refused before anything is sent", async () => {
    await page.goto("/dashboard/account#data");
    await offer.getByRole("button", { name: "Use a private address" }).click();
    await offer.getByLabel("Private calendar address").fill("https://evil.example.com/x.ics");
    await offer.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText(/Only Google, Outlook and iCloud/)).toBeVisible();
    expect(requests).toHaveLength(0);
  });

  await test.step("a Google address is read and the meetings appear", async () => {
    await offer.getByLabel("Private calendar address").fill(GOOGLE);
    await offer.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText("Connected. Read 2 meetings.")).toBeVisible();
    await expect(offer.getByText(/Google Calendar, read/)).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0])).toEqual({ url: GOOGLE });
    await page.goto("/dashboard/month");
    await expect(card.getByText("Offline Co planning")).toBeVisible();
  });

  await test.step("the address is not shown on the page, and Refresh reads it again", async () => {
    await expect(card).not.toContainText("private-abc123");
    await card.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText("Calendar updated.")).toBeVisible();
    expect(requests).toHaveLength(2);
  });

  await test.step("a refusal from the server is shown in its own words", async () => {
    await page.unroute("**/api/calendar-feed");
    await page.route("**/api/calendar-feed", (route) =>
      route.fulfill({
        status: 403,
        json: { error: "The calendar service said no. The private address may have been reset." },
      }),
    );
    await card.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText(/may have been reset/)).toBeVisible();
    await expect(card.getByText("Offline Co planning")).toBeVisible(); // the last good copy stays
  });

  await test.step("a read still in flight when the calendar is removed does not bring the address back", async () => {
    await page.unroute("**/api/calendar-feed");
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    let asked = false;
    await page.route("**/api/calendar-feed", async (route) => {
      asked = true;
      await gate;
      await route.fulfill({ status: 200, contentType: "text/calendar", body: ics });
    });
    await card.getByRole("button", { name: "Refresh" }).click();
    await expect.poll(() => asked).toBe(true);
    await card.getByRole("button", { name: "Remove calendar" }).click();
    await expect(card).toHaveCount(0);
    const answered = page.waitForResponse("**/api/calendar-feed");
    release();
    await (await answered).finished();
    await page.waitForTimeout(100); // the late answer must NOT write the address back, so there is nothing to wait for
    expect(await page.evaluate(() => localStorage.getItem("hourly:calendarLink"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("hourly:calendar"))).toBeNull();
    await expect(card).toHaveCount(0);
  });
});
