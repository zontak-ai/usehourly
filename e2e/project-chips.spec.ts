import { addProjects, dayEntries, dayPanel, expect, setTheme, startFreshAccount, test, trpc } from "./helpers";

/** Under the 80 characters a client's name may have, and too long for one button on a phone. */
const LONG_CLIENT = "Beta Kitchens and Bathrooms of the Upper Valley Limited";

test("#1320: two clients' projects of the same name have buttons that name the client", async ({ page, isPhone }) => {
  const size = isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  await page.setViewportSize(size);
  await startFreshAccount(page, "Acme");
  await addProjects(page, ["Design"]);
  await page.reload();
  const day = dayPanel(page);
  const buttons = day.getByRole("radio");

  await test.step("one client: a button shows only the project's name", async () => {
    await expect(buttons).toHaveText(["Design", "General"]);
  });

  const second = await trpc<{ id: string }>(page, "clients.create", { name: LONG_CLIENT });
  await trpc(page, "project.create", { clientId: second.id, name: "General", hourlyRate: 0 });
  await page.reload();
  const generals = day.getByRole("radio", { name: /General/ });

  await test.step("two clients: each button names its client, on screen and to a screen reader", async () => {
    await expect(generals).toHaveText(["General Acme", `General ${LONG_CLIENT}`]);
    await expect(generals.first().getByText("Acme", { exact: true })).toBeVisible();
    await expect(generals.last().getByText(LONG_CLIENT, { exact: true })).toBeVisible();
    await expect(generals.first()).toHaveAccessibleName("General Acme");
    await expect(generals.last()).toHaveAccessibleName(`General ${LONG_CLIENT}`);
  });

  await test.step("a long client name is cut inside its button and the page does not scroll sideways", async () => {
    for (const button of await buttons.all()) {
      const box = await button.boundingBox();
      expect(box, "the button is on screen").not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(size.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    if (isPhone) {
      const name = generals.last().getByText(LONG_CLIENT, { exact: true });
      expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    }
  });

  for (const mode of ["light", "dark"] as const) {
    await setTheme(page, mode);
    const device = isPhone ? "phone" : "desktop";
    await page.screenshot({ path: `e2e/report/project-chips/buttons-${device}-${mode}.png`, fullPage: true });
  }

  await test.step("time logged with the second General lands on the second client", async () => {
    await generals.last().click();
    await day.getByRole("button", { name: "1 hour", exact: true }).click();
    await day.getByRole("button", { name: /^Log time/ }).click();
    // This line shows only once the server has the entry, so the reload below cannot overtake the save.
    await expect(day.getByText(`Logged 1:00 on General · ${LONG_CLIENT}`)).toBeVisible();
    const expectTheEntry = async () => {
      await expect(dayEntries(page)).toHaveCount(1);
      await expect(dayEntries(page)).toContainText(LONG_CLIENT);
      await expect(dayEntries(page)).toContainText("1:00");
    };
    await expectTheEntry();
    await page.reload();
    await expectTheEntry();
  });
});

/** On a phone the project chips on Today keep their full names: they wrap onto a second row instead of cutting words off. */
test("on a phone, no project name on Today is cut off", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the chips only squeeze on a phone");
  await page.goto("/");
  await page
    .getByRole("button", { name: /try the demo|try it with sample data/i })
    .first()
    .click();
  await expect(page).toHaveURL(/dashboard/);
  await page.goto("/dashboard/month");

  const chips = page.getByRole("radio");
  await expect(chips.first()).toBeVisible();
  expect(await chips.count()).toBeGreaterThanOrEqual(3);
  const cut = await chips.evaluateAll((els) =>
    els
      .flatMap((el) => Array.from(el.querySelectorAll("span.font-medium")))
      .filter((name) => name.scrollWidth > name.clientWidth + 1)
      .map((name) => name.textContent),
  );
  expect(cut, "names that are truncated").toEqual([]);
});
