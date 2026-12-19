// The intro line on the "Send hours to a client" card says what the link holds: hours only, or hours and amounts.

import { describe, expect, it } from "vitest";

import { amountsClientId } from "@/lib/share-create-input";
import { shareIntroText } from "@/lib/share-intro";

import { readFileSync } from "node:fs";
import { join } from "node:path";

const HOURS_ONLY = "Makes a private link to a frozen copy of these hours. Your client can print it and approve it.";
const HOURS_AND_AMOUNTS =
  "Makes a private link to a frozen copy of these hours and amounts. Your client can print it and approve it.";

const clients = [
  { id: "client-a", projects: [{ id: "project-a" }] },
  { id: "client-b", projects: [{ id: "project-b" }] },
];

/** The card's rule: the same one ShareAmountsField's checked prop and shareCreateInput use. */
function cardIntro(scope: string, includeAmounts: boolean): string {
  const canShowAmounts = amountsClientId(scope, clients) !== undefined;
  return shareIntroText({ showsAmounts: canShowAmounts && includeAmounts });
}

describe("share card intro line", () => {
  it("says hours only when the card opens with Show amounts left off", () => {
    expect(shareIntroText({ showsAmounts: false })).toBe(HOURS_ONLY);
    expect(cardIntro("c:client-a", false)).toBe(HOURS_ONLY);
  });

  it("says hours and amounts when Show amounts is ticked for one client", () => {
    expect(shareIntroText({ showsAmounts: true })).toBe(HOURS_AND_AMOUNTS);
    expect(cardIntro("c:client-a", true)).toBe(HOURS_AND_AMOUNTS);
  });

  it("says hours only for Everything with several clients, even with the box ticked", () => {
    expect(amountsClientId("all", clients)).toBeUndefined();
    expect(cardIntro("all", true)).toBe(HOURS_ONLY);
  });

  it("the card builds its intro from the helper with the Show amounts rule", () => {
    const card = readFileSync(join(process.cwd(), "src/components/share-timesheet.tsx"), "utf8");
    expect(card).toContain("shareIntroText({ showsAmounts: canShowAmounts && includeAmounts })");
    expect(card).not.toContain("frozen copy of these hours");
  });
});
