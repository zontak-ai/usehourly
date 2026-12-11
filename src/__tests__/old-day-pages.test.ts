import { describe, expect, it } from "vitest";

import { monthAddressFor } from "@/lib/old-day-pages";

// Issue 676: the Today and Week pages are gone; their old addresses (bookmarks, old emails) open Month on the right day.
describe("old Today and Week addresses open Month", () => {
  it("Today opens Month on today, or on the day its address named", () => {
    expect(monthAddressFor("today", {})).toBe("/dashboard/month");
    expect(monthAddressFor("today", { date: "2026-11-28" })).toBe("/dashboard/month?date=2026-11-28");
  });

  it("Week opens Month on the Monday of the week its address named", () => {
    expect(monthAddressFor("week", {})).toBe("/dashboard/month");
    expect(monthAddressFor("week", { date: "2026-03-18" })).toBe("/dashboard/month?date=2026-03-16"); // a Wednesday
    expect(monthAddressFor("week", { date: "2026-03-22" })).toBe("/dashboard/month?date=2026-03-16"); // its Sunday
    expect(monthAddressFor("week", { date: "2026-03-01" })).toBe("/dashboard/month?date=2026-02-23"); // into February
  });

  it("keeps the project filter and drops a date that is not real", () => {
    expect(monthAddressFor("week", { date: "2026-02-30", project: "p1" })).toBe("/dashboard/month?project=p1");
    expect(monthAddressFor("today", { date: "yesterday" })).toBe("/dashboard/month");
    expect(monthAddressFor("today", { date: "2026-03-18", project: "p 1" })).toBe(
      "/dashboard/month?date=2026-03-18&project=p+1",
    );
  });
});
