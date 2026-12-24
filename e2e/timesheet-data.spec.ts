import { anonymous, expect, seedFirstDay, test } from "./helpers";

/**
 * A client's agent reads a sign-off link as JSON and approves it with a JSON POST to the same address (issue 879). Only
 * a running app proves the proxy's rewrite, the POST body included; the rules of the data form are in
 * src/__tests__/timesheet-data-journey.test.ts.
 */
test("a client's agent reads the link as data and approves it, and everyone sees an agent did", async ({
  page,
  browser,
}, info) => {
  await seedFirstDay(page, { rate: 6000, minutes: [120, 60] });
  await page.goto("/dashboard/month?view=month"); // Export lives in the Month view's list
  const openSharePanel = async () => {
    await page.getByRole("button", { name: "Share & export" }).click();
    await page.getByRole("menuitem", { name: /Send to a client for sign-off/ }).click();
  };
  await openSharePanel();
  await page.getByRole("button", { name: "Make a link" }).click();
  const link = await page.getByLabel("Timesheet link").inputValue();

  const client = await anonymous(browser, info);
  const asJson = { accept: "application/json" };

  await test.step("the link answers with the hours as JSON, without money", async () => {
    const res = await client.request.get(link, { headers: asJson });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({
      total: 180,
      rows: [{ client: "Acme Studio", project: "General", minutes: [180], total: 180 }],
      notes: [{ note: "Logo concepts for the homepage" }],
      bill: null,
      approval: null,
    });
    expect(text).not.toMatch(/rate|amount|currency/i);
  });

  await test.step("one JSON POST approves it; a second is refused", async () => {
    const approve = () =>
      client.request.post(link, { headers: asJson, data: { onBehalfOf: "Kirk Test", note: "Matches our plan" } });
    const first = await approve();
    expect(first.status()).toBe(200);
    expect(await first.json()).toMatchObject({ approved: true, approval: { by: "agent", name: "Kirk Test" } });
    expect((await approve()).status()).toBe(409);
  });

  await test.step("the client's page, the freelancer's list and the Inbox log say an agent approved", async () => {
    const sheet = await client.newPage();
    await sheet.goto(link);
    await expect(sheet.getByText(/Approved by an agent on behalf of Kirk Test on/)).toBeVisible();
    await expect(sheet.getByText("Matches our plan")).toBeVisible();

    await page.reload();
    await openSharePanel();
    await expect(page.getByText("Approved by an agent on behalf of Kirk Test")).toBeVisible();

    await page.goto("/dashboard/inbox");
    const log = page.getByRole("region", { name: "What the agents did" });
    await expect(log.getByText(/An agent signed off ".+" on behalf of Kirk Test/)).toBeVisible();
  });
  await client.close();
});
