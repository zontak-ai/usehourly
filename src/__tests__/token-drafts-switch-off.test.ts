import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TokenRow } from "@/components/token-row";
import { feature } from "@/lib/features";

type RowProps = Parameters<typeof TokenRow>[0];

const token: RowProps["token"] = {
  id: "t1",
  name: "Claude Code",
  prefix: "uh_4f2a",
  access: "write",
  state: "active",
  last_used_at: null,
  expires_at: null,
  draftsOnly: true,
};

const base = { token, confirming: false, busy: false, onAsk: vi.fn(), onCancel: vi.fn(), onDelete: vi.fn() };

describe("Token card with agentInbox off (its real value): the card looks as it does today", () => {
  it("draws an active token the same with or without onDraftsOnly, with no box and no hint", () => {
    expect(feature("agentInbox")).toBe(false);
    const withSwitch = renderToStaticMarkup(createElement(TokenRow, { ...base, onDraftsOnly: vi.fn() }));
    const without = renderToStaticMarkup(createElement(TokenRow, base));
    expect(withSwitch).not.toContain('type="checkbox"');
    expect(withSwitch).not.toContain("Drafts only");
    expect(withSwitch).not.toContain("Time from this token waits for your OK");
    expect(withSwitch).toBe(without);
  });
});
