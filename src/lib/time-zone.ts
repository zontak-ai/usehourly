/**
 * Time zones, worked out with `Intl` only: the date and clock time a moment has in a zone, the moment of a date and time
 * there, and a zone's name and UTC offset. Pure and free of server code, so the time zone converter runs it in the browser.
 */
import { minutesAfterMidnight } from "./time-of-day";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = 86_400_000;
const MINUTE = 60_000;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.length > 0 && tz.length <= 64;
  } catch {
    return false;
  }
}

/** The calendar date, weekday (0 = Sunday), hour (0 to 23) and minute it is at `now` in `timeZone`. */
export function localParts(
  now: Date,
  timeZone: string,
): { date: string; weekday: number; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS.indexOf(String(parts.weekday)),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** The clock, the everyday name and the UTC offset of a time zone at one moment. */
export function readZone(timeZone: string, moment: Date): { time: string; name: string; offset: string } {
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const namePart = (timeZoneName: "long" | "longOffset") =>
    new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName })
      .formatToParts(moment)
      .find((part) => part.type === "timeZoneName")?.value ?? "";
  // The offset reads "GMT+05:30", or plain "GMT" when there is none.
  const offset = namePart("longOffset").replace("GMT", "") || "+00:00";
  return { time: clock.format(moment), name: namePart("long"), offset };
}

/** How far the clocks of `timeZone` are ahead of UTC at `moment` (a whole minute), in milliseconds. */
function offsetAt(moment: number, timeZone: string): number {
  const { date, hour, minute } = localParts(new Date(moment), timeZone);
  return Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * MINUTE - moment;
}

/**
 * The moment at which the clocks of `timeZone` show `time` ("09:00") on `date` (YYYY-MM-DD), both already checked. Null
 * when the clocks skip that time. When they show it twice, the first of the two, with `isRepeated`.
 */
export function momentIn({
  date,
  time,
  timeZone,
}: {
  date: string;
  time: string;
  timeZone: string;
}): { moment: Date; isRepeated: boolean } | null {
  const minutes = minutesAfterMidnight(time) ?? Number.NaN; // NaN makes `Intl` throw below: never a wrong moment
  const asUtc = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  // A clock change shows as two different offsets a day before and a day after.
  const offsets = new Set([offsetAt(asUtc - DAY, timeZone), offsetAt(asUtc + DAY, timeZone)]);
  const matches = [...offsets]
    .map((offset) => asUtc - offset)
    .filter((candidate) => {
      const there = localParts(new Date(candidate), timeZone);
      return there.date === date && there.hour * 60 + there.minute === minutes;
    })
    .sort((a, b) => a - b);
  const [first] = matches;
  return first === undefined ? null : { moment: new Date(first), isRepeated: matches.length > 1 };
}
