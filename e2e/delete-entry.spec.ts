import {
  boxOf,
  dayEntries,
  entryAction,
  expect,
  gapAboveMenu,
  monthCell,
  openAllEntries,
  PHONE_SIZES,
  setTheme,
  startFreshAccount,
  test,
  today,
} from "./helpers";

/** Deleting time always asks first and says which entry it is, from the Whole month list and from an entry of the open day. */
test("an entry is deleted only after confirming, from the list and from the day", async ({ page }) => {
  await startFreshAccount(page);
  const add = async (time: string, note: string) => {
    await page.getByLabel("Time to add").fill(time);
    await page.getByLabel("Description").fill(note);
    await page.getByRole("button", { name: /Log time/ }).click();
    await expect(page.getByText(note)).toBeVisible();
    await expect(page.getByLabel("Time to add")).toHaveValue(""); // the form clears itself just after saving
  };
  await add("1.5", "keep me");
  await add("2", "delete me from the list");
  await add("0:45", "delete me on Today");

  await test.step("from All entries: cancelling keeps it, confirming removes it", async () => {
    await page.goto("/dashboard/month");
    await expect(page.getByText("delete me from the list").first()).toBeVisible();
    await openAllEntries(page);
    const list = page.getByRole("region", { name: "All entries this month" });
    // .last(): the day's group is a list item too; the entry's own card is the innermost match.
    const card = list.getByRole("listitem").filter({ hasText: "delete me from the list" }).last();
    await entryAction(card, "Delete"); // the red Delete at the foot of the entry's edit form, like in the day
    // the question opens inside the entry's own card (not a pop-up) and names the entry
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const ask = card.getByRole("region", { name: "Delete this entry?" });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText("delete me from the list"); // it says which entry
    await expect(ask).toContainText("2:00");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toBeHidden();
    await expect(page.getByText("delete me from the list").first()).toBeVisible();

    // Cancelling the question leaves the edit form open, so its Delete is right there again.
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await card
      .getByRole("region", { name: "Delete this entry?" })
      .getByRole("button", { name: "Delete entry" })
      .click();
    await expect(page.getByText("delete me from the list")).toHaveCount(0);
    await expect(page.getByText("keep me").first()).toBeVisible();
  });

  await test.step("in the open day the entry's own delete button asks too", async () => {
    await page.goto("/dashboard/month");
    await expect(page.getByText("delete me on Today").first()).toBeVisible();
    const row = dayEntries(page).filter({ hasText: "delete me on Today" });
    await entryAction(row, "Delete");
    const ask = row.getByRole("region", { name: "Delete this entry?" });
    await expect(ask).toContainText("delete me on Today");
    await expect(ask).not.toContainText("undone"); // the delete can be undone, so the question does not say otherwise
    await ask.getByRole("button", { name: "Delete entry" }).click();
    await expect(page.getByText("delete me on Today")).toHaveCount(0);
    await expect(page.getByText("keep me").first()).toBeVisible();

    const deleted = page.locator("[data-sonner-toast]").filter({ hasText: "Entry deleted." });
    await deleted.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("delete me on Today").first()).toBeVisible();
    await page.reload();
    await expect(page.getByText("delete me on Today").first()).toBeVisible();

    // Deleted for good this time, without Undo.
    await entryAction(row, "Delete");
    await ask.getByRole("button", { name: "Delete entry" }).click();
    await expect(page.getByText("delete me on Today")).toHaveCount(0);
  });
});

test("#1409: on a phone the message's Undo button is at least 44px high and wide", async ({ page }) => {
  await startFreshAccount(page);
  const note = "undo on a phone";
  await page.getByLabel("Time to add").fill("1");
  await page.getByLabel("Description").fill(note);
  await page.getByRole("button", { name: /Log time/ }).click();
  await expect(page.getByLabel("Time to add")).toHaveValue(""); // the form clears itself just after saving
  const row = dayEntries(page).filter({ hasText: note });

  // Below 768px the button is a touch target; 768px is the first width that keeps sonner's own size.
  for (const size of [...PHONE_SIZES, { width: 767, height: 900 }, { width: 768, height: 900 }]) {
    await test.step(`at ${size.width} px`, async () => {
      await page.setViewportSize(size);
      await page.goto("/dashboard/month"); // a fresh page: no earlier message is left over a button
      await entryAction(row, "Delete");
      await row.getByRole("button", { name: "Delete entry" }).click();
      const message = page.locator("[data-sonner-toast]").filter({ hasText: "Entry deleted." });
      await message.hover(); // the message's timer stops while the pointer is on it
      const undo = message.getByRole("button", { name: "Undo" });
      const button = await boxOf(undo);
      if (size.width < 768) {
        expect(button.width).toBeGreaterThanOrEqual(44);
        expect(button.height).toBeGreaterThanOrEqual(44);
      } else {
        expect(Math.round(button.height)).toBe(24);
      }
      // The bottom menu is there on the two phone screens only.
      if (PHONE_SIZES.some((phone) => phone.width === size.width)) {
        await expect.poll(() => gapAboveMenu(page, message)).toBeGreaterThanOrEqual(0);
      }
      if (size.width === 390) {
        for (const theme of ["light", "dark"] as const) {
          await setTheme(page, theme);
          await test
            .info()
            .attach(`undo-390-${theme}.png`, { body: await page.screenshot(), contentType: "image/png" });
        }
      }
      await undo.click();
      await expect(row).toBeVisible();
      await expect(message).toHaveCount(0);
    });
  }
});

test("Month's day cell shows the time of a day with time, and no time on an empty day", async ({ page }) => {
  await startFreshAccount(page);
  const cell = monthCell(page, today());
  await expect(cell).toHaveAccessibleName(new RegExp(`^${today()}: 0:00`)); // a new account has no time anywhere
  await expect(cell).toHaveAttribute("aria-current", "date");
  await page.getByLabel("Time to add").fill("1");
  await page.getByRole("button", { name: /Log time/ }).click();
  await expect(cell).toHaveAccessibleName(new RegExp(`^${today()}: 1:00, `)); // the day now has time
  await expect(cell).toHaveAttribute("aria-pressed", "true"); // and it is the day being shown
});

test("Month keeps the day you picked in the address, so a refresh comes back to it", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/month?date=2026-09-09");
  await expect(monthCell(page, "2026-09-09")).toHaveAttribute("aria-pressed", "true");
  await monthCell(page, "2026-09-11").click();
  await expect(page).toHaveURL(/date=2026-09-11/);
  await page.reload();
  await expect(monthCell(page, "2026-09-11")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page).toHaveURL(/month=2026-10/);
  await page.reload();
  await expect(monthCell(page, "2026-10-15")).toBeVisible();
});

test("a day's total says it is the total, and the day has a labelled Edit day button apart from the entry buttons", async ({
  page,
}) => {
  await startFreshAccount(page);
  await page.getByLabel("Time to add").fill("1.5");
  await page.getByLabel("Description").fill("labelled total");
  await page.getByRole("button", { name: /Log time/ }).click();
  await expect(page.getByText("labelled total")).toBeVisible();
  await openAllEntries(page);
  const list = page.getByRole("region", { name: "All entries this month" });
  const day = list.getByRole("region").filter({ hasText: "labelled total" });
  await expect(day.getByText("Total", { exact: true })).toBeVisible();
  await expect(day.getByRole("button", { name: /^Edit .*\d/ })).toContainText("Edit day"); // words on the day's button
  await expect(day.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1); // the entry's own pencil is icon-only
});

test("Edit day in the Whole month list opens that day's entries for editing, and saving changes the time", async ({
  page,
}) => {
  await startFreshAccount(page);
  await page.getByLabel("Time to add").fill("1.5");
  await page.getByLabel("Description").fill("edit me from the day button");
  await page.getByRole("button", { name: /Log time/ }).click();
  await expect(page.getByText("edit me from the day button")).toBeVisible();
  await openAllEntries(page);
  const list = page.getByRole("region", { name: "All entries this month" });
  const day = list.getByRole("region").filter({ hasText: "edit me from the day button" });
  await day.getByRole("button", { name: /^Edit .*\d/ }).click(); // "Edit day"
  await expect(day.getByRole("button", { name: "Save" })).toBeVisible(); // the entry is now a form
  await day.getByLabel("Time", { exact: true }).fill("2");
  await day.getByRole("button", { name: "Save" }).click();
  await expect(day.getByText("2:00").first()).toBeVisible();
  await expect(day.getByRole("button", { name: "Save" })).toHaveCount(0); // back to reading
});

test("Edit day clicked while the new entry is still being saved keeps its form, and what was typed, when the server's answer arrives", async ({
  page,
}) => {
  await startFreshAccount(page);
  // Hold the server's answer: the entry shows at once, under a temporary id, until the answer and the refetch land.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/trpc/entry.create*", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByLabel("Time to add").fill("1.5");
  await page.getByLabel("Description").fill("edit me while saving");
  await page.getByRole("button", { name: /Log time/ }).click();
  await openAllEntries(page);
  const list = page.getByRole("region", { name: "All entries this month" });
  const day = list.getByRole("region").filter({ hasText: "edit me while saving" });
  await day.getByRole("button", { name: /^Edit .*\d/ }).click(); // "Edit day", before the entry has its real id
  // A quick person types the new time before the answer is back (issue 850: the swap of the temporary row for the saved
  // one showed a fresh form with the old time, and Save then sent 1:30). Save waits for the entry to be saved.
  const time = day.getByLabel("Time", { exact: true });
  await expect(day.locator("[aria-busy]")).toHaveCount(1); // still the temporary row
  await time.fill("2");
  await expect(day.getByRole("button", { name: "Save" })).toBeDisabled();
  // The server's answer, then the refetch of the list that swaps the temporary row for the saved one.
  const refetched = page.waitForResponse((r) => r.url().includes("entry.list"));
  release();
  await refetched;
  await expect(day.locator("[aria-busy]")).toHaveCount(0); // the saved row has replaced the temporary one
  await expect(time).toHaveValue("2"); // still the same form, with what was typed
  await day.getByRole("button", { name: "Save" }).click();
  await expect(day.getByText("2:00").first()).toBeVisible();
  await expect(day.getByRole("button", { name: "Save" })).toHaveCount(0); // back to reading
});
