import { describe, expect, it } from "vitest";

import { formatHoursWords, monthGoal, usualDayMinutes, workingDays } from "@/lib/month-goal";

describe("the usual day", () => {
  it("is 8 hours until there are 5 days with time", () => {
    expect(usualDayMinutes([])).toBe(480);
    expect(usualDayMinutes([480, 300, 360, 420])).toBe(480);
  });

  it("is the median of the days with time, the mean of the middle two when the count is even", () => {
    expect(usualDayMinutes([90, 180, 240, 360, 360])).toBe(240);
    expect(usualDayMinutes([100, 200, 300, 400, 500, 600])).toBe(350);
    expect(usualDayMinutes([100, 201, 300, 401, 500, 600])).toBe(351);
  });

  it("ignores days without time", () => {
    expect(usualDayMinutes([0, 0, 90, 180, 240, 360, 0])).toBe(480); // only 4 days have time
    expect(usualDayMinutes([0, 90, 180, 240, 360, 360, 0])).toBe(240);
  });
});

describe("the month's goal", () => {
  it("counts Monday to Friday, both ends included", () => {
    const march = workingDays("2026-03-01", "2026-03-31");
    expect(march).toHaveLength(22);
    expect(march[0]).toBe("2026-03-02");
    expect(march.at(-1)).toBe("2026-03-31");
    expect(workingDays("2026-03-06", "2026-03-09")).toEqual(["2026-03-06", "2026-03-09"]);
  });

  it("is the working days times the usual day, with the pace only inside the month", () => {
    const month = { first: "2026-03-01", last: "2026-03-31", usualDay: 480 };
    expect(monthGoal({ ...month, today: "2026-03-11" })).toEqual({ goalMinutes: 10560, paceFraction: 8 / 22 });
    expect(monthGoal({ ...month, today: "2026-04-02" }).paceFraction).toBeUndefined();
    expect(monthGoal({ ...month, today: "2026-02-28" }).paceFraction).toBeUndefined();
    expect(monthGoal({ ...month, today: "2026-03-01" }).paceFraction).toBe(0); // a Sunday
    expect(monthGoal({ ...month, today: "2026-03-31" }).paceFraction).toBe(1);
  });
});

describe("hours in words", () => {
  it("writes whole hours alone and minutes with two digits", () => {
    expect(formatHoursWords(270)).toBe("4 h 30");
    expect(formatHoursWords(65)).toBe("1 h 05");
    expect(formatHoursWords(10560)).toBe("176 h");
    expect(formatHoursWords(0)).toBe("0 h");
  });
});
