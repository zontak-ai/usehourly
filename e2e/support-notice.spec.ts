import { expect, sql, startFreshAccount, test } from "./helpers";

/**
 * The owner's "chip in" note on Month (Today's until issue 676). The owner's switch lives on Insights (needs the admin allow-list), so the browser
 * test flips the saved setting directly and checks what a signed-in person sees.
 */
const set = (value: string | null) =>
  sql(
    value === null
      ? "DELETE FROM app_settings WHERE key = 'support_notice';"
      : `INSERT OR REPLACE INTO app_settings (key, value) VALUES ('support_notice', '${value}');`,
  );

test.afterAll(() => set(null));

test("the note appears on Month only while the owner has it on, links to the sponsors page, and 'Not now' is remembered per amount", async ({
  page,
  shot,
}) => {
  set(null);
  await startFreshAccount(page);
  await page.goto("/dashboard/month");
  const note = page.getByRole("note", { name: "Support UseHourly" });

  await test.step("off by default: nothing on Month", async () => {
    await expect(page.getByRole("heading", { name: "Monthly calendar" })).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  await test.step("switched on: the amount and a link to the sponsors page", async () => {
    set('{"on":true,"cost":25}');
    await page.reload();
    await expect(note).toContainText("about $25 a month");
    await shot("support-notice");
    await expect(note.getByRole("link", { name: "Chip in" })).toHaveAttribute(
      "href",
      "https://github.com/sponsors/zontak-ai",
    );
  });

  await test.step("only on Month, not on other pages", async () => {
    await page.goto("/dashboard/invoices");
    await expect(page.getByRole("heading", { name: /Invoices/ }).first()).toBeVisible();
    await expect(note).toHaveCount(0);
    await page.goto("/dashboard/month");
    await expect(note).toBeVisible();
  });

  await test.step("'Not now' hides it, and it stays hidden after a reload", async () => {
    await note.getByRole("button", { name: "Not now" }).click();
    await expect(note).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Monthly calendar" })).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  await test.step("a different amount is a new note and shows again", async () => {
    set('{"on":true,"cost":60}');
    await page.reload();
    await expect(note).toContainText("about $60 a month");
  });

  await test.step("switched off again: gone", async () => {
    set('{"on":false,"cost":60}');
    await page.reload();
    await expect(page.getByRole("heading", { name: "Monthly calendar" })).toBeVisible();
    await expect(note).toHaveCount(0);
  });
});
