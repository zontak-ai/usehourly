import { describe, expect, it } from "vitest";

import { cronJobs, REMINDER_CRON, WARM_CRON } from "@/lib/cron-jobs";
import { progressStep, shouldTrackClick } from "@/lib/route-progress";
import { warmRanges } from "@/lib/warm-pages";

/**
 * A page switch should feel instant: the Worker and database are kept awake by a cron, the tab pages' data is
 * pre-cached with the pages' own query inputs, and a slow switch shows a progress line instead of a frozen page.
 */

const here = { origin: "https://usehourly.app", pathname: "/dashboard/month" };
const click = (
  href: string | null,
  extra: Partial<Parameters<typeof shouldTrackClick>[0]> = {},
  link: { target?: string; download?: boolean } = {},
) => {
  const a =
    href === null
      ? null
      : {
          href: new URL(href, here.origin).href,
          target: link.target ?? "",
          hasAttribute: (n: string) => n === "download" && !!link.download,
        };
  return {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: { closest: () => a } as unknown as EventTarget,
    ...extra,
  };
};

describe("the warm-up cron", () => {
  it("warms on every firing and sends reminders only on the hourly one", () => {
    expect(cronJobs(WARM_CRON)).toEqual(["warm"]);
    expect(cronJobs(REMINDER_CRON)).toEqual(["warm", "reminders"]);
    expect(cronJobs(undefined)).toEqual(["warm"]);
  });
});

describe("the pre-cache asks for exactly what Month asks for", () => {
  it("uses Month's whole grid and the week before today", () => {
    const today = "2026-10-22"; // a Thursday
    const { lookback, month } = warmRanges(today);
    expect(month).toEqual({ from: "2026-09-28", to: "2026-11-01" });
    expect(lookback).toEqual({ from: "2026-10-15", to: "2026-10-21" });
  });

  it("handles a lookback that starts in the month before: the grid still starts on a Monday", () => {
    const { lookback, month } = warmRanges("2026-10-02");
    expect(lookback).toEqual({ from: "2026-09-25", to: "2026-10-01" });
    expect(month).toEqual({ from: "2026-09-28", to: "2026-11-01" });
  });
});

describe("the progress line", () => {
  it("moves forward, slows down and never passes 90%", () => {
    let w = 15;
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      w = progressStep(w);
      seen.push(w);
    }
    expect(seen[0]).toBeGreaterThan(15);
    expect(seen[1] - seen[0]).toBeLessThan(seen[0] - 15);
    expect(Math.max(...seen)).toBeLessThanOrEqual(90);
    expect(seen.at(-1)).toBeGreaterThan(89);
  });

  it("starts only for a plain click on a link to another page of this site", () => {
    expect(shouldTrackClick(click("/dashboard/invoices"), here)).toBe(true);
    expect(shouldTrackClick(click("/dashboard/month?date=2026-10-01"), here)).toBe(false); // same page
    expect(shouldTrackClick(click("/dashboard/month#x"), here)).toBe(false);
    expect(shouldTrackClick(click("https://github.com/sponsors/zontak-ai"), here)).toBe(false); // another site
    expect(shouldTrackClick(click("/dashboard/invoices", { metaKey: true }), here)).toBe(false); // new tab
    expect(shouldTrackClick(click("/dashboard/invoices", { ctrlKey: true }), here)).toBe(false);
    expect(shouldTrackClick(click("/dashboard/invoices", { shiftKey: true }), here)).toBe(false);
    expect(shouldTrackClick(click("/dashboard/invoices", { button: 1 }), here)).toBe(false); // middle click
    expect(shouldTrackClick(click("/dashboard/invoices", { defaultPrevented: true }), here)).toBe(false);
    expect(shouldTrackClick(click("/dashboard/invoices", {}, { target: "_blank" }), here)).toBe(false);
    expect(shouldTrackClick(click("/dashboard/invoices", {}, { download: true }), here)).toBe(false);
    expect(shouldTrackClick(click(null), here)).toBe(false); // not on a link
  });
});
