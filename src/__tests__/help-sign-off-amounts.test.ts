import { describe, expect, it, vi } from "vitest";

import { ALL_ANSWERS, ANSWERS } from "@/content/help";
import { searchGuide } from "@/lib/guide-search";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["signOff"]));

const asSearchable = ANSWERS.map((a) => ({ ...a, title: a.question, summary: "", body: a.answer }));
const ids = (query: string) => searchGuide(asSearchable, query).map((r) => r.id);
const signOffText = () => ANSWERS.find((a) => a.id === "sign-off")?.answer ?? "";
const MAX_SIGN_OFF_LENGTH = 1300;

describe("the sign-off help answer, with sign-off switched on", () => {
  it("says the client sees hours only unless Show amounts is ticked for one client", () => {
    const text = signOffText();
    expect(text).toContain("hours only");
    expect(text).toContain("Show amounts");
    expect(text).toContain("one client");
  });

  it("names the assistant option, says the total matches a new invoice and stays short", () => {
    const text = signOffText();
    expect(text).toContain("`include_amounts`");
    expect(text).toContain("what a new invoice would bill");
    expect(text.length).toBeLessThan(MAX_SIGN_OFF_LENGTH);
  });

  it("is found by searching for bill, rate, amount and show amounts", () => {
    for (const query of ["bill", "rate", "amount", "show amounts"]) expect(ids(query), query).toContain("sign-off");
  });

  it("does not push the hourly rate answer off the top", () => {
    expect(ids("hourly rate")[0]).toBe("rate");
  });

  it("agrees with the invoice rounding answer about the Bill", () => {
    const rounding = ALL_ANSWERS.find((a) => a.id === "invoice-rounding")?.answer ?? "";
    expect(rounding).not.toContain("Timesheets you share for sign-off also show the real time.");
    expect(rounding).toContain("rounded like the invoice");
  });
});
