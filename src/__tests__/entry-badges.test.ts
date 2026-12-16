import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EntryBadges } from "@/components/day/entry-badges";

type Entry = Parameters<typeof EntryBadges>[0]["entry"];

const html = (entry: Entry) => renderToStaticMarkup(createElement(EntryBadges, { entry }));

// React's server render puts a comment marker between "by " and the name.
const text = (markup: string) => markup.replace(/<!-- -->/g, "");

describe("EntryBadges: the 'by <token>' mark on entries an access token logged", () => {
  it("shows 'by Flow' with its label on an entry the Flow token logged", () => {
    const out = html({ logged_by: "Flow", author_id: null, invoice_id: null });
    expect(out).toContain('aria-label="Logged by the access token Flow"');
    expect(out).toContain('role="img"');
    expect(out).toContain('title="by Flow"');
    expect(text(out).match(/<span[^>]*>([^<]*)<\/span>/)?.[1]).toBe("by Flow");
    expect(out).not.toContain("Invoiced");
  });

  it("shows no mark on an entry the person logged (logged_by null)", () => {
    const out = html({ logged_by: null, author_id: null, invoice_id: null });
    expect(out).toBe("");
    expect(out).not.toContain("by ");
    expect(out).not.toContain("Logged by the access token");
  });

  it("shows no mark on an older entry that has no logged_by field", () => {
    expect(html({ invoice_id: null })).toBe("");
  });
});
