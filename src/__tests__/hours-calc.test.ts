import { createElement } from "react";

import * as htmlParser from "next/dist/compiled/node-html-parser";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import HoursCalculatorPage from "@/app/(main)/tools/hours-calculator/page";
import { HoursCalculator } from "@/components/hours-calculator";
import { readLines, summarize } from "@/lib/hours-calc";
import { formatMoney } from "@/lib/money";
import { accessDecision } from "@/lib/route-access";

/** Opens the calculator with this query string. As in Next.js, values arrive decoded and a repeated key is an array. */
async function open(search: string) {
  const values = new URLSearchParams(search).getAll("sample");
  const sample = values.length > 1 ? values : values[0];
  return renderToStaticMarkup(await HoursCalculatorPage({ searchParams: Promise.resolve({ sample }) }));
}

describe("the public hours calculator", () => {
  it.each(["sample=%", "sample=%25", "sample=%zz", "sample=%25E0%25A4%25A"])(
    "#1122: a broken percent escape shows the default lines, not an error (%j)",
    async (search) => {
      expect(await open(search)).toContain("5.50 hours");
    },
  );

  it.each([
    ["the day sample", "sample=day", "5.25 hours"],
    ["the week sample", "sample=week", "34.00 hours"],
    ["no sample", "", "5.50 hours"],
    ["a repeated sample", "sample=day&sample=week", "5.50 hours"],
  ])("opens with the total of %s", async (_name, search, total) => {
    expect(await open(search)).toContain(total);
  });

  it("draws both fields with the shared control edge, so they can be seen", async () => {
    const html = await open("");
    for (const id of ["hc-times", "hc-rate"]) {
      const field = new RegExp(`<(?:textarea|input)[^>]*id="${id}"[^>]*>`).exec(html)?.[0];
      expect(field, id).toContain("border-[var(--control-edge)]");
    }
    expect(html).toContain("5.50 hours");
  });

  it("adds mixed notations, prices the total, and flags what it could not read", () => {
    const t = summarize(readLines("1:30\n2h\n\n45m\n1.25\nnonsense"), 85);
    expect(t).toMatchObject({ minutes: 330, unreadable: ["nonsense"], clock: "5:30", decimal: "5.50" });
    expect(t.amountCents).toBe(46750);
  });

  /** The calculator opened with these lines: what it says about the ones it left out, read as a browser would. */
  function leftOut(...lines: string[]) {
    const html = renderToStaticMarkup(createElement(HoursCalculator, { initialText: lines.join("\n") }));
    const [message] = htmlParser.parse(html).querySelectorAll("p.text-destructive");
    return { text: message?.text, boldCount: message?.querySelectorAll("b").length };
  }

  it.each([
    {
      unread: "one unread line",
      lines: ["1h", "nonsense", "45m"],
      text: '1 line couldn\'t be read and was left out: "nonsense".',
    },
    {
      unread: "three unread lines",
      lines: ["a", "1h", "b", "c"],
      text: '3 lines couldn\'t be read and were left out: "a", "b", "c".',
    },
    {
      unread: "five unread lines",
      lines: ["a", "b", "1h", "c", "d", "e"],
      text: '5 lines couldn\'t be read and were left out: "a", "b", "c", and 2 more.',
    },
  ])("#1332: quotes the lines it left out ($unread)", ({ lines, text }) => {
    expect(leftOut(...lines).text).toBe(text);
  });

  it("#1332: shows a line with markup as its characters, never as markup", () => {
    expect(leftOut("1h", "<b>2h</b>")).toEqual({
      text: '1 line couldn\'t be read and was left out: "<b>2h</b>".',
      boldCount: 0,
    });
  });

  it("shows the same amount for its starting lines at a rate of 85 (written through formatMoney)", () => {
    const t = summarize(readLines("1:30\n2h\n45m\n1.25"), 85);
    expect(t.amountCents).not.toBeNull();
    expect(formatMoney(t.amountCents ?? 0, "USD")).toBe("$467.50");
    // A rate that lands on an odd cent keeps that cent: 10 min at $10.01 = 166.83 cents, rounded once to $1.67.
    const odd = summarize(readLines("10m"), 10.01);
    expect(formatMoney(odd.amountCents ?? 0, "USD")).toBe("$1.67");
  });

  it("gives no amount without a rate", () => {
    expect(summarize(readLines("1h"), null).amountCents).toBeNull();
  });

  it.each([
    ["1:30", 90, "1:30"],
    ["2h", 120, "2:00"],
    ["45m", 45, "0:45"],
    ["1.25", 75, "1:15"],
    ["1,5", 90, "1:30"],
    ["1h30", 90, "1:30"],
    ["2", 120, "2:00"],
  ])("#1338: still reads the length %j as %i minutes", (line, minutes, reading) => {
    expect(readLines(line)).toEqual([{ text: line, minutes, reading }]);
  });

  it.each([
    ["9-12", 180, "9:00 to 12:00, 3:00"],
    ["9–12", 180, "9:00 to 12:00, 3:00"],
    ["9 to 12", 180, "9:00 to 12:00, 3:00"],
    ["9:30-12", 150, "9:30 to 12:00, 2:30"],
    ["13:00-14:00", 60, "13:00 to 14:00, 1:00"],
    ["13:00-14:30", 90, "13:00 to 14:30, 1:30"],
    ["9am to 5pm", 480, "9:00 to 17:00, 8:00"],
    ["9 AM - 5 PM", 480, "9:00 to 17:00, 8:00"],
    ["9-5pm", 480, "9:00 to 17:00, 8:00"],
    ["9am-5", 480, "9:00 to 17:00, 8:00"],
    ["9-17:30", 510, "9:00 to 17:30, 8:30"],
    ["13:00-5pm", 240, "13:00 to 17:00, 4:00"],
    ["16:00-0:00", 480, "16:00 to 0:00 the next day, 8:00"],
  ])("#1338: reads the range %j as %i minutes", (line, minutes, reading) => {
    expect(readLines(line)).toEqual([{ text: line, minutes, reading }]);
  });

  it.each([
    // No am or pm, both hours 1 to 12: 12 hours are added.
    ["9-5", 480, "9:00 to 17:00, 8:00"],
    ["10:00-06:00", 480, "10:00 to 18:00, 8:00"],
    ["12:00-01:00", 60, "12:00 to 13:00, 1:00"],
    ["12-1", 60, "12:00 to 13:00, 1:00"],
    // No am or pm, an hour of 0 or 13 to 23: the end is on the next day.
    ["22:00-01:00", 180, "22:00 to 1:00 the next day, 3:00"],
    ["19:00-07:30", 750, "19:00 to 7:30 the next day, 12:30"],
    ["12:00-0:30", 750, "12:00 to 0:30 the next day, 12:30"],
    // am or pm on both sides.
    ["10pm-6am", 480, "22:00 to 6:00 the next day, 8:00"],
    // am or pm on one side: the shorter range.
    ["1-5pm", 240, "13:00 to 17:00, 4:00"],
    ["11-1pm", 120, "11:00 to 13:00, 2:00"],
    ["11-2am", 180, "23:00 to 2:00 the next day, 3:00"],
    ["12-1am", 60, "0:00 to 1:00, 1:00"],
    ["9-9pm", 720, "9:00 to 21:00, 12:00"],
  ])("#1338: reads %j, whose end can look earlier than its start, as %i minutes", (line, minutes, reading) => {
    expect(readLines(line)).toEqual([{ text: line, minutes, reading }]);
  });

  it.each(["9-9", "13:00-13:00", "9am-9am", "13:00-1pm", "5pm-17:00", "0:00-12am"])(
    "#1338: refuses %j, the same time of day on both sides",
    (line) => {
      expect(readLines(line)).toEqual([{ text: line, minutes: null, reading: null }]);
    },
  );

  it.each([
    "9-",
    "-5",
    "25-26",
    "12/24",
    "9:60-10",
    "13pm-2pm",
    "0am-5am",
    "16:00-24:00",
    "9-12-15",
    "1 2-3",
    "25",
    "0",
  ])("#1338: still refuses %j", (line) => {
    expect(readLines(line)).toEqual([{ text: line, minutes: null, reading: null }]);
  });

  it("#1338: lists how each line was read and states the rules for ranges", () => {
    const html = renderToStaticMarkup(createElement(HoursCalculator, { initialText: "9-5\n1.25\n9-" }));
    const calculator = htmlParser.parse(html);
    const rows = calculator
      .querySelectorAll('ul[aria-label="How each line was read"] li')
      .map((row) => row.querySelectorAll("span").map((part) => part.text));
    expect(rows).toEqual([
      ["9-5", "9:00 to 17:00, 8:00"],
      ["1.25", "1:15"],
      ["9-", "left out"],
    ]);
    expect(calculator.text).toContain("9.25 hours");
    for (const rule of [
      "Without am or pm, when both hours are 1 to 12, an end before the start gets 12 hours added: 9-5 is 9:00 to 17:00.",
      "Without am or pm, when an hour is 0 or 13 to 23, an end before the start is on the next day: 22:00-01:00 goes past midnight.",
      "With am or pm on one time only, the other time is the one that gives the shorter range: 1-5pm is 13:00 to 17:00.",
    ]) {
      expect(calculator.text).toContain(rule);
    }
  });

  it("is open to signed-out and signed-in visitors alike", () => {
    expect(accessDecision("/tools/hours-calculator", false)).toBe("allow");
    expect(accessDecision("/tools/hours-calculator", true)).toBe("allow");
  });

  it("serves the registry's domain-verification file without signing in", () => {
    expect(accessDecision("/.well-known/mcp-registry-auth", false)).toBe("allow");
  });
});
