import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TokenRow } from "@/components/token-row";

const HINT = "Time from this agent waits for your OK";

type RowProps = Parameters<typeof TokenRow>[0];

const token = (over: Partial<RowProps["token"]> = {}): RowProps["token"] => ({
  id: "t1",
  name: "Claude Code",
  prefix: "uh_4f2a",
  access: "write",
  state: "active",
  last_used_at: null,
  expires_at: null,
  draftsOnly: false,
  ...over,
});

const baseProps = {
  confirming: false,
  busy: false,
  onAsk: vi.fn(),
  onCancel: vi.fn(),
  onTurnOff: vi.fn(),
  onDelete: vi.fn(),
};

/** The row as the Agents page draws it, with the Drafts only handler given. */
const row = (t: RowProps["token"]) =>
  renderToStaticMarkup(createElement(TokenRow, { ...baseProps, token: t, onDraftsOnly: vi.fn() }));

/** The row as another caller draws it, with no Drafts only handler. */
const rowWithoutSwitch = (t: RowProps["token"]) =>
  renderToStaticMarkup(createElement(TokenRow, { ...baseProps, token: t }));

const box = (markup: string) => markup.match(/<input[^>]*>/)?.[0] ?? "";

describe("Token card: the 'Drafts only' box per token", () => {
  it("shows a ticked box, its label and the hint for an active drafts-only token", () => {
    const out = row(token({ draftsOnly: true }));
    expect(box(out)).toContain('type="checkbox"');
    expect(box(out)).toContain('checked=""');
    expect(box(out)).not.toContain("disabled");
    expect(out).toContain("Drafts only</label>");
    expect(out).toContain(`text-muted-foreground text-xs">${HINT}</p>`);
    const hintId = out.match(/<p id="([^"]+)"[^>]*>Time from/)?.[1];
    expect(box(out)).toContain(`aria-describedby="${hintId}"`);
  });

  it("shows the box without a tick for an active token that saves at once", () => {
    const out = row(token({ draftsOnly: false }));
    expect(box(out)).toContain('type="checkbox"');
    expect(box(out)).not.toContain("checked");
    expect(out).toContain("Drafts only</label>");
  });

  it("shows no box on a revoked token", () => {
    const out = row(token({ state: "revoked", draftsOnly: true }));
    expect(out).not.toContain('type="checkbox"');
    expect(out).not.toContain("Drafts only");
    expect(out).not.toContain(HINT);
  });

  it("shows no box for an agent that may only read, because it can log nothing", () => {
    const out = row(token({ access: "read", draftsOnly: true }));
    expect(out).not.toContain('type="checkbox"');
    expect(out).not.toContain(HINT);
  });

  it.each([
    { access: "read", draftsOnly: true, says: "Read" },
    { access: "write", draftsOnly: true, says: "Read and draft" },
    { access: "write", draftsOnly: false, says: "Read and write" },
  ])("says $says for access $access with Drafts only $draftsOnly", ({ says, ...over }) => {
    expect(row(token(over))).toContain(`>${says}</span>`);
  });

  it("offers Turn off on an active row, and Delete on one that is turned off or expired", () => {
    const active = row(token());
    expect(active).toContain('aria-label="Turn off Claude Code"');
    expect(active).not.toContain("Delete");
    for (const [state, word] of [
      ["revoked", "Turned off"],
      ["expired", "Expired"],
    ]) {
      const out = row(token({ state }));
      expect(out).toContain(`>${word}</span>`);
      expect(out).toContain('aria-label="Delete Claude Code"');
      expect(out).not.toContain('aria-label="Turn off');
    }
  });

  it("shows no box when the card gives no onDraftsOnly", () => {
    const out = rowWithoutSwitch(token({ draftsOnly: true }));
    expect(out).not.toContain('type="checkbox"');
    expect(out).not.toContain("Drafts only");
  });
});
