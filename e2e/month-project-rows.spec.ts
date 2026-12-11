import { expect, test } from "@playwright/test";

import { fullDemoMonth, openAllEntries, startDemo } from "./helpers";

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
