import { createElement, isValidElement, type ReactNode } from "react";

import { afterEach, describe, expect, it, vi } from "vitest";

import LandingPage from "@/app/(landing)/page";
import ToolsLayout from "@/app/(main)/tools/layout";
import FreeToolsPage from "@/app/(main)/tools/page";
import sitemap from "@/app/sitemap";
import { LegalPage } from "@/components/legal-page";
import { MinutesToDecimal } from "@/components/minutes-to-decimal";
import { PublicFooter } from "@/components/public-footer";
import { TimeBetween } from "@/components/time-between";
import { TimeZoneConverter } from "@/components/time-zone-converter";
import { FREE_TOOLS } from "@/lib/free-tools";
import { accessDecision } from "@/lib/route-access";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/app/(main)/dashboard/_components/header/theme-switcher", () => ({ ThemeSwitcher: () => null }));

type Props = { children?: ReactNode; href?: string; width?: string };

/** The elements a page returns, its own components left closed. */
function elements(node: ReactNode): { type: unknown; props: Props }[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

const hasPublicFooter = (page: ReactNode) => elements(page).some((e) => e.type === PublicFooter);

describe("time between two times", () => {
  const open = (from = "09:00", to = "17:30") => screen(mount(TimeBetween, { from, to }));

  it("works out the typed times and says when the end is on the next day", () => {
    const page = open();
    expect(page.text()).toContain("8:30, or 8.50 hours");
    expect(page.text()).not.toContain("next day");
    page.type("22:30", "Start");
    page.type("01:15", "End");
    expect(page.text()).toContain("From 22:30 to 1:15: 2:45, or 2.75 hours");
    expect(page.text()).toContain("The end is on the next day.");
    page.type("09:00", "Start");
    page.type("09:00", "End");
    expect(page.text()).toContain("0:00, or 0.00 hours");
    expect(page.text()).not.toContain("next day");
  });

  it("asks for the times while a field is empty", () => {
    const page = open();
    for (const field of ["Start", "End"]) {
      page.type("", field);
      expect(page.text()).toContain("Write each time as hours and minutes, such as 9:00.");
      expect(page.text()).not.toContain("From ");
      page.type("10:00", field);
    }
  });

  it("puts an example's times back in the fields, also for the address already open", () => {
    const page = open("22:00", "06:30");
    page.type("10:00", "Start");
    page.type("11:00", "End");
    page.follow("22:00 to 6:30");
    expect(page.text()).toContain("From 22:00 to 6:30: 8:30, or 8.50 hours");
    page.follow("8:15 to 12:00");
    expect(page.text()).toContain("From 8:15 to 12:00: 3:45, or 3.75 hours");
  });
});

describe("minutes to decimal hours", () => {
  it("turns any number of minutes into decimal hours, starting at 50", () => {
    const page = screen(mount(MinutesToDecimal, {}));
    expect(page.text()).toContain("50 minutes is 0.83 hours");
    for (const [typed, shown] of [
      ["135", "135 minutes is 2.25 hours"],
      ["0", "0 minutes is 0.00 hours"],
      ["1", "1 minute is 0.02 hours"],
    ]) {
      page.type(typed, "Minutes");
      expect(page.text()).toContain(shown);
    }
  });

  it("asks for a whole number instead of guessing", () => {
    const page = screen(mount(MinutesToDecimal, {}));
    for (const typed of ["", "abc", "-5", "7.5", "1,000", "1.000", "9".repeat(400)]) {
      page.type(typed, "Minutes");
      expect(page.text(), typed).toContain("Write the minutes as a whole number");
      expect(page.text(), typed).not.toContain("hours");
    }
  });
});

describe("the time zone converter", () => {
  const OPENED_AT = Date.parse("2026-01-15T12:00:00Z");

  function open({ date, time, from = "America/New_York", to = "Europe/Berlin" }: Record<string, string>) {
    const page = screen(mount(TimeZoneConverter, { initialTo: "UTC", openedAt: OPENED_AT }));
    page.type(from, "From zone");
    page.type(to, "To zone");
    page.type(date, "Date");
    page.type(time, "Time");
    return page;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { date: "2026-01-15", there: "Thursday 15 January at 15:00", offset: "+01:00" },
    { date: "2026-07-15", there: "Wednesday 15 July at 15:00", offset: "+02:00" },
    // Only New York has changed its clocks by then.
    { date: "2026-03-20", there: "Friday 20 March at 14:00", offset: "+01:00" },
  ])("shows 09:00 in New York on $date as Berlin reads it", ({ date, there, offset }) => {
    const shown = open({ date, time: "09:00" }).text();
    expect(shown).toContain(`Time there${there}`);
    expect(shown).toContain(`Offset from UTC${offset}`);
  });

  it("shows the day it is there when the conversion crosses midnight", () => {
    const page = open({ date: "2026-01-15", time: "20:00" });
    expect(page.text()).toContain("Friday 16 January at 02:00");
  });

  it("gives no time for one the clocks skip", () => {
    const shown = open({ date: "2026-03-08", time: "02:30" }).text();
    expect(shown).toContain("The clocks skip this time there (America/New_York).");
    expect(shown).not.toContain("Offset from UTC");
  });

  it("uses the first of a time that comes twice and says so", () => {
    const shown = open({ date: "2026-11-01", time: "01:30" }).text();
    expect(shown).toContain("Sunday 1 November at 06:30");
    expect(shown).toContain("This time comes twice in America/New_York, as the clocks go back. The first one is used.");
  });

  it("asks for a time and a date it can work out", () => {
    const page = open({ date: "2026-01-15", time: "09:00" });
    for (const [field, typed] of [
      ["Time", ""],
      ["Date", ""],
      ["Date", "0202-01-15"],
      ["Date", "1999-12-31"],
      ["Date", "2100-01-01"],
    ]) {
      page.type(typed, field);
      expect(page.text(), `${field} ${typed}`).toContain("Pick a time, and a date from 2000 to 2099.");
      expect(page.text(), `${field} ${typed}`).not.toContain("Offset from UTC");
      page.type(field === "Time" ? "09:00" : "2026-01-15", field);
    }
  });

  it("starts in the browser's zone at the present time there", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-15T13:00:00Z"));
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValueOnce({
      timeZone: "America/New_York",
    } as Intl.ResolvedDateTimeFormatOptions);
    const page = screen(mount(TimeZoneConverter, { initialTo: "Europe/Berlin", openedAt: OPENED_AT }));
    expect(page.text()).toContain("Wednesday 15 July at 15:00");
  });

  it("shows no result until a zone is chosen when the address names an unknown one", () => {
    const page = screen(mount(TimeZoneConverter, { initialTo: "", openedAt: OPENED_AT }));
    expect(page.text()).not.toContain("Offset from UTC");
    page.type("Asia/Kolkata", "To zone");
    expect(page.text()).toContain("Offset from UTC+05:30");
  });
});

describe("finding the free tools", () => {
  it("lists all four tools on one page", () => {
    const links = elements(FreeToolsPage()).filter((e) => e.type === "a");
    expect(links.map((e) => [e.props.children, e.props.href])).toEqual([
      ["Hours calculator", "/tools/hours-calculator"],
      ["Time between two times", "/tools/time-between"],
      ["Minutes to decimal hours", "/tools/minutes-to-decimal"],
      ["Time in another time zone", "/tools/time-zone"],
    ]);
  });

  it("links the list from the footer of the home page, the legal pages and the tool pages", () => {
    expect(screen(mount(PublicFooter, { width: "max-w-3xl" })).link("Free tools")).toBe("/tools");
    expect(hasPublicFooter(LandingPage())).toBe(true);
    expect(hasPublicFooter(LegalPage({ title: "Terms", updated: "today", children: createElement("p") }))).toBe(true);
    expect(hasPublicFooter(ToolsLayout({ children: createElement("p") }))).toBe(true);
  });

  it("is open to every visitor and listed in the sitemap, each tool too", () => {
    const listed = sitemap().map((entry) => entry.url);
    for (const href of ["/tools", ...FREE_TOOLS.map((tool) => tool.href)]) {
      for (const signedIn of [false, true]) expect(accessDecision(href, signedIn), href).toBe("allow");
      expect(listed).toContain(`https://usehourly.app${href}`);
    }
  });
});
