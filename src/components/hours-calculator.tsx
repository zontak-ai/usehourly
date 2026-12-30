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
          placeholder={"1:30\n2h\n45m\n1.5"}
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
    </div>
  );
}
