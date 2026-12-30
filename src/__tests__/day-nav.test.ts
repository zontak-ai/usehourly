import { afterEach, describe, expect, it, vi } from "vitest";

import { MissedDays } from "@/components/day/missed-days";
import {
  lastWorkday,
  loadNotNow,
  missedDays,
  missedDaysBetween,
  NOT_NOW_KEY,
  nudgeDay,
  saveNotNow,
} from "@/lib/day-nav";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));

// 2026-10-23 is a Friday; the week before runs Fri Oct 16 to Thu Oct 22 (Oct 17-18 are the weekend).
const TODAY = "2026-10-23";
const e = (date: string, minutes = 60) => ({ date, minutes });
/** A browser's localStorage, kept in memory. */
const storage = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe("Month's missed days: weekdays in a span with no time", () => {
  const span = { from: "2026-02-23", today: "2026-03-18" };

  it("returns the past weekdays after the first logged day, never weekends or today onward", () => {
    const days = missedDaysBetween([e("2026-02-27", 90), e("2026-03-01", 120)], span);
    expect(days[0]).toBe("2026-03-02");
    expect(days.at(-1)).toBe("2026-03-17");
    expect(days).toHaveLength(12);
    expect(days).not.toContain("2026-03-07");
    expect(days).not.toContain("2026-03-08");
    expect(days.every((d) => d < "2026-03-18")).toBe(true);
  });

  it("leaves out non-billable days, and an empty list has none", () => {
    const days = missedDaysBetween([e("2026-02-27")], span, new Set(["2026-03-03"]));
    expect(days).not.toContain("2026-03-03");
    expect(days).toContain("2026-03-02");
    expect(missedDaysBetween([], span)).toEqual([]);
  });
});

describe("the day panel's missed days: recent weekdays with no time", () => {
  it("a freelancer who logged Friday and Monday, then forgot Tuesday to Thursday, is shown those three days", () => {
    expect(missedDays([e("2026-10-16"), e("2026-10-19")], TODAY)).toEqual(["2026-10-20", "2026-10-21", "2026-10-22"]);
  });

  it("weekends, today itself and days marked non-billable are never missed", () => {
    const days = missedDays([e("2026-10-16")], TODAY, new Set(["2026-10-21"]));
    expect(days).toEqual(["2026-10-19", "2026-10-20", "2026-10-22"]);
    expect(days).not.toContain("2026-10-17");
    expect(days).not.toContain(TODAY);
  });

  it("a new account, or someone with no time all week, is not told off: only days after the first logged day count", () => {
    expect(missedDays([], TODAY)).toEqual([]);
    expect(missedDays([e("2026-10-21")], TODAY)).toEqual(["2026-10-22"]);
    expect(missedDays([e("2026-10-22")], TODAY)).toEqual([]);
  });

  it("time outside the last week, zero-minute rows (a timer just started) and time today do not count as logged", () => {
    expect(missedDays([e("2026-10-10"), e("2026-10-19", 0), e(TODAY)], TODAY)).toEqual([]);
    expect(missedDays([e("2026-10-16"), e("2026-10-19", 0)], TODAY)).toContain("2026-10-19");
  });
});

describe("the missed-day line in Month's day panel (issue 99): one calm nudge for the last working day, in the app only", () => {
  it("Friday morning, nothing on Thursday: the line points at Thursday; older gaps stay as the quiet buttons", () => {
    const missed = missedDays([e("2026-10-16"), e("2026-10-19")], TODAY); // Tue, Wed, Thu
    expect(nudgeDay(missed, TODAY, new Set())).toBe("2026-10-22");
  });

  it("on a Monday (or the weekend) the last working day is Friday", () => {
    expect(lastWorkday("2026-10-26")).toBe("2026-10-23"); // Monday
    expect(lastWorkday("2026-10-25")).toBe("2026-10-23"); // Sunday
    expect(lastWorkday("2026-10-24")).toBe("2026-10-23"); // Saturday
    expect(lastWorkday("2026-10-23")).toBe("2026-10-22"); // Friday
    const missed = missedDays([e("2026-10-22")], "2026-10-26");
    expect(nudgeDay(missed, "2026-10-26", new Set())).toBe("2026-10-23");
  });

  it("says nothing when the last working day has time, was marked non-billable, or came before the person started", () => {
    expect(nudgeDay(missedDays([e("2026-10-20"), e("2026-10-22")], TODAY), TODAY, new Set())).toBeNull();
    expect(nudgeDay(missedDays([e("2026-10-20")], TODAY, new Set(["2026-10-22"])), TODAY, new Set())).toBeNull();
    expect(nudgeDay(missedDays([], TODAY), TODAY, new Set())).toBeNull();
  });

  it("Not now hides it for that date only, survives a reload, and a damaged value is ignored", () => {
    const s = storage();
    const missed = missedDays([e("2026-10-16")], TODAY);
    expect(saveNotNow(s, ["2026-10-22"]).has("2026-10-22")).toBe(true);
    expect(nudgeDay(missed, TODAY, loadNotNow(s))).toBeNull();
    // the next Monday's Friday gap is a new date: the line comes back for it
    expect(nudgeDay(missedDays([e("2026-10-22")], "2026-10-26"), "2026-10-26", loadNotNow(s))).toBe("2026-10-23");
    s.setItem(NOT_NOW_KEY, JSON.stringify(["2026-10-22", 5, "nope"]));
    expect([...loadNotNow(s)]).toEqual(["2026-10-22"]);
    s.setItem(NOT_NOW_KEY, "{broken");
    expect(loadNotNow(s).size).toBe(0);
    expect(loadNotNow(null).size).toBe(0);
  });
});

describe('the "No time:" days can be dismissed with their own Not now (issue 1341)', () => {
  const DISMISS = "Not now: hide the days with no time";
  // 2026-12-29 is a Tuesday: with time on Wed 23 only, Thu 24 and Fri 25 are buttons and Mon 28 is the nudge.
  const TUESDAY = "2026-12-29";
  const ONLY_WEDNESDAY = [e("2026-12-23")];

  afterEach(() => vi.unstubAllGlobals());

  /** One page load over this browser storage, with today's card open. */
  function load(browser: ReturnType<typeof storage>, today: string, entries: ReturnType<typeof e>[]) {
    vi.stubGlobal("localStorage", browser);
    const page = screen(
      mount(MissedDays, { days: missedDays(entries, today), date: today, today, onPick: () => undefined }),
    );
    return {
      text: page.text,
      press: page.press,
      /** What follows "No time:" on the page; undefined when that line is not shown. */
      noTimeLine: () => page.text().split("No time:")[1],
    };
  }

  it("Thu 24 and Fri 25 are dismissed for good, also after a reload; Mon 28 without time then shows alone", () => {
    const browser = storage();
    const page = load(browser, TUESDAY, ONLY_WEDNESDAY);
    expect(page.noTimeLine()).toBe("Thu 24Fri 25Not now");

    page.press(DISMISS);
    expect(page.noTimeLine()).toBeUndefined();
    expect(load(browser, TUESDAY, ONLY_WEDNESDAY).noTimeLine()).toBeUndefined();

    const nextDay = load(browser, "2026-12-30", [...ONLY_WEDNESDAY, e(TUESDAY)]);
    expect(nextDay.noTimeLine()).toBe("Mon 28Not now");
  });

  it('leaves the "Nothing logged on Monday." line in place', () => {
    const browser = storage();
    const page = load(browser, TUESDAY, ONLY_WEDNESDAY);
    page.press(DISMISS);
    expect(page.text()).toContain("Nothing logged on Monday.");
    expect(load(browser, TUESDAY, ONLY_WEDNESDAY).text()).toContain("Nothing logged on Monday.");
  });

  it("the nudge's Not now still leaves its day as a button, which can then be dismissed too", () => {
    const browser = storage();
    const page = load(browser, TUESDAY, ONLY_WEDNESDAY);
    page.press("Not now");
    expect(page.text()).not.toContain("Nothing logged on");
    expect(page.noTimeLine()).toBe("Thu 24Fri 25Mon 28Not now");

    page.press(DISMISS);
    expect(page.text()).toBe("");
    expect(load(browser, TUESDAY, ONLY_WEDNESDAY).text()).toBe("");
  });

  it('also dismisses the days counted as "and 1 more", so no older day takes a place', () => {
    const browser = storage();
    const saturday = "2026-10-24";
    const entries = [e("2026-10-17")]; // Fri 23 is the nudge; Mon 19 to Thu 22 are on the line, Mon 19 only counted
    const page = load(browser, saturday, entries);
    expect(page.noTimeLine()).toBe("Tue 20Wed 21Thu 22and 1 moreNot now");

    page.press(DISMISS);
    expect(page.noTimeLine()).toBeUndefined();
    expect(load(browser, saturday, entries).noTimeLine()).toBeUndefined();
  });
});
