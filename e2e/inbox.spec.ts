import type { Locator, Page } from "@playwright/test";

import { addDays } from "../src/lib/dates";
import { QUERY_CACHE_KEY } from "../src/lib/offline-cache";
import {
  boxOf,
  callToolWithToken,
  dayEntries,
  expect,
  firstClient,
  hold,
  logTimeWithToken,
  makeInvoice,
  refuseBatchesWith,
  savedInvoices,
  setTheme,
  signUpByApi,
  signUpReady,
  test,
  today,
  trpc,
} from "./helpers";

/**
 * Inbox: an assistant's drafts by day with their proof, approved or rejected one by one or several at once. Four drafts
 * over two days, logged through the MCP endpoint with a drafts-only token, as an assistant does. What an approval
 * confirms when an assistant writes at the same moment is in src/__tests__/inbox-journey.test.ts. An assistant's
 * questions show above the drafts; their rules are in src/__tests__/agent-questions-journey.test.ts. The log "What the
 * agents did" shows under "This week"; its rules are in src/__tests__/agent-log-journey.test.ts.
 */

const PROJECT = "Shared Co / General";
const THUMB_PX = 44;
/** The least space between a button's text and its edge, above and below. */
const MIN_TEXT_GAP_PX = 8;

const makeWriteToken = (page: Page) =>
  trpc<{ token: string }>(page, "account.createApiToken", { name: "Claude", access: "write", expires: "never" });

async function seedDrafts(page: Page) {
  await signUpReady(page);
  const { token } = await makeWriteToken(page);
  const log = (date: string, minutes: number, note: string, proof?: string[]) =>
    logTimeWithToken(page, { token, project: PROJECT, date, minutes, note, proof });
  const newest = today();
  const before = addDays(newest, -1);
  await log(before, 120, "Checkout page");
  await log(before, 15, "Standup");
  await log(newest, 60, "Login fix", ["PR 12 merged", "CI green"]);
  await log(newest, 30, "Code review");
  return { log, newest, token };
}

const lines = (page: Page) => page.locator("li[data-draft-id]");
const agentLog = (page: Page) => page.getByRole("region", { name: "What the agents did" });
const logLines = (page: Page) => agentLog(page).getByRole("listitem");
const approve = (page: Page, time: string) =>
  page.getByRole("button", { name: `Approve ${PROJECT} ${time}`, exact: true });
const edit = (page: Page, time: string) => page.getByRole("button", { name: `Edit ${PROJECT} ${time}`, exact: true });
const announced = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const waiting = (page: Page) =>
  page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: /^Inbox/ });
/**
 * For the next page loads, sends each repeat of a refused read in a request of its own. React Query repeats each read on
 * its own timer, and on a slow machine the repeats leave in separate requests; this makes that happen on every run.
 */
const sendRetriesApart = (page: Page) =>
  page.addInitScript(
    ({ firstRetryDelayMs, gapMs }) => {
      const realSetTimeout = window.setTimeout.bind(window);
      let retryTimers = 0;
      Object.assign(window, {
        setTimeout: (handler: TimerHandler, delayMs?: number, ...args: unknown[]) => {
          const sentMs = delayMs === firstRetryDelayMs ? delayMs + gapMs * retryTimers++ : delayMs;
          return realSetTimeout(handler, sentMs, ...args);
        },
      });
    },
    // React Query waits 1000 ms before its first retry.
    { firstRetryDelayMs: 1000, gapMs: 200 },
  );

test("an account with a connected agent lands on Inbox, at sign-in too; one without, on Time", async ({ page }) => {
  const user = await signUpReady(page);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/month$/);

  await makeWriteToken(page);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/inbox$/);

  await page.context().clearCookies();
  await page.goto("/auth/v2/login");
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page
    .getByRole("button", { name: /log in|sign in/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/dashboard\/inbox$/);
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
});

test("the full journey: an agent drafts, Time marks it, the person approves, the invoice has only approved time", async ({
  page,
}) => {
  await signUpReady(page);
  const projectId = (await firstClient(page)).projects[0].id;
  await trpc(page, "project.update", { id: projectId, hourlyRate: 10_000, billable: true });
  const date = today();
  await trpc(page, "entry.create", { projectId, date, minutes: 60, note: "Typed by hand" });
  const { token } = await makeWriteToken(page);
  await logTimeWithToken(page, { token, project: PROJECT, date, minutes: 120, note: "Checkout page" });
  await logTimeWithToken(page, { token, project: PROJECT, date, minutes: 30, note: "Still waiting" });

  await page.goto("/dashboard/month");
  const row = (note: string) => dayEntries(page).filter({ hasText: note });
  const mark = (note: string) => row(note).getByRole("link", { name: "Draft: check it in the Inbox" });
  await expect(dayEntries(page)).toHaveCount(3);
  await expect(mark("Checkout page")).toBeVisible();
  await expect(mark("Still waiting")).toBeVisible();
  await expect(mark("Typed by hand")).toHaveCount(0);

  await mark("Checkout page").click();
  await expect(page).toHaveURL(/\/dashboard\/inbox$/);
  await approve(page, "2:00").click();
  await expect(lines(page)).toHaveCount(1);

  await page.goto("/dashboard/month");
  await expect(row("Checkout page")).toBeVisible();
  await expect(mark("Checkout page")).toHaveCount(0);
  await expect(mark("Still waiting")).toBeVisible();

  await page.goto("/dashboard/invoices/new");
  // The live card counts approved time only, and the draft that still waits is named under it (issue 1339).
  await expect(page.getByRole("row").filter({ hasText: "Total" })).toContainText("$300.00");
  await expect(page.getByText("0:30 waiting for your approval is not included.")).toBeVisible();
  await expect(page.getByRole("link", { name: "0:30 waiting for your approval" })).toHaveAttribute(
    "href",
    "/dashboard/inbox",
  );
  await makeInvoice(page);
  await expect
    .poll(async () => (await savedInvoices(page)).map((i) => [i.total_minutes, i.total_cents]))
    .toEqual([[180, 30_000]]);
});

test("This month is one number on Time, Clients and Totals, with the drafts waiting beside it", async ({
  page,
  audit,
}) => {
  await signUpReady(page);
  const projectId = (await firstClient(page)).projects[0].id;
  await trpc(page, "project.update", { id: projectId, hourlyRate: 10_000, billable: true });
  const date = today();
  await trpc(page, "entry.create", { projectId, date, minutes: 60, note: "Typed by hand" });
  const { token } = await makeWriteToken(page);
  await logTimeWithToken(page, { token, project: PROJECT, date, minutes: 120, note: "Checkout page" });
  await logTimeWithToken(page, { token, project: PROJECT, date, minutes: 30, note: "Still waiting" });
  await page.setViewportSize({ width: 390, height: 844 });

  const goTo = (name: string) =>
    page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name, exact: true }).click();
  const strip = page.getByRole("region", { name: "Month totals" });
  const card = page.getByRole("region", { name: "This month", exact: true });
  const client = page.getByTestId("client-figures");
  const totals = page.getByRole("region", { name: "Totals for this month" });
  /** Starting on Time, reads the four figures, moving with the menu links only. */
  const readAll = async ({ hours, words, drafts }: { hours: string; words: string; drafts: string }) => {
    await expect(strip).toContainText(`This month ${hours}${drafts}`);
    await expect(card).toContainText(`This month${words} of `);
    await expect(card).toContainText(drafts);
    await audit(`Time with drafts waiting, ${hours}`);
    await goTo("Clients");
    await page
      .getByTestId(/^clients-group-/)
      .getByRole("link", { name: /Shared Co/ })
      .click();
    await expect(client).toContainText(`This month${hours}${drafts}`);
    await audit(`Clients with drafts waiting, ${hours}`);
    await goTo("Totals");
    await expect(totals).toContainText(`Hours${hours}${drafts}`);
  };

  await page.goto("/dashboard/month");
  await readAll({ hours: "1:00", words: "1 h", drafts: "+ 2:30 waiting" });

  await totals.getByRole("link", { name: "+ 2:30 waiting" }).click();
  await expect(page).toHaveURL(/\/dashboard\/inbox$/);
  await approve(page, "2:00").click();
  await expect(lines(page)).toHaveCount(1);

  await goTo("Time");
  await readAll({ hours: "3:00", words: "3 h", drafts: "+ 0:30 waiting" });
});

test("four drafts over two days: the layout fits, light and dark, and Approve all empties the list", async ({
  page,
  isPhone,
  audit,
  a11y,
  shot,
}) => {
  const { log, newest } = await seedDrafts(page);
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/dashboard/inbox");

  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect(page.getByText("3:45 waiting · 4 drafts")).toBeVisible();
  await expect(lines(page)).toHaveCount(4);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 4 waiting");
  const days = page.getByRole("region").filter({ has: lines(page) });
  await expect(days).toHaveCount(2);
  await expect(days.first()).toContainText("Login fix");
  await expect(days.last()).toContainText("Checkout page");
  await expect(lines(page).filter({ hasText: "Login fix" }).getByRole("list", { name: "Proof" })).toContainText(
    "PR 12 merged",
  );
  const week = page.getByRole("region", { name: "This week" });
  await expect(week).toContainText("Confirmed");
  await expect(logLines(page)).toHaveCount(4);
  await expect(logLines(page).filter({ hasText: "Claude drafted 2:00 for Shared Co" })).toContainText("Today");
  const [logBox, weekBox, lastDay] = [await boxOf(agentLog(page)), await boxOf(week), await boxOf(days.last())];
  expect(logBox.y).toBeGreaterThanOrEqual(weekBox.y + weekBox.height);
  if (isPhone) expect(weekBox.y).toBeGreaterThanOrEqual(lastDay.y + lastDay.height);
  else expect(logBox.x).toBeGreaterThanOrEqual(lastDay.x + lastDay.width);

  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`Inbox, ${theme}`);
    await a11y(`inbox-${theme}`);
    await shot(`inbox-${theme}`);
    await edit(page, "1:00").click();
    await expect(page.getByRole("button", { name: "Save and approve" })).toBeVisible();
    await audit(`Inbox with the edit form open, ${theme}`);
    if (isPhone) {
      for (const button of await page.locator("[data-draft-id] button").all()) {
        expect((await button.boundingBox())?.height ?? 0, await button.innerText()).toBeGreaterThanOrEqual(THUMB_PX);
      }
    }
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const cut = await page
    .locator("nav[aria-label='Main pages'] a, li[data-draft-id] button")
    .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  expect(cut, "words cut off").toEqual([]);

  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
  await expect(announced(page, "Approved 4 drafts.")).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox");
  await audit("Inbox, empty");

  // The approvals show at once. Three more drafts make 11 events, one more than a page.
  await expect(logLines(page)).toHaveCount(8);
  await expect(logLines(page).filter({ hasText: "You approved 1:00 for Shared Co" })).toHaveCount(1);
  for (const minutes of [5, 10, 20]) await log(newest, minutes, "Later");
  await page.reload();
  await expect(logLines(page)).toHaveCount(10);
  await expect(logLines(page).first()).toContainText("Claude drafted 0:20 for Shared Co");
  const more = agentLog(page).getByRole("button", { name: "Show more" });
  await more.click();
  await expect(logLines(page)).toHaveCount(11);
  await expect(logLines(page).last()).toContainText("Claude drafted 2:00 for Shared Co");
  await expect(more).toHaveCount(0);
});

/** What makes a box look like a card: its fill, corners, edge and shadow. */
const surfaceOf = (card: Locator) =>
  card.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      backgroundColor: style.backgroundColor,
      borderRadius: style.borderRadius,
      borderTopWidth: style.borderTopWidth,
      borderTopStyle: style.borderTopStyle,
      borderTopColor: style.borderTopColor,
      boxShadow: style.boxShadow,
    };
  });

test("the empty-state card has the surface of the cards beside it, on every page that shows one", async ({
  page,
  isPhone,
  audit,
  shot,
}) => {
  await signUpByApi(page);
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  // Each card is found as the parent of its title, or of its sentence where there is no title.
  const cardAround = (text: string | RegExp) => page.getByText(text, { exact: true }).locator("xpath=..");
  const otherPages = [
    { path: "/dashboard/invoices", text: "No invoices yet." },
    { path: "/dashboard/invoices/new", text: "Add a client and project first, then log some time to invoice." },
    { path: "/dashboard/report?period=tax", text: /^No time logged or invoices issued in \d{4}\.$/ },
    { path: "/dashboard/report", text: "No hours to show for this month yet." },
  ];

  for (const theme of ["light", "dark"] as const) {
    await page.goto("/dashboard/inbox");
    const week = page.getByRole("region", { name: "This week" });
    const card = cardAround("Nothing is waiting");
    await expect(week).toBeVisible();
    await expect(card).toBeVisible();
    await setTheme(page, theme);
    const weekSurface = await surfaceOf(week);
    expect(await surfaceOf(card), `Inbox, ${theme}`).toEqual(weekSurface);

    const tile = card.locator(":scope > span[aria-hidden]");
    expect((await surfaceOf(tile)).backgroundColor, `icon tile, ${theme}`).not.toBe(weekSurface.backgroundColor);
    if (!isPhone) {
      expect(await boxOf(tile)).toMatchObject({ width: 48, height: 48 });
      expect(await boxOf(tile.locator("svg"))).toMatchObject({ width: 24, height: 24 });
    }
    await audit(`Inbox with nothing waiting, ${theme}`);
    await shot(`inbox-nothing-waiting-${theme}`);

    for (const { path, text } of otherPages) {
      await page.goto(path);
      await expect(cardAround(text)).toBeVisible();
      await setTheme(page, theme);
      expect(await surfaceOf(cardAround(text)), `${path}, ${theme}`).toEqual(weekSurface);
    }
  }
});

test("the reason field: it fits, light and dark; one line, a day and all are rejected, and the agent reads why", async ({
  page,
  isPhone,
  audit,
  a11y,
  shot,
}) => {
  const { log, newest, token } = await seedDrafts(page);
  await log(addDays(newest, -2), 25, "Planning");
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/dashboard/inbox");
  await expect(lines(page)).toHaveCount(5);
  const reason = page.getByLabel("Reason (optional)");
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const reject = (time: string) => page.getByRole("button", { name: `Reject ${PROJECT} ${time}`, exact: true });
  const checkThumbs = async () => {
    if (!isPhone) return;
    for (const button of await page.getByRole("button", { name: /Reject|Cancel|Save and/ }).all()) {
      expect((await button.boundingBox())?.height ?? 0, await button.innerText()).toBeGreaterThanOrEqual(THUMB_PX);
    }
  };

  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await reject("1:00").click();
    await expect(reason).toBeVisible();
    await expect(cancel).toBeFocused();
    await expect(page.getByRole("button", { name: "Approve all" })).toBeDisabled();
    await checkThumbs();
    await audit(`Inbox with the question before a rejection, ${theme}`);
    await a11y(`inbox-reject-${theme}`);
    await shot(`inbox-reject-${theme}`);
    await page.keyboard.press("Escape");
    await expect(reject("1:00")).toBeFocused();

    await edit(page, "1:00").click();
    await expect(reason).toBeVisible();
    await checkThumbs();
    await audit(`Inbox with the reason in the edit form, ${theme}`);
    await a11y(`inbox-edit-reason-${theme}`);
    await shot(`inbox-edit-reason-${theme}`);
    await cancel.click();
  }

  const html = '<b>not</b> my work <img src=x onerror="document.title=1">';
  await reject("1:00").click();
  await reason.fill(html);
  await page.getByRole("button", { name: "Reject draft", exact: true }).click();
  await expect(lines(page)).toHaveCount(4);
  await expect(announced(page, `Rejected ${PROJECT} 1:00.`)).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 4 waiting");
  await expect(logLines(page).filter({ hasText: "You rejected 1:00 for Shared Co" })).toHaveCount(1);

  await edit(page, "0:30").click();
  await page.getByLabel("Time", { exact: true }).fill("0:45");
  await reason.fill("round to 15 minutes");
  await page.getByRole("button", { name: "Save and approve" }).click();
  await expect(lines(page)).toHaveCount(3);

  await page.getByRole("button", { name: /^Reject day/ }).click();
  await reason.fill("wrong day");
  await page.getByRole("button", { name: "Reject 2 drafts", exact: true }).click();
  await expect(lines(page)).toHaveCount(1);
  await expect(announced(page, "Rejected 2 drafts.")).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 1 waiting");

  await log(newest, 35, "Again");
  await page.reload();
  await expect(lines(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Reject all", exact: true }).click();
  await page.getByRole("button", { name: "Reject 2 drafts", exact: true }).click();
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
  await expect(announced(page, "Rejected 2 drafts.")).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox");

  const answer = await callToolWithToken(page, { token, name: "list_corrections", args: {} });
  const corrections = answer?.corrections as { note_before: string; decision: string; reason: string | null }[];
  expect(Object.fromEntries(corrections.map((c) => [c.note_before, [c.decision, c.reason]]))).toEqual({
    "Login fix": ["rejected", html],
    "Code review": ["changed", "round to 15 minutes"],
    "Checkout page": ["rejected", "wrong day"],
    Standup: ["rejected", "wrong day"],
    Planning: ["rejected", null],
    Again: ["rejected", null],
  });
});

test("with the keyboard only: approve a line, edit and approve another, and the focus follows", async ({ page }) => {
  await seedDrafts(page);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("editAndApprove")) sent.push(r.url());
  });
  await page.goto("/dashboard/inbox");
  await expect(lines(page)).toHaveCount(4);

  await approve(page, "1:00").focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(3);
  await expect(announced(page, `Approved ${PROJECT} 1:00.`)).toHaveCount(1);
  await expect(approve(page, "0:30")).toBeFocused();
  await expect(waiting(page)).toHaveAccessibleName("Inbox 3 waiting");

  await page.keyboard.press("Shift+Tab");
  await expect(edit(page, "0:30")).toBeFocused();
  await page.keyboard.press("Enter");
  const time = page.getByLabel("Time", { exact: true });
  await expect(time).toBeFocused();
  await expect(page.getByRole("button", { name: "Approve all" })).toBeDisabled();
  await time.fill("soon");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Try 1.5, 1:30 or 90m")).toBeVisible();
  expect(sent).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(edit(page, "0:30")).toBeFocused();
  await expect(lines(page)).toHaveCount(3);

  await page.keyboard.press("Enter");
  await time.fill("0:45");
  await page.getByLabel("Description").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Code review, two files");
  await page.getByRole("button", { name: "Save and approve" }).focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(2);
  await expect(announced(page, `Approved ${PROJECT} 0:45.`)).toHaveCount(1);

  for (const left of [1, 0]) {
    await expect(page.locator("[data-approve]:focus")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(lines(page)).toHaveCount(left);
  }
  await expect(page.locator("[data-page-heading]")).toBeFocused();
  await page.goto("/dashboard/month");
  await expect(page.getByText("Code review, two files").first()).toBeVisible();
});

test("a draft added or changed after the page loaded stays; a failed load offers a retry", async ({ page }) => {
  const { log, newest } = await seedDrafts(page);
  await page.goto("/dashboard/inbox");
  await expect(lines(page)).toHaveCount(4);
  await log(newest, 5, "Added late");
  const id = await lines(page).filter({ hasText: "Standup" }).getAttribute("data-draft-id");
  await trpc(page, "entry.update", { id, minutes: 20 });

  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(announced(page, "Approved 3 of 4.")).toBeVisible();
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).filter({ hasText: "Standup" })).toContainText("0:20");
  await expect(lines(page).filter({ hasText: "Added late" })).toBeVisible();

  // The first try of these reads can share a batch, but each read is repeated on its own timer and can then travel
  // alone, so each read whose notice is checked is named. Each part has its own notice and its own Try again.
  const failure = (text: string) => page.getByRole("alert").filter({ hasText: text });
  const allowDrafts = await refuseBatchesWith(page, /\/api\/trpc\/[^?]*(entry\.drafts|question\.list|agentLog\.list)/);
  await sendRetriesApart(page);
  await page.reload();
  const draftsFailed = failure("Couldn't load your drafts.");
  const questionsFailed = failure("Couldn't load your questions.");
  const logFailed = failure("Couldn't load what your agents did.");
  await expect(logFailed).toBeVisible();
  await expect(draftsFailed).toBeVisible();
  await expect(questionsFailed).toBeVisible();
  await expect(page.getByText("Nothing is waiting")).toHaveCount(0);
  await allowDrafts();
  await draftsFailed.getByRole("button", { name: "Try again" }).click();
  await expect(lines(page)).toHaveCount(2);
  await expect(draftsFailed).toHaveCount(0);
  await expect(questionsFailed).toBeVisible();
  await questionsFailed.getByRole("button", { name: "Try again" }).click();
  await expect(questionsFailed).toHaveCount(0);
  await logFailed.getByRole("button", { name: "Try again" }).click();
  await expect(logFailed).toHaveCount(0);
  await expect(logLines(page).first()).toBeVisible();

  const allowWeek = await refuseBatchesWith(page, /\/api\/trpc\/[^?]*entry\.list/);
  // If the week was read on the page before, the app saves it as that page is left and would show that total instead of
  // the notice. An init script, because a removal before the reload is undone by the save on `pagehide`.
  await page.addInitScript((key) => localStorage.removeItem(key), QUERY_CACHE_KEY);
  await page.reload();
  const weekFailed = failure("Couldn't load this week's total.");
  await expect(weekFailed).toBeVisible();
  await allowWeek();
  await weekFailed.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "This week" })).toContainText("Confirmed");
  await expect(weekFailed).toHaveCount(0);
});

test("an assistant's questions show above the drafts; an answer and a skip close them and the focus follows", async ({
  page,
  isPhone,
  audit,
  a11y,
  shot,
}) => {
  const { token, newest } = await seedDrafts(page);
  const ask = (args: { question: string; answers: string[]; date?: string }) =>
    callToolWithToken(page, { token, name: "ask_owner", args });
  const longAnswer = "The long redesign of the customer account pages for Shared C"; // 60 characters, the most allowed
  await ask({ question: "Which project for Tue 16:00 to 17:10?", answers: ["Website", longAnswer], date: newest });
  await ask({ question: "Is <b>Friday</b> a day off?", answers: ["Yes", "No"] });
  await page.goto("/dashboard/inbox");

  const cards = page.locator("li[data-question-id]");
  await expect(cards).toHaveCount(2);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 6 waiting");
  await expect(cards.first()).toContainText("Claude asks");
  await expect(cards.first()).toContainText("Which project for Tue 16:00 to 17:10?");
  await expect(cards.last()).toContainText("Is <b>Friday</b> a day off?");
  await expect(agentLog(page)).toContainText("Claude asked: Is <b>Friday</b> a day off?");
  const lastCard = await cards.last().boundingBox();
  const firstDraft = await lines(page).first().boundingBox();
  expect((lastCard?.y ?? 0) + (lastCard?.height ?? 0)).toBeLessThanOrEqual(firstDraft?.y ?? 0);

  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`Inbox with questions, ${theme}`);
    await a11y(`inbox-questions-${theme}`);
    await shot(`inbox-questions-${theme}`);
  }
  const long = await cards.getByRole("button", { name: longAnswer, exact: true }).evaluate((button) => {
    const range = document.createRange();
    range.selectNodeContents(button);
    const text = range.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const lineTops = new Set([...range.getClientRects()].map((line) => Math.round(line.top)));
    return { above: text.top - box.top, below: box.bottom - text.bottom, lines: lineTops.size };
  });
  expect(long.above, "free above the long answer").toBeGreaterThanOrEqual(MIN_TEXT_GAP_PX);
  expect(long.below, "free below the long answer").toBeGreaterThanOrEqual(MIN_TEXT_GAP_PX);
  if (isPhone) {
    expect(long.lines, "lines of the long answer").toBeGreaterThanOrEqual(2);
    for (const button of await cards.getByRole("button").all()) {
      expect((await button.boundingBox())?.height ?? 0, await button.innerText()).toBeGreaterThanOrEqual(THUMB_PX);
    }
  }

  await cards.first().getByRole("button", { name: "Website", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 5 waiting");
  await expect(announced(page, "Answered: Website")).toHaveCount(1);
  await expect(logLines(page).first()).toContainText("You answered Claude: Website");
  await expect(cards.first().getByRole("button", { name: "Yes", exact: true })).toBeFocused();

  await cards.first().getByRole("button", { name: "Skip", exact: true }).click();
  await expect(cards).toHaveCount(0);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 4 waiting");
  await expect(announced(page, "Question skipped.")).toHaveCount(1);
  await expect(page.locator("[data-page-heading]")).toBeFocused();
  await expect(lines(page)).toHaveCount(4);
});

test("while Save and approve is being sent, the form stays open and keeps the focus", async ({ page }) => {
  await seedDrafts(page);
  await page.goto("/dashboard/inbox");
  await edit(page, "0:30").click();
  const sending = await hold(page, "entry.editAndApprove");
  const save = page.getByRole("button", { name: "Save and approve" });
  await save.focus();
  await page.keyboard.press("Enter");
  await sending.arrived;

  await expect(save).toBeDisabled();
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByLabel("Time", { exact: true }).press("Escape");
  await page.getByLabel("Description").press("Escape");
  await cancel.click();
  await expect(save).toBeVisible();

  sending.release();
  await expect(lines(page)).toHaveCount(3);
  await expect(save).toHaveCount(0);
  await expect(announced(page, `Approved ${PROJECT} 0:30.`)).toHaveCount(1);
});
