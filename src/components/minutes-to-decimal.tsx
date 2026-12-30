"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { formatDecimalHours } from "@/lib/duration";
import { count } from "@/lib/plural";

/** Digits only: "1,000" and "1.000" can mean 1 or 1000, and there are no part minutes. */
function wholeMinutes(text: string): number | null {
  const trimmed = text.trim();
  const minutes = Number(trimmed);
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(minutes) ? minutes : null;
}

/** A box for any number of minutes and their decimal hours. */
export function MinutesToDecimal() {
  const [text, setText] = useState("50");
  const minutes = wholeMinutes(text);
  return (
    <div className="bg-card space-y-3 rounded-xl border p-5">
      <div className="space-y-2">
        <label htmlFor="md-minutes" className="block text-sm font-medium">
          Minutes
        </label>
        <Input
          id="md-minutes"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-11 max-w-40 text-base md:text-base"
        />
      </div>
      <div aria-live="polite">
        {minutes === null ? (
          <p>Write the minutes as a whole number, such as 135.</p>
        ) : (
          <p className="tabular-nums">
            {`${count(minutes, "minute")} is `}
            <strong>{`${formatDecimalHours(minutes)} hours`}</strong>
          </p>
        )}
      </div>
    </div>
  );
}
