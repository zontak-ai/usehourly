import type { Page } from "@playwright/test";

import { firstClient, trpc } from "./helpers";

/**
 * A day long before any spec's own dates, so the entry never shows in a month a spec reads or counts. Month keeps its
 * toolbar and Export from the account's first entry in any month (src/lib/first-entry.ts).
 */
const PAST_DAY = "2020-01-06";

/**
 * Logs one hour on the account's first project, on `PAST_DAY`, so Month shows its toolbar and Export for an account set
 * up through the API. Call it after the account has a client with a project (`signUpReady`, `startFreshAccount`).
 */
export async function logFirstEntry(page: Page) {
  const projectId = (await firstClient(page)).projects[0].id;
  await trpc(page, "entry.create", { projectId, date: PAST_DAY, minutes: 60, note: "First entry" });
}
