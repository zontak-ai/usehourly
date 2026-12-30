"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { readLines, summarize } from "@/lib/hours-calc";
import { formatMoney } from "@/lib/money";
import { count, word } from "@/lib/plural";

/** The unread lines the message quotes; the rest are only counted ("and 2 more"). */
const MAX_QUOTED_LINES = 3;

/** Says which lines were left out of the total, as typed. */
function leftOutMessage(unread: string[]) {
  const quoted = unread.slice(0, MAX_QUOTED_LINES).map((line) => `"${line}"`);
  const unquotedCount = unread.length - quoted.length;
  if (unquotedCount > 0) quoted.push(`and ${unquotedCount} more`);
  const subject = count(unread.length, "line");
  return `${subject} couldn't be read and ${word(unread.length, "was", "were")} left out: ${quoted.join(", ")}.`;
}

export function HoursCalculator({ initialText = "1:30\n2h\n45m\n1.25" }: { initialText?: string }) {
  const [text, setText] = useState(initialText);
  const [rate, setRate] = useState("");
  const lines = readLines(text);
  const rateNum = rate.trim() === "" || Number.isNaN(Number(rate)) ? null : Number(rate);
  const total = summarize(lines, rateNum);

  return (
    <div className="bg-card grid gap-6 rounded-xl border p-5 sm:grid-cols-2">
      <div className="space-y-2">
        <label htmlFor="hc-times" className="text-sm font-medium">
          One time per line
        </label>
        <Textarea
          id="hc-times"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          className="field-sizing-fixed p-3 font-mono text-base md:text-base"
          placeholder={"1:30\n2h\n45m\n1.5\n9-12"}
        />
        <label htmlFor="hc-rate" className="block text-sm font-medium">
          Hourly rate (optional, USD)
        </label>
        <Input
          id="hc-rate"
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          className="h-11 text-base md:text-base"
          placeholder="85"
        />
      </div>
      <div className="space-y-3">
        {/* The list below is outside the live region, so a screen reader does not read it at each key press. */}
        <div className="space-y-3" aria-live="polite">
          <p className="text-muted-foreground text-sm">Total</p>
          <p className="text-4xl font-semibold tabular-nums">{total.decimal} hours</p>
          <p className="text-lg tabular-nums">{total.clock} (hours:minutes)</p>
          {total.amountCents !== null && (
            <p className="text-lg tabular-nums">Amount: {formatMoney(total.amountCents, "USD")}</p>
          )}
          {total.unreadable.length > 0 && (
            <p className="text-destructive text-sm [overflow-wrap:anywhere]">{leftOutMessage(total.unreadable)}</p>
          )}
        </div>
        <ul aria-label="How each line was read" className="space-y-1 text-sm tabular-nums">
          {lines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows hold no state, and two typed lines can be equal
            <li key={i} className="flex flex-wrap justify-between gap-x-4 [overflow-wrap:anywhere]">
              <span className="text-muted-foreground">{line.text}</span>
              <span>{line.reading ?? "left out"}</span>
            </li>
          ))}
        </ul>
        {/* These sentences state the steps of `measureRange` in `lib/hours-calc.ts`: change both together. */}
        <div className="text-muted-foreground space-y-1 text-sm">
          <p>
            Without am or pm, when both hours are 1 to 12, an end before the start gets 12 hours added: 9-5 is 9:00 to
            17:00.
          </p>
          <p>
            Without am or pm, when an hour is 0 or 13 to 23, an end before the start is on the next day: 22:00-01:00
            goes past midnight.
          </p>
          <p>
            With am or pm on one time only, the other time is the one that gives the shorter range: 1-5pm is 13:00 to
            17:00.
          </p>
        </div>
      </div>
    </div>
  );
}
