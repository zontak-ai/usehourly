import type { Locator } from "@playwright/test";

import { expect, setTheme, test } from "./helpers";

const edges = async (el: Locator) => {
  const box = await el.boundingBox();
  if (!box) throw new Error("not on the page");
  return { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height };
};

// The desktop project checks 1440, the phone project 390.
test("the hero and the two doors sit side by side at 1440 and stack at 390, in light and dark", async ({
  page,
  isPhone,
  shot,
}) => {
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/");
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    const pairs = [
      [page.getByRole("heading", { level: 1 }), page.getByRole("img", { name: /^The Inbox in UseHourly/ })],
      [page.getByRole("article", { name: "For people" }), page.getByRole("article", { name: "For agents" })],
    ];
    for (const [first, second] of pairs) {
      const [a, b] = [await edges(first), await edges(second)];
      if (isPhone) expect(b.top).toBeGreaterThanOrEqual(a.bottom);
      else {
        expect(b.left).toBeGreaterThanOrEqual(a.right);
        expect(b.top).toBeLessThan(a.bottom); // the same row
      }
    }
    const { wide, screen } = await page.evaluate(() => ({
      wide: document.documentElement.scrollWidth,
      screen: window.innerWidth,
    }));
    expect(wide).toBeLessThanOrEqual(screen + 1); // no sideways scroll
    await shot(`home-${theme}`);
  }
});

test("Copy on the agent card copies the command and says Copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  // The demo button is enabled once the page's script has run; before that a press on Copy does nothing.
  await expect(page.getByRole("button", { name: "Try the demo, no sign-up", exact: true })).toBeEnabled();
  const card = page.getByRole("article", { name: "For agents" });
  await expect(card.getByRole("button", { name: "Copy", exact: true })).toHaveCount(2);
  await card.getByRole("button", { name: "Copy", exact: true }).first().click();
  await expect(card.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "claude mcp add --transport http usehourly https://usehourly.app/api/mcp",
  );
});

/**
 * The home page lines up (issue 252): every framed block (header, the promises, the closing panel,
 * the footer) shares one left and one right edge; the terminal and the screens deck share one narrower, centred width;
 * the deck's caption sits above its window, with no "1 / 6" counter, and the arrows sit below it with the dots.
 */
test("the home page's blocks share their edges, and the deck reads top to bottom", async ({ page, isMobile }) => {
  await page.goto("/");
  // `inside`: the content edge, inside the side padding (a header or footer row); a panel is measured at its outer edge.
  const box = (selector: string, inside = true) =>
    page
      .locator(selector)
      .first()
      .evaluate((el, inner) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        const pl = inner ? Number.parseFloat(s.paddingLeft) : 0;
        const pr = inner ? Number.parseFloat(s.paddingRight) : 0;
        return { left: r.left + pl, right: r.right - pr };
      }, inside);

  await test.step("framed blocks share one left and one right edge", async () => {
    const frames = [
      await box("header"),
      await box('section[aria-labelledby="promises-heading"] ul'),
      await box('section[aria-labelledby="start-heading"] > *', false),
      await box("footer"),
    ];
    for (const f of frames.slice(1)) {
      expect(Math.abs(f.left - (frames[0]?.left ?? 0))).toBeLessThan(2);
      expect(Math.abs(f.right - (frames[0]?.right ?? 0))).toBeLessThan(2);
    }
  });

  await test.step("the terminal and the deck have one width, centred", async () => {
    const terminal = await box("#ai-assistants");
    const deck = await page
      .getByRole("tabpanel")
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
    expect(Math.abs(terminal.left - deck.left)).toBeLessThan(2);
    expect(Math.abs(terminal.right - deck.right)).toBeLessThan(2);
    if (!isMobile) expect(Math.round(deck.right - deck.left)).toBe(896); // max-w-4xl: narrower than the framed blocks
  });

  await test.step("the caption is above the window, the arrows below it, and there is no counter", async () => {
    const deck = page.getByRole("region", { name: "Screens of the app" });
    await expect(deck).not.toContainText(/\d\s*\/\s*6\b/);
    const window = await deck.getByRole("tabpanel").boundingBox();
    const caption = await deck.getByRole("heading", { name: "Log a day in seconds" }).boundingBox();
    const next = await deck.getByRole("button", { name: "Next screen" }).boundingBox();
    expect(caption && window && caption.y + caption.height <= window.y).toBe(true);
    expect(next && window && next.y >= window.y + window.height).toBe(true);
    const dot = await deck.getByRole("button", { name: "Show the Invoices screen" }).boundingBox();
    expect(dot && next && Math.abs(dot.y + dot.height / 2 - (next.y + next.height / 2)) < 4).toBe(true); // one row
  });
});

test("goal 9, case 1: planted waver", () => {
  const isPlanted = process.env.GITHUB_REF?.startsWith("refs/pull/") && process.env.GITHUB_RUN_ATTEMPT === "1";
  expect(Boolean(isPlanted), "planted for goal 9").toBe(false);
});
