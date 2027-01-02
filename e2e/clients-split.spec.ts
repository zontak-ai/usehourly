import type { Locator, Page } from "@playwright/test";

import { addDays, toISODate } from "../src/lib/dates";
import { FEATURES } from "../src/lib/features";
import {
  clientRow,
  dayPanel,
  dayTotal,
  expect,
  gapAboveMenu,
  gotoClient,
  mainMenu,
  newUser,
  openEntryEdit,
  pickClient,
  refuse,
  seedFirstDay,
  setTheme,
  signUpByApi,
  startFreshAccount,
  test,
  trpc,
} from "./helpers";

// Clients as a split view with a bill bar (issue 238, design 3 variation B): the list groups the clients with time to
// bill first, each with its amount; the chosen client's profile has three calm figures, tabs, and a bill bar pinned to
// its foot with Make invoice while the client has time to bill. Each client has its own address; on a phone the list and
// the profile are two screens.

// The Time tab lists only the browser's current month and today() reads Node's real clock, so on the 1st every seeded
// day fell in last month. This file fixes both the page clock and the seed days to the same mid-month day.
const MID_MONTH = new Date(2026, 2, 18, 12, 0);
const PINNED_TODAY = toISODate(MID_MONTH);

/** A local YYYY-MM-DD some days before the pinned day. */
const daysAgo = (n: number) => addDays(PINNED_TODAY, -n);
/** "Oct 9", with the year when it is not this year (as the page writes it). */
const short = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const sameYear = y === MID_MONTH.getFullYear();
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(new Date(y, m - 1, d));
};

/** Three clients: Fable Labs (5:30 to bill at $95), Northwind Studio (1:00 at $100), Quiet Co (a project, no time). */
async function seed(page: Page) {
  await signUpByApi(page);
  const ids: Record<string, string> = {};
  const plan = [
    {
      name: "Fable Labs",
      project: "Mobile app",
      rate: 9500,
      entries: [
        [14, 180],
        [1, 150],
      ],
    },
    { name: "Northwind Studio", project: "Website", rate: 10_000, entries: [[3, 60]] },
    { name: "Quiet Co", project: "Admin", rate: 5000, entries: [] },
  ] as const;
  for (const c of plan) {
    const client = await trpc<{ id: string }>(page, "clients.create", { name: c.name });
    ids[c.name] = client.id;
    const project = await trpc<{ id: string }>(page, "project.create", {
      clientId: client.id,
      name: c.project,
      hourlyRate: c.rate,
    });
    for (const [ago, minutes] of c.entries) {
      await trpc(page, "entry.create", { projectId: project.id, date: daysAgo(ago), minutes, note: "" });
    }
  }
  return ids;
}

const listGroup = (page: Page, name: "To bill" | "All billed up") =>
  page.getByRole("list", { name: new RegExp(`^${name} · \\d+$`) });

test("the list puts clients to bill first, and the profile's bill bar says how much and since when", async ({
  page,
}) => {
  const ids = await seed(page);
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  await page.clock.install({ time: MID_MONTH });
  await page.goto("/dashboard/clients");
  await expect(page.getByText("3 clients · $622.50 not invoiced yet")).toBeVisible();

  await test.step("To bill first, most money first, each with its amount; then All billed up", async () => {
    const toBill = listGroup(page, "To bill");
    await expect(toBill.getByRole("link")).toHaveCount(2);
    await expect(toBill.getByRole("link").nth(0)).toContainText("Fable Labs");
    await expect(toBill.getByRole("link").nth(0)).toContainText("$522.50");
    await expect(toBill.getByRole("link").nth(1)).toContainText("Northwind Studio");
    await expect(toBill.getByRole("link").nth(1)).toContainText("$100.00");
    const billed = listGroup(page, "All billed up");
    await expect(billed.getByRole("link")).toHaveCount(1);
    await expect(billed.getByRole("link").first()).toContainText("Quiet Co");
    await expect(billed.getByRole("link").first()).toContainText("No time yet");
  });

  if (phone) {
    await test.step("a phone shows the list alone, then the profile as its own screen", async () => {
      await expect(page.getByRole("region", { name: "Fable Labs" })).toBeHidden();
      await listGroup(page, "To bill")
        .getByRole("link", { name: /^Fable Labs/ })
        .click();
      await expect(page).toHaveURL(new RegExp(`/dashboard/clients/${ids["Fable Labs"]}$`));
      await expect(listGroup(page, "To bill")).toBeHidden();
    });
  }

  const fable = page.getByRole("region", { name: "Fable Labs" });
  await test.step("the top client's profile: figures, projects and the bill bar", async () => {
    await expect(fable.getByRole("heading", { name: "Fable Labs", level: 2 })).toBeVisible();
    await expect(fable).toContainText("usually $95.00/h");
    const figures = fable.getByTestId("client-figures");
    await expect(figures).toContainText("Not invoiced$522.50");
    await expect(figures).toContainText("All time5:30");
    await expect(fable.getByRole("tab", { name: "Projects · 1" })).toHaveAttribute("aria-selected", "true");
    await expect(fable.getByRole("button", { name: "Edit Mobile app" })).toBeVisible();

    const bar = fable.getByTestId("bill-bar");
    await expect(bar).toContainText("$522.50 not invoiced");
    await expect(bar).toContainText(
      `5:30 h from ${short(daysAgo(14))} to ${short(daysAgo(1))} · oldest day 14 days ago`,
    );
    const make = bar.getByRole("link", { name: "Make an invoice for Fable Labs" });
    await expect(make).toHaveText("Make invoice");
    await expect(make).toHaveAttribute("href", `/dashboard/invoices/new?client=${ids["Fable Labs"]}`);
    await expect(make).toHaveAttribute("data-variant", "primary"); // the page's one solid button
  });

  await test.step("the bill bar stays reachable on every tab", async () => {
    await fable.getByRole("tab", { name: "Time" }).click();
    await expect(fable.getByText("Mobile app").first()).toBeVisible();
    await expect(fable.getByTestId("bill-bar")).toBeVisible();
    await fable.getByRole("tab", { name: "Billing" }).click();
    await expect(page.getByRole("form", { name: "Billing details for Fable Labs" })).toBeVisible();
    // A form with its own Save is open, so Make invoice steps down to an outline (one solid button per screen).
    await expect(fable.getByRole("link", { name: "Make an invoice for Fable Labs" })).toHaveAttribute(
      "data-variant",
      "outline",
    );
  });

  if (phone) {
    await test.step("on a phone the bill bar sits above the bottom tab bar", async () => {
      await fable.getByRole("tab", { name: "Projects · 1" }).click();
      const bar = await fable.getByTestId("bill-bar").boundingBox();
      const tabs = await page.getByRole("navigation", { name: "Main pages" }).boundingBox();
      expect(bar && tabs && bar.y + bar.height <= tabs.y + 1).toBe(true);
      await page.getByRole("link", { name: "All clients" }).click();
      await expect(page).toHaveURL(/\/dashboard\/clients$/);
      await expect(listGroup(page, "All billed up")).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/dashboard/clients/${ids["Fable Labs"]}$`));
      await expect(fable.getByTestId("bill-bar")).toBeVisible();
      await page.goBack();
    });
  }

  await test.step("a billed-up client has no bill bar; its address opens it directly", async () => {
    await listGroup(page, "All billed up")
      .getByRole("link", { name: /^Quiet Co/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/clients/${ids["Quiet Co"]}$`));
    const quiet = page.getByRole("region", { name: "Quiet Co" });
    await expect(quiet.getByTestId("client-figures")).toContainText("Not invoiced$0.00");
    await expect(quiet.getByTestId("bill-bar")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: "Quiet Co" }).getByRole("heading", { level: 2 })).toHaveText(
      "Quiet Co",
    );
  });

  await test.step("Make invoice opens the builder on that client", async () => {
    await page.goto(`/dashboard/clients/${ids["Northwind Studio"]}`);
    const northwind = page.getByRole("region", { name: "Northwind Studio" });
    await expect(northwind.getByTestId("bill-bar")).toContainText("$100.00 not invoiced");
    await expect(northwind.getByTestId("bill-bar")).toContainText(
      `1:00 h on ${short(daysAgo(3))} · oldest day 3 days ago`,
    );
    await northwind.getByRole("link", { name: "Make an invoice for Northwind Studio" }).click();
    await expect(page).toHaveURL(/dashboard\/invoices\/new\?client=/);
    await page.getByRole("button", { name: "Change" }).click();
    await expect(page.getByLabel("Client")).toHaveValue(ids["Northwind Studio"]);
  });
});

test("a new client opens its own profile, which says how to start", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/clients");
  await page.getByRole("button", { name: "New client" }).click();
  await page.getByLabel("New client name").fill("Empty Co");
  await page.getByRole("button", { name: "Add client" }).click();
  await expect(page).toHaveURL(/\/dashboard\/clients\/[\w-]+$/);
  const empty = page.getByRole("region", { name: "Empty Co" });
  await expect(empty).toContainText("No projects yet. Use Add a project to start logging time for Empty Co.");
  await expect(empty.getByTestId("bill-bar")).toHaveCount(0);
  const add = empty.getByRole("button", { name: "Add a project for Empty Co" });
  await add.click();
  await expect(add).toHaveAttribute("aria-expanded", "true");
  await expect(empty.getByText("New project for Empty Co")).toBeVisible();
  await empty.getByRole("button", { name: "Cancel" }).first().click();
  await expect(add).toHaveAttribute("aria-expanded", "false");
});

/** The narrowest the list column may be on a wide screen (20rem). */
const WIDE_LIST_MIN = 320;

test("a long client name is shown in full in the list, on a wide screen and on a phone", async ({ page }) => {
  await signUpByApi(page);
  const name = "Harborview Property Management";
  const client = await trpc<{ id: string }>(page, "clients.create", { name });
  const project = await trpc<{ id: string }>(page, "project.create", {
    clientId: client.id,
    name: "Upkeep",
    hourlyRate: 12_000,
  });
  await trpc(page, "entry.create", { projectId: project.id, date: PINNED_TODAY, minutes: 150, note: "" });
  await page.clock.install({ time: MID_MONTH });

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard/clients");
    const title = clientRow(page, name).getByText(name, { exact: true });
    await expect(title).toBeVisible();
    const isWhole = await title.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    );
    expect(isWhole, `the name is cut at ${width} px`).toBe(true);
    if (width === 1440) {
      const list = await page.locator("[data-view] > div").first().boundingBox();
      expect(list?.width).toBeGreaterThanOrEqual(WIDE_LIST_MIN);
    }
    const sideways = await page.locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways, `scrolls sideways at ${width} px`).toBeLessThanOrEqual(0);
  }
});

/** The right edge of what the locator shows, in px; fails when it has no box. */
async function rightEdge(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no bounding box: ${locator}`);
  return box.x + box.width;
}

test("#1452: a long one-word client name wraps in every tab of its profile on a phone", async ({ page }) => {
  await signUpByApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const name = "W".repeat(80);
  await trpc(page, "clients.create", { name });
  await gotoClient(page, name);
  const profile = page.getByRole("region", { name, exact: true });

  for (const tab of ["Projects", "Time", "Invoices", "Billing"]) {
    await profile.getByRole("tab", { name: tab }).click();
    const sentence = profile.getByRole("tabpanel").locator("p").filter({ hasText: name });
    await expect(sentence).toBeVisible();
    const fits = await sentence.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits, `${tab}: the sentence runs out of its own box`).toBe(true);
    const edge = await rightEdge(profile);
    expect(await rightEdge(sentence), `${tab}: the sentence ends past the profile`).toBeLessThanOrEqual(edge);
    if (tab === "Billing") {
      const close = profile.getByRole("button", { name: "Close", exact: true });
      expect(await rightEdge(close), `${tab}: Close ends past the profile`).toBeLessThanOrEqual(edge);
    }
  }
});

/** A link of the app's own navigation: following it keeps the page and its cached figures. */
const mainLink = (page: Page, name: "Time" | "Invoices" | "Clients") =>
  page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name, exact: true });

/** A mark on the window, which a reload would lose. */
const markDocument = (page: Page) => page.evaluate(() => Object.assign(window, { sameDocument: true }));
const isSameDocument = (page: Page) => page.evaluate(() => "sameDocument" in window);

/** Adds a client through the form and returns the short message that says so. */
async function addClient(page: Page, name: string) {
  await page.getByRole("button", { name: "New client" }).click();
  await page.getByLabel("New client name").fill(name);
  await page.getByRole("button", { name: "Add client" }).click();
  return page.locator("[data-sonner-toast]").filter({ hasText: "Client added. Add its projects next." });
}

/** How far the message's bottom edge is from `expected` px above the bottom of the window. */
async function offBottomPlace(page: Page, message: Locator, expected: number) {
  const box = await message.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  return box ? Math.abs(height - (box.y + box.height) - expected) : Number.NaN;
}

test("on a phone a short message stands above the bottom menu, so a tab can be tapped", async ({ page, isPhone }) => {
  test.skip(!isPhone, "a wide screen has no bottom menu");
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme Studio");

  await test.step("at 390 px the message is above the menu and Time opens while it shows", async () => {
    await page.goto("/dashboard/clients");
    const message = await addClient(page, "Second Co");
    await expect.poll(() => gapAboveMenu(page, message)).toBeGreaterThanOrEqual(0);
    // A plain tap waits until a covered tab is free again, so the message must still be there and the tap be quick.
    await expect(message).toBeVisible();
    await mainLink(page, "Time").tap({ timeout: 1000 });
    await expect(page).toHaveURL(/\/dashboard\/month/);
  });

  await test.step("at 620 px, past sonner's own phone width, the menu is still at the bottom", async () => {
    await page.setViewportSize({ width: 620, height: 844 });
    await page.goto("/dashboard/clients");
    const message = await addClient(page, "Third Co");
    await expect.poll(() => gapAboveMenu(page, message)).toBeGreaterThanOrEqual(0);
  });

  await test.step("with a bottom safe area the menu and the message both move up", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard/clients");
    await expect(mainMenu(page)).toBeVisible();
    const before = await mainMenu(page).boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, right: 0, bottom: 34, left: 0 } });
    await page.goto("/dashboard/clients");
    await expect.poll(async () => (await mainMenu(page).boundingBox())?.y).toBeCloseTo((before?.y ?? 0) - 34, 0);
    const message = await addClient(page, "Fourth Co");
    await expect.poll(() => gapAboveMenu(page, message)).toBeGreaterThanOrEqual(0);
  });
});

test("on a wide screen a short message keeps its place at the bottom", async ({ page, isPhone }) => {
  test.skip(isPhone, "a phone places the message above its menu");
  await startFreshAccount(page, "Acme Studio");
  await page.goto("/dashboard/clients");
  const message = await addClient(page, "Second Co");
  await expect.poll(() => offBottomPlace(page, message, 24)).toBeLessThanOrEqual(1);
});

test("on a phone a page without the menu keeps a short message at the bottom", async ({ page, isPhone }) => {
  test.skip(!isPhone, "a wide screen has its own place for the message");
  await page.setViewportSize({ width: 390, height: 844 });
  await refuse(page, "account.register", "Sign-up is closed for a moment.");
  await page.goto("/auth/v2/register");
  await page.waitForLoadState("networkidle"); // before the page's script runs, the button would post the form itself
  const user = newUser();
  await page.getByLabel("Name", { exact: true }).fill(user.name);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();
  const message = page.locator("[data-sonner-toast]").filter({ hasText: "Sign-up is closed for a moment." });
  await expect.poll(() => offBottomPlace(page, message, 16)).toBeLessThanOrEqual(1);
});

test("a saved rate and then a changed entry show on Clients without a reload", async ({ page, isPhone }) => {
  await seedFirstDay(page, { rate: 0, minutes: [120] });
  await gotoClient(page, "Acme Studio");
  await markDocument(page);
  const profile = page.getByRole("region", { name: "Acme Studio", exact: true });
  const figures = profile.getByTestId("client-figures");
  await expect(figures).toContainText("Not invoiced2:00with no rate");
  await expect(figures).toContainText("This month2:00");

  await test.step("a saved rate: the card and the list show the money", async () => {
    const setRate = profile.getByRole("button", { name: "Set a rate for General" });
    await setRate.click();
    await page.getByLabel("Rate per hour").fill("60");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(figures).toContainText("Not invoiced$120.00");
    await expect(figures).not.toContainText("no rate");
    await expect(setRate).toHaveCount(0);
    if (isPhone) await page.getByRole("link", { name: "All clients" }).click();
    await expect(clientRow(page, "Acme Studio")).toContainText("$120.00");
    await expect(clientRow(page, "Acme Studio")).not.toContainText("no rate");
  });

  await test.step("a changed entry: the list and the card follow", async () => {
    await mainLink(page, "Time").click();
    const card = await openEntryEdit(dayPanel(page));
    await card.getByLabel("Time", { exact: true }).fill("2:30");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dayTotal(page)).toContainText("2:30");

    await mainLink(page, "Clients").click();
    await expect(clientRow(page, "Acme Studio")).toContainText("$150.00");
    await expect(clientRow(page, "Acme Studio")).toContainText("2:30 this month");
    await pickClient(page, "Acme Studio");
    await expect(figures).toContainText("Not invoiced$150.00");
    await expect(figures).toContainText("This month2:30");
  });

  expect(await isSameDocument(page)).toBe(true);
});

/** Money only, money and hours without a rate, only such hours, and only time on a project that is not billable. */
async function seedRates(page: Page) {
  await signUpByApi(page);
  const plan = [
    { name: "Money Co", projects: [{ name: "Site", hourlyRate: 10_000, billable: true, minutes: 60 }] },
    {
      name: "Both Co",
      projects: [
        { name: "Build", hourlyRate: 20_000, billable: true, minutes: 60 },
        { name: "Extras", hourlyRate: 0, billable: true, minutes: 120 },
      ],
    },
    { name: "Hours Co", projects: [{ name: "Design", hourlyRate: 0, billable: true, minutes: 120 }] },
    { name: "Internal Co", projects: [{ name: "Admin", hourlyRate: 0, billable: false, minutes: 60 }] },
  ];
  for (const c of plan) {
    const client = await trpc<{ id: string }>(page, "clients.create", { name: c.name });
    for (const { minutes, ...fields } of c.projects) {
      const project = await trpc<{ id: string }>(page, "project.create", { clientId: client.id, ...fields });
      await trpc(page, "entry.create", { projectId: project.id, date: PINNED_TODAY, minutes, note: "" });
    }
  }
}

test("hours without a rate stand under To bill, and the list and the profile say so", async ({
  page,
  isPhone,
  audit,
  shot,
}) => {
  await seedRates(page);
  await page.clock.install({ time: MID_MONTH });
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/dashboard/clients");
  await expect(page.getByText("4 clients · $300.00 not invoiced yet")).toBeVisible();

  await test.step("money first, then only hours; a project that is not billable waits for nothing", async () => {
    const toBill = listGroup(page, "To bill").getByRole("link");
    await expect(toBill).toHaveCount(3);
    await expect(toBill.nth(0)).toContainText("Both Co");
    await expect(toBill.nth(0)).toContainText("$200.00+ 2:00 no rate");
    await expect(toBill.nth(1)).toContainText("Money Co");
    await expect(toBill.nth(1)).toContainText("$100.00");
    await expect(toBill.nth(1)).not.toContainText("no rate");
    await expect(toBill.nth(2)).toContainText("Hours Co");
    await expect(toBill.nth(2)).toContainText("2:00no rate");
    const billed = listGroup(page, "All billed up").getByRole("link");
    await expect(billed).toHaveCount(1);
    await expect(billed.first()).toContainText("Internal Co");
    await expect(billed.first()).not.toContainText("no rate");
  });

  const profiles = [
    { name: "Hours Co", project: "Design", figure: "Not invoiced2:00with no rate" },
    { name: "Both Co", project: "Extras", figure: "Not invoiced$200.00+ 2:00 with no rate" },
  ];
  for (const theme of ["light", "dark"] as const) {
    await page.goto("/dashboard/clients");
    await expect(listGroup(page, "To bill")).toBeVisible();
    await setTheme(page, theme);
    await audit(`Clients with hours without a rate, ${theme}`);
    await shot(`clients-no-rate-${theme}`);
    for (const { name, project, figure } of profiles) {
      await pickClient(page, name);
      const profile = page.getByRole("region", { name, exact: true });
      await expect(profile.getByTestId("client-figures")).toContainText(figure);
      await expect(profile.getByRole("button", { name: `Set a rate for ${project}` })).toBeVisible();
      await audit(`${name}, ${theme}`);
      await shot(`${name.replace(" ", "-").toLowerCase()}-${theme}`);
    }
  }
});

test("a lower rate reorders the list and the card stays on the same client", async ({ page, isPhone }) => {
  test.skip(isPhone, "a phone shows no client until one is picked");
  await seed(page);
  await page.clock.install({ time: MID_MONTH });
  await page.goto("/dashboard/clients");
  const fable = page.getByRole("region", { name: "Fable Labs" });
  await expect(fable.getByTestId("client-figures")).toContainText("Not invoiced$522.50");

  await fable.getByRole("button", { name: "Edit Mobile app" }).click();
  await page.getByLabel("Rate per hour").fill("10");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const first = listGroup(page, "To bill").getByRole("link").first();
  await expect(first).toContainText("Northwind Studio");
  await expect(first).toContainText("$100.00");
  await expect(fable.getByTestId("client-figures")).toContainText("Not invoiced$55.00");
});

test("a rate saved under the New invoice warning shows on Clients without a reload", async ({ page }) => {
  test.skip(!FEATURES.budgets, "Project budgets are hidden in this release (src/lib/features.ts)");
  const { projectId } = await seedFirstDay(page, { rate: 0, minutes: [120] });
  await trpc(page, "project.update", {
    id: projectId,
    budgetAmount: 100_000,
    budgetUnit: "dollars",
    budgetPeriod: "month",
  });
  await gotoClient(page, "Acme Studio");
  await expect(page.getByText("Budget: $0 of $1,000 this month · 0%")).toBeVisible();
  await markDocument(page);

  await mainLink(page, "Invoices").click();
  await page.getByRole("link", { name: "New invoice" }).first().click();
  const rate = page.getByLabel("Rate per hour for General");
  await rate.fill("60");
  await page.getByRole("button", { name: "Save the rate for General" }).click();
  await expect(rate).toHaveCount(0); // the row goes once the rate is saved

  await mainLink(page, "Clients").click(); // the warnings link to Clients too
  await pickClient(page, "Acme Studio");
  await expect(page.getByText("Budget: $120 of $1,000 this month · 12%")).toBeVisible();
  await expect(page.getByTestId("client-figures")).toContainText("Not invoiced$120.00");
  expect(await isSameDocument(page)).toBe(true);
});

// Nightly phone failures (issue 481): specs that opened /dashboard/clients and clicked "Edit General" straight away waited
// 20 s on a phone, where that address is the list screen and a client's profile is a second screen.
test("on a phone /dashboard/clients is the list screen: a client's Edit button shows once the client is picked", async ({
  page,
  isPhone,
}) => {
  await startFreshAccount(page, "Acme Studio");
  await page.goto("/dashboard/clients");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit General", exact: true });
  if (isPhone) {
    await expect(page.locator('[data-view="list"]')).toBeVisible();
    await expect(edit).toHaveCount(0); // the profile is on its own screen: a spec must pick the client first
  }
  await gotoClient(page, "Acme Studio");
  await expect(edit).toBeVisible();
});

test("an unknown or archived client's address says so and points to the archive", async ({ page }) => {
  await seed(page);
  await page.goto("/dashboard/clients/not-a-client");
  await expect(page.getByText("This client is not on your list.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Archived clients and projects" })).toBeVisible();
});
