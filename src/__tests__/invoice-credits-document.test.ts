import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { InvoiceDocument } from "@/components/invoice-document";
import { FREE_HOURS_REASON } from "@/lib/invoice-credits";

import { pdfSnapshot } from "./helpers/invoice-snapshot";
import { readFileSync } from "node:fs";

const html = (over: Parameters<typeof pdfSnapshot>[0]) =>
  renderToStaticMarkup(createElement(InvoiceDocument, { s: pdfSnapshot(over), paidDate: null }));

describe("a saved invoice with credits, drawn as the client's shared link page draws it (no provider, no browser)", () => {
  it("shows the credit rows, the Subtotal and the lower Total in the invoice's own currency", () => {
    const out = html({
      credits: [
        {
          kind: "credit",
          projectId: "p1",
          reason: "counted too high on one day",
          minutes: 0,
          rateCents: 0,
          amountCents: 2000,
        },
        {
          kind: "freeHours",
          projectId: "p1",
          reason: FREE_HOURS_REASON,
          minutes: 30,
          rateCents: 10000,
          amountCents: 5000,
        },
      ],
      subtotalCents: 8000,
      totalCents: 8000,
    });
    expect(out).toContain("counted too high on one day");
    expect(out).toContain("−£20.00");
    expect(out).toContain(FREE_HOURS_REASON);
    expect(out).toContain("−£50.00");
    expect(out).toContain("Subtotal");
    expect(out).toContain("£80.00");
  });

  it("an old invoice without credits has no Subtotal row and no credit rows", () => {
    const out = html({});
    expect(out).not.toContain("Subtotal");
    expect(out).not.toContain("−£");
    expect(out).toContain("£150.00");
  });

  it("#1319: a line and a free-hours row say their hours and rate under the name; a money credit does not", () => {
    const out = html({
      currency: "USD",
      lines: [{ projectId: "p1", project: "Website", minutes: 930, rateCents: 9500, amountCents: 147250 }],
      credits: [
        {
          kind: "credit",
          projectId: "p1",
          reason: "counted too high on one day",
          minutes: 0,
          rateCents: 9500,
          amountCents: 2000,
        },
        {
          kind: "freeHours",
          projectId: "p1",
          reason: FREE_HOURS_REASON,
          minutes: 30,
          rateCents: 9500,
          amountCents: 4750,
        },
      ],
    });
    expect(out).toContain("15.50 h at $95.00/h");
    expect(out).toContain("0.50 h at $95.00/h");
    expect(out.match(/ h at /g)).toHaveLength(2);
  });

  it("#1319: the time detail counts one entry in the singular and two in the plural", () => {
    const entry = { date: "2026-10-05", project: "Website", note: "", minutes: 45 };
    const text = (detail: (typeof entry)[]) => html({ includeDetail: true, detail }).replaceAll("<!-- -->", "");
    expect(text([entry])).toContain("Time detail (1 entry)");
    expect(text([entry, { ...entry, date: "2026-10-06" }])).toContain("Time detail (2 entries)");
  });

  it("the credit rows file does not call a client-module hook (the shared page draws it on the server)", () => {
    const source = readFileSync("src/components/invoice-credit-rows.tsx", "utf8");
    expect(source).not.toContain("currency-provider");
    expect(source).not.toContain("useMoney");
  });
});
