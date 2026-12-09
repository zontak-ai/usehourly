import { expect, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month's week column counts the whole Monday–Sunday week (days of the neighbouring month too), and a missed working
 * day (Today's rule) is named "no hours". March 2026 with a fixed browser date, so nothing depends on the real today.
 */
test("the week total counts the Feb days of the first row, and only missed working days say 'no hours'", async ({
  page,
}) => {
  await startFreshAccount(page, "Acme");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { projects: { id: string }[] }[] } }).result.data;
  const projectId = clients[0].projects[0].id;
  await trpc(page, "entry.create", { projectId, date: "2026-02-27", minutes: 90, note: "Friday in February" });
  await trpc(page, "entry.create", { projectId, date: "2026-03-01", minutes: 120, note: "Sunday in March" });

  await page.clock.setFixedTime(new Date("2026-03-18T12:00:00"));
  await page.goto("/dashboard/month?month=2026-03");

  const calendar = page.getByRole("region", { name: "Calendar" });
  await expect(calendar).toContainText("Week of Feb 23: 3:30");

  const cell = (date: string) => calendar.getByRole("button", { name: new RegExp(`^${date}: `) });
  await expect(cell("2026-03-03")).toHaveAttribute("aria-label", /no hours/);
  for (const date of ["2026-03-07", "2026-03-18", "2026-03-19"]) {
    await expect(cell(date)).not.toHaveAttribute("aria-label", /no hours/);
  }
});
