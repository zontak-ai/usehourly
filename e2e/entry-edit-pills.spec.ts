import type { Locator, Page } from "@playwright/test";

import { dayEntries, expect, firstClient, openEntryEdit, setTheme, startFreshAccount, test, trpc } from "./helpers";

/**
 * The edit form's minute pills ("− 15 min", "+ 15 min", "+ 30 min") keep their whole label inside the pill and never
 * touch each other. From 1024 px the form splits in two columns inside Month's narrower right column, so Time is
 * narrow there: the pills must wrap rather than spill. The clock is pinned so the entry sits on the open day.
 */
const TODAY = "2026-03-18";
const PILLS = ["− 15 min", "+ 15 min", "+ 30 min"];
const HEIGHT = 900;
// Sub-pixel rounding in bounding boxes: two pills that only share an edge are not overlapping.
const EDGE_TOLERANCE_PX = 0.5;

type Pill = { name: string; scrollWidth: number; clientWidth: number; x: number; y: number; w: number; h: number };

async function measurePill(card: Locator, name: string): Promise<Pill> {
  const pill = card.getByRole("button", { name, exact: true });
  await expect(pill).toBeVisible();
  const box = await pill.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const size = { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
    return { ...size, x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  });
  return { name, ...box };
}

const overlaps = (a: Pill, b: Pill) =>
  a.x + a.w - EDGE_TOLERANCE_PX > b.x &&
  b.x + b.w - EDGE_TOLERANCE_PX > a.x &&
  a.y + a.h - EDGE_TOLERANCE_PX > b.y &&
  b.y + b.h - EDGE_TOLERANCE_PX > a.y;

async function openEditAt(page: Page, width: number, theme: "light" | "dark"): Promise<Locator> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto("/dashboard/month");
  await setTheme(page, theme);
  return openEntryEdit(dayEntries(page).first());
}

async function expectPillsFit(card: Locator, label: string) {
  const pills = [];
  for (const name of PILLS) pills.push(await measurePill(card, name));
  for (const p of pills) {
    expect(
      p.scrollWidth,
      `${label}: ${p.name}: scrollWidth ${p.scrollWidth} > clientWidth ${p.clientWidth}`,
    ).toBeLessThanOrEqual(p.clientWidth);
  }
  for (const [i, a] of pills.entries()) {
    for (const b of pills.slice(i + 1)) {
      const where = `${a.name} at x ${a.x}..${a.x + a.w}, ${b.name} at x ${b.x}..${b.x + b.w}`;
      expect(overlaps(a, b), `${label}: pills overlap (${where})`).toBe(false);
    }
  }
}

test("the edit form's minute pills fit their labels and never overlap, light and dark", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: TODAY, minutes: 60, note: "Kickoff" });
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });

  for (const width of [390, 540, 1024, 1280]) {
    await test.step(`light, ${width} px: every pill fits its label and none overlap`, async () => {
      const card = await openEditAt(page, width, "light");
      await expectPillsFit(card, `light ${width} px`);
    });
  }

  for (const width of [540, 1024]) {
    await test.step(`dark, ${width} px: every pill fits its label and none overlap`, async () => {
      const card = await openEditAt(page, width, "dark");
      await expectPillsFit(card, `dark ${width} px`);
    });
  }

  await test.step("1024 px: + 30 min on a 1:00 entry makes the time box read 1:30", async () => {
    const card = await openEditAt(page, 1024, "light");
    const time = card.getByLabel("Time", { exact: true });
    await expect(time).toHaveValue("1:00");
    await card.getByRole("button", { name: "+ 30 min", exact: true }).click();
    await expect(time).toHaveValue("1:30");
  });
});
