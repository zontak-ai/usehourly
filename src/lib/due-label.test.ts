import { describe, expect, it } from "vitest";

import { dueLabel } from "./due-label";

const format = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

describe("dueLabel", () => {
  it.each(["0", "", "-5", "abc"])("gives Due on receipt for %j", (x) => {
    expect(dueLabel("2026-12-12", x)).toBe("Due on receipt");
  });

  it("adds the net days", () => {
    expect(dueLabel("2026-12-12", "30")).toBe(`Due ${format.format(new Date(2027, 0, 11))}`);
  });

  it("clamps to 365 days", () => {
    expect(dueLabel("2026-12-12", "400")).toBe(`Due ${format.format(new Date(2027, 11, 12))}`);
  });

  it.runIf(new Intl.DateTimeFormat().resolvedOptions().locale === "en-US")("reads Due Mon, Jan 11 in en-US", () => {
    expect(dueLabel("2026-12-12", "30")).toBe("Due Mon, Jan 11");
  });
});
