import AxeBuilder from "@axe-core/playwright";
import {
  type Browser,
  type BrowserContext,
  test as base,
  type Download,
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import JSZip from "jszip";

import { TIMER_LOCK_MS } from "../src/components/timer-panel";
import { buildDemoData } from "../src/lib/demo";
import { watchBrowserProblems } from "./browser-problems";
import { runSql } from "./local-db";
import { today as localToday } from "./today";
import { mkdirSync, readFileSync } from "node:fs";

export const PASSWORD = "E2e-Test-Password-2026";
export const MAIL = process.env.E2E_MAIL_URL ?? "http://127.0.0.1:8899";

/** Waits out the press lock on the timer's buttons (Start, Stop and the choices after Stop), so the next press counts. */
export const pastTimerLock = (page: Page) => page.waitForTimeout(TIMER_LOCK_MS + 100); // the lock is a ref in the timer: nothing on the page shows it

/**
 * Opens an entry card's edit form (its one visible button, "Edit") and returns the card, so the form's fields and its
 * Delete button can be used. `scope` is the card (or the page, for its first card).
 */
export async function openEntryEdit(scope: Page | Locator): Promise<Locator> {
  const page = "context" in scope ? scope : scope.page();
  const button = scope.getByRole("button", { name: "Edit", exact: true }).first();
  // A card the server has not confirmed yet is replaced when it is; a form opened before that would close under us.
  await expect(button.locator("xpath=ancestor::li[1]")).not.toHaveAttribute("aria-busy", "true");
  await button.click();
  // The open card is found by its pressed Edit button: a card filtered by its note stops matching once the note is in a
  // text box (a field's value is not text on the page).
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true, expanded: true }) })
    .last();
  await expect(card.getByLabel("Day", { exact: true })).toBeVisible();
  return card;
}

/**
 * Runs one of an entry card's rarer actions, which live in its edit form: Delete (the red button at the foot of the form,
 * which asks to confirm: the caller confirms) or moving it to another day (the form's "Day" field, then Save).
 */
export async function entryAction(scope: Page | Locator, action: "Delete"): Promise<void>;
export async function entryAction(scope: Page | Locator, action: "Move", date: string): Promise<void>;
export async function entryAction(scope: Page | Locator, action: "Delete" | "Move", date?: string) {
  const card = await openEntryEdit(scope);
  if (action === "Delete") {
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    return;
  }
  await card.getByLabel("Day", { exact: true }).fill(date ?? "");
  await card.getByRole("button", { name: "Save", exact: true }).click();
}

/** How long `hold(page, procedure, SLOW)` keeps a server answer back: seconds past the spinner delay, so no race. */
export const SLOW = 4000;

/**
 * Holds every call to one tRPC procedure (e.g. "entry.create") back before it goes on to the server: for `ms`, or, with
 * no `ms`, until the test calls `release()` (a gate, so no wall time decides the test). `arrived` settles when the first
 * call reaches the hold; `hasArrived()` says the same without waiting, for a poll. Then the call falls back to a route
 * set earlier for it (a `refuse`, for a slow refusal) or, with none, goes to the server.
 */
export async function hold(page: Page, procedure: string, ms?: number) {
  return holdRoute(page, `**/api/trpc/${procedure}*`, ms);
}

/** The gate behind `hold`, for any requests matching `url` (a glob, as `page.route` takes it): a page's own scripts too. */
export async function holdRoute(page: Page, url: string, ms?: number) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrive!: () => void;
  let hasArrived = false;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(url, async (route) => {
    hasArrived = true;
    arrive();
    await (ms === undefined ? released : new Promise((r) => setTimeout(r, ms)));
    await route.fallback();
  });
  return { arrived, hasArrived: () => hasArrived, release };
}

/**
 * Polls `read` with the page's clock paused, running only the timers that are due now (0 ms: React Query's notices,
 * tRPC's batch) before each read, so the page's own clock never moves. For a page whose next step may start a moment
 * later than the test's last action: a slow runner then only makes the poll take longer, never moves the page's time.
 */
export function pollPausedClock<T>(page: Page, read: () => T | Promise<T>) {
  return expect.poll(async () => {
    await page.clock.runFor(0);
    return read();
  });
}

/**
 * Watches the page from its first load for an element matching `selector`, so one shown for a single frame is still
 * seen (a look at one moment would miss it). Call before the first `goto`; `seen()` says whether it was ever there.
 */
export async function watchForElement(page: Page, selector: string) {
  await page.addInitScript((watched) => {
    const flag = { seen: false };
    (window as unknown as { e2eSeen: Record<string, typeof flag> }).e2eSeen ??= {};
    (window as unknown as { e2eSeen: Record<string, typeof flag> }).e2eSeen[watched] = flag;
    const look = () => {
      if (document.querySelector(watched)) flag.seen = true;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  }, selector);
  return {
    seen: () =>
      page.evaluate(
        (watched) =>
          (window as unknown as { e2eSeen: Record<string, { seen: boolean }> }).e2eSeen[watched]?.seen === true,
        selector,
      ),
  };
}

/**
 * Makes one tRPC procedure refuse with `message` (all calls, or only the next `times`): a 200 carrying an error answer,
 * the way the app handles a refusal, so the browser does not log a failed request.
 */
export async function refuse(page: Page, procedure: string, message: string, times?: number) {
  await page.route(
    `**/api/trpc/${procedure}*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ error: { message, code: -32600, data: { code: "BAD_REQUEST", httpStatus: 400 } } }]),
      }),
    times ? { times } : undefined,
  );
}

/**
 * Refuses every batch whose address matches `url`, until the returned function is called. Every call of the batch is
 * refused with a 200, so the browser logs no failed request.
 */
export async function refuseBatchesWith(page: Page, url: RegExp) {
  await page.route(url, (route) => {
    const calls = new URL(route.request().url()).pathname.split(",").length;
    const refusal = {
      error: { message: "No.", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
    };
    return route.fulfill({ status: 200, json: Array.from({ length: calls }, () => refusal) });
  });
  return () => page.unroute(url);
}

export const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A throwaway account. Every address starts with "e2e-" so teardown can find and delete them all. */
export const newUser = () => ({ name: "Sam Freelancer", email: `e2e-${stamp()}@example.test`, password: PASSWORD });
/**
 * A new account, ready for the first-run question, signed in and standing on Today. The account is made and signed in
 * through the same two calls the pages make (the sign-up procedure and the sign-in), not by clicking through the form: a
 * click-through costs about three seconds and 34 test files do it. The real sign-up PAGE is covered once, by the
 * first-day journey's first part (e2e/first-day-1-start.spec.ts) and by e2e/public.spec.ts.
 */
export async function signUpByApi(page: Page) {
  const user = newUser();
  const made = await page.request.post("/api/trpc/account.register", {
    data: { name: user.name, email: user.email, password: user.password },
  });
  expect(made.ok(), `sign-up call answered ${made.status()}`).toBe(true);
  await signInByApi(page, user);
  return user;
}

/** Signs an existing account in with its password, through the same calls the sign-in page makes. */
export async function signInByApi(page: Page, user: { email: string; password: string }) {
  const { csrfToken } = (await (await page.request.get("/api/auth/csrf")).json()) as { csrfToken: string };
  const signedIn = await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: user.email, password: user.password, json: "true" },
  });
  expect(signedIn.ok(), `sign-in call answered ${signedIn.status()}`).toBe(true);
}

/** Where the "shared-account" project (e2e/shared-account.setup.ts) saves the signed-in state of the run's one shared account. */
export const SHARED_STATE = "e2e/.auth/shared.json";

/**
 * Signs every test in this file in as the run's one shared account (issue 340) instead of making a new account each.
 * Call it once at the top of a spec file whose tests only read data they made themselves, named with `stamp()`: no
 * first-run question, no settings, no sign-out, no counts of all clients, projects, entries or invoices (CLAUDE.md lists
 * the rules). Against an existing site (E2E_BASE_URL) there is no shared account: each test signs up its own, as before.
 */
export function withSharedAccount() {
  if (process.env.E2E_BASE_URL) test.beforeEach(({ page }) => signUpReady(page));
  else test.use({ storageState: SHARED_STATE });
}

/** A new account with the first-run question answered through the API (a client and its first project), as the page does. */
export async function signUpReady(page: Page) {
  const user = await signUpByApi(page);
  const client = await trpc<{ id: string }>(page, "clients.create", { name: "Shared Co" });
  await trpc(page, "project.create", { clientId: client.id, name: "General", hourlyRate: 0 });
  return user;
}

/**
 * Signs a new account up and answers the first-run question, ending on Month with today's day panel and its add form
 * ready (Today's page until issue 676).
 */
export async function startFreshAccount(page: Page, clientName = "Offline Co") {
  const user = await signUpByApi(page);
  await page.goto("/dashboard/month");
  await expect(page).toHaveURL(/dashboard\/month/);
  await page.getByLabel("Your first client").fill(clientName);
  await page.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByLabel("Time to add")).toBeVisible();
  return user;
}

/**
 * Makes the invoice New invoice describes, the way a person does (2026-11-06): Preview invoice, wait for "Check your
 * invoice", then Save and download PDF. Returns the PDF download. Fails with a clear message when the review step never
 * shows (the preview was refused: its toast says why).
 */
export async function makeInvoice(page: Page): Promise<Download> {
  await page.getByRole("button", { name: "Preview invoice" }).click();
  return saveReviewedInvoice(page);
}

/** The invoices the signed-in account has saved (newest first), read from the server. */
export async function savedInvoices(page: Page) {
  const res = await page.request.get("/api/trpc/invoice.list");
  expect(res.ok(), `invoice.list answered ${res.status()}`).toBe(true);
  type Row = { number: string; total_cents: number; total_minutes: number };
  return ((await res.json()) as { result: { data: Row[] } }).result.data;
}

/** The second half of `makeInvoice`, for a preview opened another way (the running-timer choice). */
export async function saveReviewedInvoice(page: Page): Promise<Download> {
  await expect(
    page.getByRole("heading", { name: "Check your invoice" }),
    "the invoice review step never showed",
  ).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save and download PDF" }).click(),
  ]);
  return download;
}

/** Switches the page to light or dark the way the sun/moon switch does (the `dark` class on <html>). */
export async function setTheme(page: Page, mode: "light" | "dark") {
  await page.evaluate((m) => document.documentElement.classList.toggle("dark", m === "dark"), mode);
  await page.waitForTimeout(150); // the colour change after the theme switch fires no event to wait for
}

/** Calls one tRPC procedure as the signed-in account (setup through the API) and returns its answer. */
export async function trpc<T>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(`/api/trpc/${path}`, { data });
  expect(res.ok(), `${path} answered ${res.status()}`).toBe(true);
  return ((await res.json()) as { result: { data: T } }).result.data;
}

/** Calls one MCP tool the way an AI assistant does, with an access token, not the signed-in session; returns its answer. */
export async function callToolWithToken(
  page: Page,
  { token, name, args }: { token: string; name: string; args: Record<string, unknown> },
) {
  const res = await page.request.post("/api/mcp", {
    headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
  });
  const body = (await res.json()) as { result?: { isError?: boolean; structuredContent?: Record<string, unknown> } };
  expect(res.ok() && body.result?.isError !== true, `${name} answered ${res.status()}`).toBe(true);
  return body.result?.structuredContent;
}

/** Logs time the way an AI assistant does: the MCP `log_time` tool. */
export async function logTimeWithToken(
  page: Page,
  {
    token,
    ...entry
  }: { token: string; project: string; date: string; minutes: number; note?: string; proof?: string[] },
) {
  await callToolWithToken(page, { token, name: "log_time", args: entry });
}

/**
 * The state a later part of the first-day journey starts from: a fresh account working for Acme Studio, its project
 * General at `rate` (cents an hour; 0 leaves it without a rate) and one entry today per item of `minutes`. The first
 * entry says "Logo concepts for the homepage", as the journey's first entry does. Go to a page after it: the one open does not show the seeded entries yet.
 */
export async function seedFirstDay(page: Page, { rate, minutes }: { rate: number; minutes: number[] }) {
  const user = await startFreshAccount(page, "Acme Studio");
  const projectId = (await firstClient(page)).projects[0].id;
  if (rate) await trpc(page, "project.update", { id: projectId, hourlyRate: rate, billable: true });
  // "Today" in the browser's own time zone, where the app works it out (UTC can already be tomorrow).
  const date = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  for (const [i, m] of minutes.entries()) {
    await trpc(page, "entry.create", {
      projectId,
      date,
      minutes: m,
      note: i === 0 ? "Logo concepts for the homepage" : "",
    });
  }
  return { user, projectId, date };
}

/**
 * Opens the landing page and starts the sample-data demo, ending on the dashboard. The button only works once the page's
 * script has loaded, which on a slow machine (a cold CI machine compiling the page) can take a while: a click
 * before that does nothing. So wait for the page to settle, and click again if nothing happened.
 */
export async function startDemo(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const button = page.getByRole("button", { name: /try the demo/i }).first();
  await expect(async () => {
    await button.click();
    await expect(page).toHaveURL(/dashboard/, { timeout: 20_000 });
  }).toPass({ timeout: 90_000, intervals: [1000] });
}

/** Adds projects to the signed-in account's first client through the API (the picker shows "More…" from six projects). */
export async function addProjects(page: Page, names: string[]) {
  const { id: clientId } = await firstClient(page);
  for (const name of names) {
    const made = await page.request.post("/api/trpc/project.create", {
      data: { clientId, name, hourlyRate: 5000 },
    });
    expect(made.ok(), `project.create answered ${made.status()}`).toBe(true);
  }
}

/** The signed-in account's first client (as clients.list lists them), with its projects. */
export async function firstClient(page: Page): Promise<{ id: string; projects: { id: string }[] }> {
  const listed = await page.request.get("/api/trpc/clients.list");
  expect(listed.ok(), `clients.list answered ${listed.status()}`).toBe(true);
  const clients = ((await listed.json()) as { result: { data: { id: string; projects: { id: string }[] }[] } }).result
    .data;
  return clients[0];
}

/**
 * Adds `count` 30-minute entries without a note on `date` (YYYY-MM-DD), on the first client's first project, through
 * the API. Go to a page after it: the one open does not show them yet.
 */
export async function addEntries(page: Page, date: string, count: number) {
  const projectId = (await firstClient(page)).projects[0].id;
  for (let i = 0; i < count; i++) await trpc(page, "entry.create", { projectId, date, minutes: 30, note: "" });
}

/**
 * Makes one invoice for the signed-in account's first client through the API: its first project billable at `rate`
 * (cents an hour), a 60-minute entry today on it, then `invoice.create` for today under `number`. Returns the new id.
 */
export async function invoiceTodayByApi(page: Page, number: string, rate = 10_000): Promise<{ id: string }> {
  return invoiceDayByApi(page, { number, rate, date: localToday() });
}

/** `invoiceTodayByApi` for any day: the entry, the invoiced period and the issue date are all `date` (YYYY-MM-DD). */
async function invoiceDayByApi(
  page: Page,
  { number, rate, date }: { number: string; rate: number; date: string },
): Promise<{ id: string }> {
  const client = await firstClient(page);
  const projectId = client.projects[0].id;
  await trpc(page, "project.update", { id: projectId, hourlyRate: rate, billable: true });
  await trpc(page, "entry.create", { projectId, date, minutes: 60, note: "Export check" });
  return trpc(page, "invoice.create", { clientId: client.id, from: date, to: date, number, issueDate: date });
}

/**
 * The browser days the year report's seeded tests run on (issue 1438): in January the demo's 35 days lie in two years,
 * so no year of the demo is right on every day.
 */
export const YEAR_REPORT_CLOCK_DAYS = ["2027-01-01", "2027-01-04", "2027-01-15", "2027-07-01"] as const;

/**
 * A new account whose only activity is one hour on 2025-06-10, invoiced and paid that day, and a browser clock set to
 * 10:00 on `clockDay`. Open a page after it, with `?year=2025`.
 */
export async function seedPaidDayOf2025(page: Page, clockDay: string) {
  await signUpReady(page);
  const date = "2025-06-10";
  const { id } = await invoiceDayByApi(page, { number: "INV-2025-001", rate: 10_000, date });
  await trpc(page, "invoice.markPaid", { id, paidDate: date });
  await page.clock.install({ time: new Date(`${clockDay}T10:00:00`) });
}

export const clientEmail = () => `e2e-client-${stamp()}@example.test`;
/** The first VISIBLE element showing exactly this text (the same time often also appears in hidden menus). */
export const seen = (scope: Page, text: string) =>
  scope.getByText(text, { exact: true }).locator("visible=true").first();
/** The top bar of a signed-in page: the header that holds the menu's tabs. */
export const topBar = (page: Page) =>
  page.locator("header").filter({ has: page.getByRole("navigation", { name: "Main pages" }) });

/** The month Month's calendar shows: the name between its ‹ › arrows (the page title says "Monthly calendar"). */
export const shownMonth = (page: Page) =>
  page.getByRole("button", { name: "Previous month" }).locator("xpath=following-sibling::*[1]");

/** Month's day panel: the one region named after a day ("Wednesday, March 18"); the grid's region is "Calendar". */
export const dayPanel = (page: Page) =>
  page.getByRole("region", { name: /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \w+ \d+$/ });

/** The open day's entry rows on Month (the panel also holds other lists, like the calendar card's). */
export const dayEntries = (page: Page) => dayPanel(page).locator("li[data-entry-id]");

/** The open day's total on Month ("Total 2:00", beside the day's name); absent while the day has no time. */
export const dayTotal = (page: Page) => dayPanel(page).getByText(/^Total\s*\d+:\d\d$/);
/** The open day's entry count under its name in Month's day panel ("1 entry", "2 entries"). */
export const dayCount = (page: Page) => dayPanel(page).getByText(/^\d+ entr(y|ies)$/);

/** A day cell of Month's grid, by its date (YYYY-MM-DD). Its name starts with the date and the day's hours. */
export const monthCell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });

export { today } from "./today";

/** Run SQL against the local database (only for setup a user cannot do, like making an account a few days old). */
export function sql(statement: string) {
  runSql(statement);
}

/**
 * Copies one of the signed-in account's invoices `count` times (numbers INV-2099-001 up, same dates, snapshot and
 * search text) straight into the local database, after startDemo and before page.goto. The demo quota is not checked:
 * this is setup only. With `clientName`, the copied invoice is one of that client's. Returns the account's id.
 */
export async function copyInvoices(
  page: Page,
  count: number,
  { clientName }: { clientName?: string } = {},
): Promise<string> {
  // This test's own account (not "the newest sample account", which another test running at the same time may have made).
  const session = (await (await page.request.get("/api/auth/session")).json()) as { user?: { id?: string } };
  const userId = session.user?.id ?? "";
  expect(userId).toMatch(/^[0-9a-f-]{20,}$/);
  const ofClient = clientName === undefined ? "" : ` AND client_name = '${clientName.replace(/'/g, "''")}'`;
  sql(
    `WITH RECURSIVE n(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ${Math.floor(count)})
    INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, due_date, paid_date, period_from,
    period_to, total_minutes, total_cents, currency, notes, snapshot, search_text, summary, remind_overdue, reminders_sent, created_at)
    SELECT lower(hex(randomblob(16))), i.user_id, i.client_id, i.client_name, 'INV-2099-' || printf('%03d', n.n), i.issue_date,
      i.due_date, i.paid_date, i.period_from, i.period_to, i.total_minutes, i.total_cents, i.currency, i.notes, i.snapshot,
      i.search_text, i.summary, 0, 0, i.created_at
    FROM (SELECT * FROM invoices WHERE user_id = '${userId}'${ofClient} LIMIT 1) i,
      n`.replace(/\s+/g, " "),
  );
  return userId;
}

/**
 * Gives the account's invoice numbered `from` the number `to` and the issue date `issueDate`, in its list fields, its
 * search text and its frozen snapshot (setup only, after copyInvoices: e.g. to make one copy the oldest invoice).
 */
export function renumberCopy(userId: string, { from, to, issueDate }: { from: string; to: string; issueDate: string }) {
  sql(
    `UPDATE invoices SET number = '${to}', issue_date = '${issueDate}',
      search_text = '${to.toLowerCase()} ' || search_text,
      snapshot = json_set(snapshot, '$.number', '${to}', '$.issueDate', '${issueDate}')
    WHERE user_id = '${userId}' AND number = '${from}'`.replace(/\s+/g, " "),
  );
}

export type Mail = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  reply_to?: string;
  headers?: Record<string, string>;
};

/** Forgets one address's messages (never everyone's: specs run side by side and share the mailbox). */
export const clearMail = (address: string) =>
  fetch(`${MAIL}/__emails?to=${encodeURIComponent(address)}`, { method: "DELETE" });

/** Every message the mock mailbox holds right now (all specs' mail: filter it by something only your test owns). */
export const allMail = async () => (await (await fetch(`${MAIL}/__emails`)).json()) as Mail[];

/** The newest message that `match` accepts, waiting a few seconds for it; `what` names it in the failure. */
export async function mailWhere(match: (m: Mail) => boolean, what: string): Promise<Mail> {
  const until = Date.now() + 15_000;
  for (;;) {
    const hit = [...(await allMail())].reverse().find(match);
    if (hit) return hit;
    if (Date.now() >= until) break;
    await new Promise((r) => setTimeout(r, 100)); // the mailbox is another process: asking it again is the only way to see new mail
  }
  throw new Error(`No email ${what} arrived.`);
}

/** The newest message to `address` (optionally with a subject matching `subject`), waiting a few seconds for it. */
export const mailTo = (address: string, subject?: RegExp): Promise<Mail> =>
  mailWhere(
    (m) => m.to === address && (!subject || subject.test(m.subject)),
    `to ${address}${subject ? ` matching ${subject}` : ""}`,
  );

/** The first link in a message that contains `part`, e.g. "/verify-email?token=". */
export function linkIn(text: string, part: string): string {
  const m = new RegExp(`https?://[^\\s"'<>]*${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\s"'<>]*`).exec(text);
  if (!m) throw new Error(`No link containing ${part} in the message.`);
  return m[0];
}

/** A browser session with no cookies, shaped like the project's device (desktop or phone): a client opening a link. */
export async function anonymous(browser: Browser, info: TestInfo): Promise<BrowserContext> {
  const u = info.project.use;
  return browser.newContext({
    baseURL: u.baseURL,
    viewport: u.viewport,
    userAgent: u.userAgent,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    deviceScaleFactor: u.deviceScaleFactor,
  });
}

/** The two phone screens a layout is checked on. */
export const PHONE_SIZES = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
] as const;

/** The box of an element that must be on the page. */
export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("the element is not on the page");
  return box;
}

/** The app's own menu: the bar at the bottom of a phone, the tabs along the top of a wide screen. */
export const mainMenu = (page: Page) => page.getByRole("navigation", { name: "Main pages" });

/** How far the message's bottom edge is above the menu's top edge, in px; below 0 the two overlap. */
export async function gapAboveMenu(page: Page, message: Locator) {
  const [box, menu] = await Promise.all([message.boundingBox(), mainMenu(page).boundingBox()]);
  return box && menu ? menu.y - (box.y + box.height) : Number.NaN;
}

/**
 * Every visible link and button in `header` is inside a screen `width` pixels wide, and the page does not scroll
 * sideways. Each control is measured because a frame that clips sideways overflow (Help's) hides a cut one from the
 * page's width. Compare with the width the test set: a phone browser can widen `window.innerWidth` to fit overflow.
 */
export async function expectHeaderFits(header: Locator, width: number) {
  const cut = await header
    .locator("a, button")
    .locator("visible=true")
    .evaluateAll(
      (controls, screenWidth) =>
        controls
          .filter((el) => el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > screenWidth)
          .map((el) => el.getAttribute("aria-label") ?? el.textContent),
      width,
    );
  expect(cut, `header controls cut by a ${width} px screen`).toEqual([]);
  expect(await header.page().evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

/**
 * Checks every page should pass, whatever it is for. These are the things found by eye in a first-day walkthrough:
 * a button with no name (an icon a screen reader cannot read), a form that would put its fields in the address bar,
 * a page that scrolls sideways, and (on a phone) controls too small to tap.
 */
export async function auditPage(page: Page, label: string, isPhone: boolean) {
  // After a client-side navigation a built app sets the new page's title a moment after its content shows; give it
  // that moment, so "page has no title" means the page really has none (still none after it: the check below reports it).
  await page.waitForFunction(() => document.title.trim() !== "", undefined, { timeout: 5_000 }).catch(() => undefined);
  const { problems, advice } = await page.evaluate((phone) => {
    const out: string[] = [];
    const tips: string[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return (
        r.width > 0 &&
        r.height > 0 &&
        s.visibility !== "hidden" &&
        s.display !== "none" &&
        !el.closest("[aria-hidden='true'], [hidden], nextjs-portal")
      );
    };
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute("aria-label")?.trim();
      if (aria) return aria;
      const by = el.getAttribute("aria-labelledby");
      if (by) {
        const t = by
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim();
        if (t) return t;
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
        const labels = el.labels
          ? [...el.labels]
              .map((l) => l.textContent ?? "")
              .join(" ")
              .trim()
          : "";
        if (labels) return labels;
        if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button")) return el.value.trim();
        return el.getAttribute("title")?.trim() ?? "";
      }
      const own = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return own || (el.getAttribute("title")?.trim() ?? "");
    };
    const snippet = (el: Element) => el.outerHTML.replace(/\s+/g, " ").slice(0, 110);

    for (const el of document.querySelectorAll(
      "button, a[href], [role='button'], input:not([type='hidden']), select, textarea",
    )) {
      if (!visible(el)) continue;
      const name = nameOf(el);
      if (!name) out.push(`no accessible name: ${snippet(el)}`);
      if (phone) {
        let r = el.getBoundingClientRect();
        // A checkbox or radio inside a label is tapped through the label; a 1px control is visually hidden on purpose.
        const wrap =
          el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")
            ? el.closest("label")
            : null;
        if (wrap) r = wrap.getBoundingClientRect();
        // A link in the middle of a sentence is exempt (WCAG 2.5.8): skip it when its paragraph has more text than the link.
        const sentence =
          el instanceof HTMLAnchorElement &&
          el.parentElement?.matches("p, li") &&
          (el.parentElement.textContent ?? "").length > (el.textContent ?? "").length + 15;
        if (!sentence && r.width > 2 && r.height > 2 && (r.width < 24 || r.height < 24)) {
          tips.push(
            `small tap target ${Math.round(r.width)}x${Math.round(r.height)}px (24px is the minimum): ${name || snippet(el)}`,
          );
        }
      }
    }
    for (const f of document.querySelectorAll("form")) {
      if ((f.getAttribute("method") ?? "get").toLowerCase() !== "post")
        out.push(`form without method=post: ${snippet(f)}`);
    }
    for (const i of document.querySelectorAll("img:not([alt])")) out.push(`image without alt text: ${snippet(i)}`);
    const wide = document.documentElement.scrollWidth;
    if (wide > window.innerWidth + 1)
      out.push(`scrolls sideways: the page is ${wide}px wide in a ${window.innerWidth}px window`);
    // A card (bordered, rounded box) may sit on the page or inside one card, never inside a card inside a card.
    // Buttons, fields, tabs and links are not cards, and dialogs render outside the page so they start again.
    const notCards = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "A", "OPTION", "LABEL", "SUMMARY"]);
    const isCard = (el: Element) => {
      const role = el.getAttribute("role");
      if (notCards.has(el.tagName) || (role && ["tab", "radio", "button"].includes(role))) return false;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return (
        Number.parseFloat(s.borderTopWidth) > 0 &&
        Number.parseFloat(s.borderTopLeftRadius) >= 8 &&
        r.width > 120 &&
        r.height > 36
      );
    };
    const cards = [...document.body.querySelectorAll("*")].filter(isCard);
    const cardSet = new Set(cards);
    for (const card of cards) {
      let depth = 1;
      for (let p = card.parentElement; p; p = p.parentElement) if (cardSet.has(p)) depth++;
      if (depth > 2) out.push(`card nested ${depth} deep (max 2): ${snippet(card)}`);
    }
    // Every card on a page has a tinted header band, like its neighbours (docs/ui-spec.md "Surfaces"). A card that has a
    // heading but no band is the loose-cards kind of inconsistency; a deliberate exception says so with data-headerless.
    const body = document.querySelector("h1")?.closest("div.mx-auto")?.children[1];
    for (const el of body ? [...body.children] : []) {
      if (!cardSet.has(el) || el.hasAttribute("data-headerless") || !el.querySelector("h2, h3")) continue;
      const head = el.firstElementChild;
      const bandColour = head ? getComputedStyle(head).backgroundColor : "";
      const cardColour = getComputedStyle(el).backgroundColor;
      if (!head || bandColour === "rgba(0, 0, 0, 0)" || bandColour === cardColour) {
        out.push(
          `a card with a heading but no tinted header band (add one, or data-headerless with a reason): ${snippet(el)}`,
        );
      }
    }
    // One solid (primary) button per screen: it is the one main action. Dialogs are closed when a page is checked.
    const solid = [...document.querySelectorAll('[data-variant="primary"]')].filter(
      (b) => (b as HTMLElement).offsetParent,
    );
    if (solid.length > 1)
      out.push(`${solid.length} solid buttons (expected at most 1): ${solid.map(snippet).join(" | ")}`);
    if (!document.title.trim()) out.push("page has no title");
    const h1s = document.querySelectorAll("h1").length;
    if (h1s !== 1) out.push(`${h1s} top-level headings (expected exactly 1)`);
    return { problems: out, advice: tips };
  }, isPhone);
  // Advice does not fail a run; it is kept with the report so a review (or the site-test skill) can read it.
  for (const tip of advice) test.info().annotations.push({ type: `advice: ${label}`, description: tip });
  expect.soft(problems, `page checks: ${label}`).toEqual([]);
}

type Fixtures = {
  /** Save a full-page screenshot, numbered, under e2e/report/screens/<device>/. */
  shot: (name: string) => Promise<void>;
  /** Run the standard checks on the current page. */
  audit: (label: string) => Promise<void>;
  /** Run the accessibility scanner (axe); only "critical" findings fail, the rest are attached to the report. */
  a11y: (label: string) => Promise<void>;
  isPhone: boolean;
};

export const test = base.extend<Fixtures>({
  // The app starts with the navigation down the left on a wide screen; most journeys were written against the tab strip
  // along the top, so they start with that saved choice. `left-nav.spec.ts` removes it to test the real default.
  context: async ({ context, baseURL }, use) => {
    if (baseURL) await context.addCookies([{ name: "nav_position", value: "top", url: baseURL }]);
    await use(context);
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires the destructuring pattern even when no fixture is used
  isPhone: async ({}, use, testInfo) => use(testInfo.project.name === "phone"),
  page: async ({ page }, use) => {
    const problems = watchBrowserProblems(page);
    await use(page);
    expect.soft(await problems(), "errors in the browser").toEqual([]);
  },
  shot: async ({ page }, use, testInfo) => {
    let n = 0;
    const slug = testInfo.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
    await use(async (name) => {
      n++;
      const dir = `e2e/report/screens/${testInfo.project.name}`;
      mkdirSync(dir, { recursive: true });
      // caret: "initial" because hiding carets (the default) edits input styles and can cause a false hydration warning.
      await page.screenshot({
        path: `${dir}/${slug}-${String(n).padStart(2, "0")}-${name}.png`,
        fullPage: true,
        caret: "initial",
      });
    });
  },
  audit: async ({ page, isPhone }, use) => use((label) => auditPage(page, label, isPhone)),
  a11y: async ({ page }, use, testInfo) =>
    use(async (label) => {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const summary = results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        count: v.nodes.length,
      }));
      await testInfo.attach(`a11y-${label}`, {
        body: JSON.stringify(summary, null, 2),
        contentType: "application/json",
      });
      expect
        .soft(
          results.violations.filter((v) => v.impact === "critical").map((v) => `${v.id}: ${v.help}`),
          `critical accessibility problems: ${label}`,
        )
        .toEqual([]);
    }),
});

export { expect };

/** A client's row (link) in the Clients list: the visible one, since a split view can render the list twice. */
export function clientRow(page: Page, name: string) {
  return page
    .locator('a[href^="/dashboard/clients/"]')
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("visible=true")
    .first();
}

/**
 * Opens the Clients page on one client's profile (issue 238): the page is a split view, and on a phone the list and
 * the profile are two screens, so the client is picked from the list.
 */
export async function gotoClient(page: Page, name: string) {
  await page.goto("/dashboard/clients");
  await pickClient(page, name);
}

/**
 * Picks another client on the open Clients page without reloading it (the page keeps its cached data): on a phone it
 * first goes back to the list with "All clients". Waits for the client's profile.
 */
export async function pickClient(page: Page, name: string) {
  const back = page.getByRole("link", { name: "All clients" });
  if (await back.isVisible()) await back.click();
  await clientRow(page, name).click();
  await expect(page.getByRole("region", { name, exact: true }).getByRole("heading", { level: 2 })).toHaveText(name);
}

/** The rows of the Invoices list (the split view's left side, 2026-10-24); each row is a link to its invoice. */
export const invoiceRows = (page: Page) =>
  page.getByRole("region", { name: "Your invoices" }).getByTestId("invoice-row");

/**
 * Opens one invoice from the Invoices list (the page must be open): a row, or the nth row (default the first). On a
 * phone that is the invoice's own screen. Returns its number and its region (header, actions, panels, preview).
 */
export async function openInvoice(page: Page, which: Locator | number = 0) {
  const row = typeof which === "number" ? invoiceRows(page).nth(which) : which;
  const number = (await row.getAttribute("data-number")) ?? "";
  expect(number).toMatch(/^INV-/);
  await row.getByRole("link").click();
  await expect(page).toHaveURL(/\/dashboard\/invoices\/[^/]+$/);
  const detail = page.getByRole("region", { name: `Invoice ${number}`, exact: true });
  await expect(detail.getByRole("heading", { level: 2, name: number, exact: true })).toBeVisible();
  return { number, detail };
}

/** Opens a ··· menu by its button's name (for example "More actions for Acme Studio") and picks one item. */
export async function menuAction(page: Page, button: string, item: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/**
 * The Month page for the month that holds the most sample (demo) entries: this month or the one before. The sample is
 * built from the visitor's day (`buildDemoData`, the 35 days up to yesterday), so this asks the same function. A fixed
 * "before the 15th" rule failed on days whose random sample left 9 entries in the half month (2026-11-16).
 */
export function fullDemoMonth(day = localToday()) {
  const thisMonth = day.slice(0, 7);
  const [year, month] = thisMonth.split("-").map(Number);
  const before = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  const entries = buildDemoData(day).entries;
  const count = (m: string) => entries.filter((e) => e.date.startsWith(m)).length;
  return `/dashboard/month?month=${count(before) > count(thisMonth) ? before : thisMonth}`;
}

/** Shows Month's full list of entries ("All entries this month"): the "Month" view of the Day | Month switch. */
export async function openAllEntries(page: Page) {
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByRole("region", { name: "All entries this month" })).toBeVisible();
}

/**
 * Clicks "Download everything" inside `scope` and checks the zip the way a person would find it: named
 * usehourly-export-<date>.zip, holding the README, the all-time workbook and the CSV of every entry. Returns that CSV.
 * The zip code loads on the click (issue 425), so this also proves the lazy load works.
 */
export async function downloadEverything(page: Page, scope: Locator): Promise<string> {
  const zip = await downloadEverythingZip(page, scope);
  return (await zip.file("all-entries.csv")?.async("string")) ?? "";
}

/** The same click and checks as `downloadEverything`, returning the whole zip (to read invoices.csv, for example). */
export async function downloadEverythingZip(page: Page, scope: Locator): Promise<JSZip> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    scope.getByRole("button", { name: "Download everything" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`usehourly-export-${localToday()}.zip`);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["README.txt", "all-time.xlsx", "all-entries.csv"]));
  return zip;
}
