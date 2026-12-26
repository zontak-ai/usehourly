/**
 * What the first release shows (feature audit, 2026-10-23). The core is a plain, solid timesheet and invoices; the
 * extras below are hidden, not deleted: their code, server procedures and tests stay, so turning one back on is
 * changing `false` to `true` here. A hidden feature has no button, card, menu item, setting, search result or guide
 * topic, and its page answers "not found". A server procedure that makes something new for a hidden feature uses
 * `featureProcedure(name)` (`src/server/trpc.ts`) and answers "not found" too, so the feature cannot be used by calling
 * the server directly; its MCP tool is not offered either.
 *
 * Kept on purpose and not listed: AI assistants (MCP, trimmed to connecting and tokens), Time and Totals
 * (read-only), the private invoice link, the demo, offline saving, light/dark mode.
 */
export const FEATURES = {
  /** Calendar import on Today (file, private address, Google). */
  calendar: true,
  /**
   * Inviting people to log time for you (/dashboard/team). Before this is turned on, `team.invite` and `team.resend`
   * must check the session's version against the account's, as `timesheetShare.create` does (`isSessionCurrent` in
   * `src/server/account-claim.ts`).
   */
  team: false,
  /** "Polish" descriptions with your own AI key. */
  aiPolish: false,
  /** "Keep a copy on this device (experimental)". */
  localFirst: false,
  /** Xero / QuickBooks CSV export. */
  accountingExport: false,
  /** Importing time from a CSV (Toggl Track, Clockify, Harvest or any): on since 2026-10-24 ("Move here in two minutes"). */
  importTime: true,
  /** Project budgets and the budget bar. */
  budgets: true,
  /** A client billed in its own currency (the account's one currency stays). */
  clientCurrency: false,
  /**
   * Tax on invoices (issue #71 step 4, 2026-10-23): a Tax card on Account > Invoices (name, rate, tax number) and an
   * "Add VAT (20%)" choice in the invoice builder. Built and tested; off until the owner chooses to show it.
   */
  invoiceTax: false,
  /**
   * Expenses and mileage on the Year summary (issue 100 first slice, 2026-10-23): record what you spent (or a trip at a
   * per-mile rate), see it by category and quarter, net of payments received, and in the Excel export. Built and tested;
   * off until the owner chooses to show it.
   */
  expenses: false,
  /** Per-client billing rounding. */
  rounding: false,
  /**
   * UseHourly emailing an invoice itself, and overdue reminders. Its button was REMOVED from the screens (2026-10-23,
   * issue 227: people send from their own mail app); the server code stays, so turning this on also needs a button again.
   * Before this is turned on, `invoiceMail.send` must check the session's version against the account's, as
   * `timesheetShare.create` does (`isSessionCurrent` in `src/server/account-claim.ts`).
   */
  invoiceEmail: false,
  /** Sign-off timesheet links for a client: on since 2026-12-23 (issue 879). */
  signOff: true,
  /** "Email me this" on the Year summary. */
  reportEmail: false,
  /** The Friday "log your hours" email. */
  weeklyReminder: false,
  /** Agent time saves at once, and an evening email lists it. */
  agentAutoLog: false,
  /** Swiping between pages and days on a phone. */
  swipe: false,
  /** Merging several entries of a day into one. */
  merge: false,
  /** Marking a whole day non-billable (a non-billable project covers the need). */
  nonBillableDays: false,
  /** "Add to several days" on Month. */
  multiDay: false,
  /** Font, centred layout, header style and menu position settings (light/dark stays). */
  appearanceExtras: false,
  /** Uploading a profile picture (initials are shown instead). */
  avatar: false,
} as const;

export type Feature = keyof typeof FEATURES;

/** Whether a feature is part of this release. */
export function feature(name: Feature): boolean {
  return FEATURES[name];
}
