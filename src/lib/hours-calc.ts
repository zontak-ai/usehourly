import { formatDecimalHours, formatDuration, parseDuration } from "@/lib/duration";
import { minutesAfterMidnight, minutesBetween } from "@/lib/time-of-day";

/** `reading` says how the line was read. It and `minutes` are null when the line was not read. */
export type CalcLine = { text: string; minutes: number | null; reading: string | null };

const HALF_DAY = 12 * 60;
const DAY = 2 * HALF_DAY;

// A range is two times joined by "-", "–" or "to", such as "9-12" or "9 AM to 5:30 PM". Spaces inside a number are
// not removed first, so "1 2-3" is not read.
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm)?`;
const RANGE = new RegExp(String.raw`^${TIME}\s*(?:-|–|to)\s*${TIME}$`, "i");

/** One side of a range: its minutes after midnight, the hour as typed and whether am or pm was typed. */
type RangeTime = { at: number; typedHour: number; hasAmPm: boolean };

function readTime(hourText: string, minuteText = "00", amPm?: string): RangeTime | null {
  const typedHour = Number(hourText);
  if (amPm && (typedHour < 1 || typedHour > 12)) return null;
  const hour = amPm ? (typedHour % 12) + (amPm.toLowerCase() === "pm" ? 12 : 0) : typedHour;
  const at = minutesAfterMidnight(`${hour}:${minuteText}`);
  return at === null ? null : { at, typedHour, hasAmPm: Boolean(amPm) };
}

const isTwelveHour = ({ typedHour }: RangeTime) => typedHour >= 1 && typedHour <= 12;

/**
 * When the range starts and how long it is, or null when it can mean more than one length.
 * The rules text in `components/hours-calculator.tsx` states these steps, so change both together.
 */
function measureRange(start: RangeTime, end: RangeTime): { startsAt: number; minutes: number } | null {
  // The same time twice can mean 0, 12 or 24 hours, so it is refused, here and in the last step.
  if (!start.hasAmPm && !end.hasAmPm && start.at === end.at) return null;
  // A time without am or pm is ambiguous only when both hours can be on a 12-hour clock: "19:00-07:30" is a night
  // shift, not 30 minutes. The range then ends the next time a 12-hour clock shows the end.
  if ((!start.hasAmPm || !end.hasAmPm) && isTwelveHour(start) && isTwelveHour(end)) {
    const minutes = minutesBetween(start.at, end.at) % HALF_DAY || HALF_DAY;
    // An end with am or pm is fixed, so the start is counted back from it.
    const startsAt = end.hasAmPm ? (end.at - minutes + DAY) % DAY : start.at;
    return { startsAt, minutes };
  }
  const minutes = minutesBetween(start.at, end.at);
  return minutes === 0 ? null : { startsAt: start.at, minutes };
}

function readRange(text: string): { minutes: number; reading: string } | null {
  const match = RANGE.exec(text);
  if (!match) return null;
  const [, startHour, startMinute, startAmPm, endHour, endMinute, endAmPm] = match;
  const start = readTime(startHour, startMinute, startAmPm);
  const end = readTime(endHour, endMinute, endAmPm);
  const range = start && end && measureRange(start, end);
  if (!range) return null;
  const { startsAt, minutes } = range;
  const endsAt = startsAt + minutes;
  const nextDay = endsAt >= DAY ? " the next day" : "";
  const reading = `${formatDuration(startsAt)} to ${formatDuration(endsAt % DAY)}${nextDay}, ${formatDuration(minutes)}`;
  return { minutes, reading };
}

function readLine(text: string): CalcLine {
  // A length of time is tried first, so a line is never read as a range when it is a length.
  const length = parseDuration(text);
  if (length !== null) return { text, minutes: length, reading: formatDuration(length) };
  return { text, ...(readRange(text) ?? { minutes: null, reading: null }) };
}

/**
 * One line per entry: a length of time ("1:30", "2h", "45m", "1.5") or a from-to range ("9-12", "9am to 5pm").
 * Blank lines are ignored; unreadable ones are flagged.
 */
export function readLines(input: string): CalcLine[] {
  return input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(readLine);
}

export function summarize(lines: CalcLine[], rate: number | null) {
  const good = lines.filter((l): l is CalcLine & { minutes: number } => l.minutes !== null);
  const minutes = good.reduce((s, l) => s + l.minutes, 0);
  return {
    minutes,
    unreadable: lines.filter((l) => l.minutes === null).map((l) => l.text),
    clock: formatDuration(minutes),
    decimal: formatDecimalHours(minutes),
    amountCents: rate !== null && rate >= 0 ? Math.round((minutes * Math.round(rate * 100)) / 60) : null,
  };
}
