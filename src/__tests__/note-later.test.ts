import { describe, expect, it } from "vitest";

import { needsNote } from "@/lib/note-later";
import { PENDING_PREFIX } from "@/lib/optimistic-entries";

const e = (id: string, note = "", started_at: string | null = null) => ({ id, note, started_at });

describe("log first, note later: which entries still need a note", () => {
  it("counts stopped, confirmed entries whose note is empty or only spaces", () => {
    expect(needsNote(e("a"))).toBe(true);
    expect(needsNote(e("b", "   \n "))).toBe(true);
    expect(needsNote(e("c", "Homepage"))).toBe(false);
    // A running timer is not finished; a row still on its way has no id the server knows.
    expect(needsNote(e("d", "", "2026-10-24T09:00:00Z"))).toBe(false);
    expect(needsNote(e(`${PENDING_PREFIX}x`))).toBe(false);
  });
});
