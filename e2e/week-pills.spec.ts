import { expect, test } from "@playwright/test";

import { fullDemoMonth, openAllEntries, startDemo } from "./helpers";

// Week-only: this case leaves with the Week page (issue 676). The Month case below keeps the phone row rule.
test("on a phone the week's project rows are plain rows: name and client on the left, hours on the right", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone", "the pills are rows only on a phone");
  await startDemo(page);
  await page.goto("/dashboard/week");

  const week = page.getByRole("region", { name: "This week", exact: true });
  const rows = week.getByRole("button");
  await expect(week).toBeVisible();
  // The sample's entries are on the days before today, so on a Monday (CI runs in UTC) this week is still
  // empty: then the rows are last week's.
  if ((await rows.count()) === 0) await page.getByRole("button", { name: "Previous week" }).click();
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  const width = page.viewportSize()?.width ?? 412;
  for (let i = 0; i < count; i++) {
    const box = await rows.nth(i).boundingBox();
    expect(box?.height ?? 999, `row ${i} is two lines at most`).toBeLessThan(64);
    expect(box?.width ?? 0, `row ${i} fills the width`).toBeGreaterThan(width * 0.7);
    // the hours are at the right end of the row
    const hours = await rows.nth(i).locator("span.tabular-nums").last().boundingBox();
    expect((hours?.x ?? 0) + (hours?.width ?? 0), `row ${i} hours on the right`).toBeGreaterThan(
      (box?.x ?? 0) + (box?.width ?? 0) - 24,
    );
  }
});

test("on a phone Month's project rows (Whole month, By project) are plain rows: name and client left, total right", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone", "the row rule is checked on a phone");
  await startDemo(page);
  await page.goto(fullDemoMonth());
  await openAllEntries(page);
  const list = page.getByRole("region", { name: "All entries this month" });
  await list.getByRole("button", { name: "By project" }).click();
  const groups = list.getByRole("region", { name: / · / });
  await expect(groups.first()).toBeVisible();
  const count = await groups.count();
  const width = page.viewportSize()?.width ?? 412;
  for (let i = 0; i < count; i++) {
    const head = groups.nth(i).locator("h3").first();
    const total = groups.nth(i).getByText("Total").first();
    const headBox = await head.boundingBox();
    const totalBox = await total.boundingBox();
    const groupBox = await groups.nth(i).boundingBox();
    expect(groupBox?.width ?? 0, `group ${i} fills the width`).toBeGreaterThan(width * 0.7);
    expect(headBox?.x ?? 999, `group ${i} name on the left`).toBeLessThan((groupBox?.x ?? 0) + 24);
    expect((totalBox?.x ?? 0) - (headBox?.x ?? 0), `group ${i} total to the right of the name`).toBeGreaterThan(0);
    expect(Math.abs((totalBox?.y ?? 0) - (headBox?.y ?? 0)), `group ${i} one line`).toBeLessThan(24);
  }
});
