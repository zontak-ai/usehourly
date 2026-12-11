// Logs a plausible morning on TODAY in the sample-data demo through the real Log time form in the Month day panel, so
// the Month picture shows today with a full timesheet: the demo has no entries today.
const ENTRIES = [
  ["1h30", "Sprint planning and estimates for the checkout redesign"],
  ["2h", "Built the new mobile menu and fixed the focus order"],
  ["45m", "Client call: reviewed the invoice layout"],
];

export async function fillToday(page, base) {
  await page.goto(`${base}/dashboard/month`);
  await page.waitForLoadState("networkidle");
  const projects = page.getByRole("radio");
  for (const [i, [time, note]] of ENTRIES.entries()) {
    if ((await projects.count()) > i) await projects.nth(i).click();
    await page.getByLabel("Time to add").fill(time);
    await page.getByLabel("Description").fill(note);
    await page.getByRole("button", { name: /^Log time/ }).click();
    await page.getByText(note).first().waitFor();
  }
  // The rows above show before the server confirms them: wait for every save to finish before the caller navigates.
  await page.waitForLoadState("networkidle");
  await page.reload();
  for (const [, note] of ENTRIES) await page.getByText(note).first().waitFor();
}

/** Scrolls the window until the day's Log time form sits just below the phone's sticky header. Returns nothing. */
export async function showDayForm(page) {
  const HEADER_CLEARANCE_PX = 160;
  await page
    .getByLabel("Time to add")
    .evaluate((el, top) => window.scrollBy(0, el.getBoundingClientRect().top - top), HEADER_CLEARANCE_PX);
  await page.waitForTimeout(300);
}
