import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AccountDeletedPage from "@/app/(main)/account-deleted/page";

/** The page a deleted account lands on, as it opens from an address. */

const HEADING = "Your account is deleted";
const RECOVERY_TEXT = "for disaster recovery expire on their own within 30 days.";
const DATE_SENTENCE = "The last of those copies will be gone by";

/** Opens /account-deleted with this query string. As in Next.js, a repeated key reaches the page as an array. */
async function open(search: string) {
  const values = new URLSearchParams(search).getAll("on");
  const on = values.length > 1 ? values : values[0];
  return renderToStaticMarkup(await AccountDeletedPage({ searchParams: Promise.resolve({ on }) }));
}

describe("opening the account-deleted page from an address", () => {
  it.each([
    ["#1129: a malformed on", "on=abc"],
    ["#1129: a repeated on", "on=2026-12-24&on=2026-12-25"],
    ["an empty on", "on="],
    ["a date that does not exist", "on=2026-02-30"],
    ["no on", ""],
  ])("%s shows the page without the date sentence", async (_name, search) => {
    const markup = await open(search);
    expect(markup).toContain(HEADING);
    expect(markup).toContain(RECOVERY_TEXT);
    expect(markup).not.toContain(DATE_SENTENCE);
  });

  it("a valid on shows the day the last recovery copy is gone", async () => {
    const markup = await open("on=2026-12-24");
    expect(markup).toContain(HEADING);
    expect(markup).toContain(">The last of those copies will be gone by January 23, 2027.<");
  });

  it("#1129: the last day of the year 9999 does not show an invalid date", async () => {
    const markup = await open("on=9999-12-31");
    expect(markup).toContain(HEADING);
    expect(markup).not.toContain("Invalid Date");
  });
});
