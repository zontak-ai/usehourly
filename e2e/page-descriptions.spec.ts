import type { Locator, Page } from "@playwright/test";

import {
  boxOf,
  expect,
  expectHeaderFits,
  firstClient,
  invoiceTodayByApi,
  logTimeWithToken,
  PHONE_SIZES,
  signUpByApi,
  signUpReady,
  test,
  today,
  trpc,
} from "./helpers";

/**
 * Issue 167: a page's one-line description shows on a phone only when it carries information. The empty Clients page's
 * sentence ("Your clients and the projects you log time on…") took two lines on a phone and said nothing the page
 * did not; once there is a client, the count line ("1 client") is information and shows everywhere.
 *
 * Issue 1330: on a phone a shown description has its own row under the title and buttons, over the header's full width.
 */
test("the empty Clients sentence stays off a phone, and the count line shows on every screen", async ({
  page,
  isMobile,
}) => {
  await signUpByApi(page);
  await page.goto("/dashboard/clients");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  const header = page.getByRole("heading", { name: "Clients", level: 1 }).locator("xpath=ancestor::header[1]");
  const sentence = header.getByText(/the projects you log time on/);

  await test.step("no clients: the sentence shows on a computer only", async () => {
    if (isMobile) await expect(sentence).toBeHidden();
    else await expect(sentence).toBeVisible();
  });

  await test.step("one client: the count line shows on a phone too", async () => {
    const made = await page.request.post("/api/trpc/clients.create", { data: { name: "Acme Studio" } });
    expect(made.ok(), `clients.create answered ${made.status()}`).toBe(true);
    await page.reload();
    await expect(header.getByText(/^1 client/)).toBeVisible();
    await expect(sentence).toHaveCount(0);
  });
});

/** The page's header band: the one that holds the page title. */
const pageHeader = (page: Page) => page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });

/** The pages that show a description beside a button, with the header button each one has. */
const DESCRIBED_PAGES = [
  {
    path: "/dashboard/clients",
    text: "4 clients · $310.92 not invoiced yet",
    button: (header: Locator) => header.getByRole("button", { name: "New client" }),
  },
  {
    path: "/dashboard/clients/archived",
    text: /^Clients and projects you archived/,
    button: (header: Locator) => header.getByRole("link", { name: "Clients" }),
  },
  {
    path: "/dashboard/inbox",
    text: /waiting · 1 draft$/,
    button: (header: Locator) => header.getByRole("button", { name: "Approve all" }),
  },
];

/**
 * One account with something to say on Clients (four clients, money not invoiced yet), Archived and Inbox (one draft),
 * and one saved invoice.
 */
async function seedDescribedPages(page: Page) {
  await signUpReady(page);
  const { id: invoiceId } = await invoiceTodayByApi(page, "INV-1", 31_092);
  const projectId = (await firstClient(page)).projects[0].id;
  for (const name of ["Acme Studio", "Beta Labs", "Gamma Works"]) await trpc(page, "clients.create", { name });
  await trpc(page, "entry.create", { projectId, date: today(), minutes: 60, note: "" });
  const { token } = await trpc<{ token: string }>(page, "account.createApiToken", {
    name: "Claude",
    access: "write",
    expires: "never",
  });
  await logTimeWithToken(page, { token, project: "Shared Co / General", date: today(), minutes: 60 });
  return { invoiceId, projectId };
}

/** The description is one row under the title and buttons, as wide as the header's content. */
async function expectOwnRow(page: Page, { path, text, button }: (typeof DESCRIBED_PAGES)[number]) {
  await page.goto(path);
  const header = pageHeader(page);
  const description = header.locator("p");
  await expect(description).toHaveText(text);
  await expect(description).toBeVisible();
  await expect(button(header)).toBeVisible();
  const contentWidth = await header.evaluate((el) => {
    const style = getComputedStyle(el);
    return el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
  });
  const [titleBox, buttonBox, descriptionBox] = await Promise.all([
    boxOf(header.getByRole("heading", { level: 1 })),
    boxOf(button(header)),
    boxOf(description),
  ]);
  expect(Math.abs(descriptionBox.width - contentWidth), `description width on ${path}`).toBeLessThanOrEqual(2);
  expect(descriptionBox.y, `description below the button on ${path}`).toBeGreaterThanOrEqual(
    buttonBox.y + buttonBox.height,
  );
  const offTitleLine = Math.abs(buttonBox.y + buttonBox.height / 2 - (titleBox.y + titleBox.height / 2));
  expect(offTitleLine, `button on the title's line on ${path}`).toBeLessThan(16);
}

test("on a phone a page's description has its own row, and every page's header fits", async ({ page, shot }) => {
  test.slow(); // every page that uses the shared header, on two screens
  const { invoiceId, projectId } = await seedDescribedPages(page);

  for (const size of PHONE_SIZES) {
    await test.step(`${size.width} px: the description is under the title and buttons`, async () => {
      await page.setViewportSize(size);
      for (const described of DESCRIBED_PAGES) await expectOwnRow(page, described);
      await page.goto("/dashboard/clients");
      const line = pageHeader(page).locator("p");
      await expect(line).toHaveText(DESCRIBED_PAGES[0].text);
      const lineHeight = await line.evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight));
      expect((await boxOf(line)).height, "the Clients line is one line").toBeLessThan(lineHeight * 1.5);
    });
  }

  await test.step("640 px: the description is still beside the buttons", async () => {
    await page.setViewportSize({ width: 640, height: 800 });
    await page.goto("/dashboard/clients");
    const header = pageHeader(page);
    const line = header.locator("p");
    await expect(line).toHaveText(DESCRIBED_PAGES[0].text);
    const [lineBox, buttonBox] = await Promise.all([
      boxOf(line),
      boxOf(header.getByRole("button", { name: "New client" })),
    ]);
    expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(buttonBox.x);
  });

  const pages = [
    ["inbox", "/dashboard/inbox"],
    ["month", "/dashboard/month"],
    ["month-project", `/dashboard/month?project=${projectId}`],
    ["invoices", "/dashboard/invoices"],
    ["invoice-full", `/dashboard/invoices/${invoiceId}?full=1`],
    ["invoice-new", "/dashboard/invoices/new"],
    ["clients", "/dashboard/clients"],
    ["archived", "/dashboard/clients/archived"],
    ["totals", "/dashboard/report"],
    ["tax-year", "/dashboard/report?period=tax"],
    ["agents", "/dashboard/agents"],
    ["account", "/dashboard/account"],
  ] as const;
  for (const size of PHONE_SIZES) {
    await test.step(`${size.width} px: no page's header is cut`, async () => {
      await page.setViewportSize(size);
      for (const [name, path] of pages) {
        await page.goto(path);
        await page.waitForLoadState("networkidle"); // a header's buttons come with the page's data
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectHeaderFits(pageHeader(page), size.width);
        if (size.width === 390) await shot(name);
      }
    });
  }
});
