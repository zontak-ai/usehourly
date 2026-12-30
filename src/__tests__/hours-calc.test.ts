import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import HoursCalculatorPage from "@/app/(main)/tools/hours-calculator/page";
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
    expect(t).toMatchObject({ minutes: 330, unreadable: 1, clock: "5:30", decimal: "5.50", amountCents: 46750 });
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

  it("is open to signed-out and signed-in visitors alike", () => {
    expect(accessDecision("/tools/hours-calculator", false)).toBe("allow");
    expect(accessDecision("/tools/hours-calculator", true)).toBe("allow");
  });

  it("serves the registry's domain-verification file without signing in", () => {
    expect(accessDecision("/.well-known/mcp-registry-auth", false)).toBe("allow");
  });
});
