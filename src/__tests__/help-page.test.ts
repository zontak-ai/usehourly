import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import HelpPage from "@/app/(main)/help/page";

/** The Help page as it opens from an address, signed out. Only the address bar, the session and the mutation hook are faked. */

const browser = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(browser.search) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/trpc", () => ({
  trpc: { help: { ask: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) } } },
}));

const NO_TOPIC = "Short answers to common questions. Search finds the rest.";

/** Opens /help with this query string. As in Next.js, a repeated key reaches the page as an array. */
async function open(search: string) {
  browser.search = search;
  const values = new URLSearchParams(search).getAll("q");
  const q = values.length > 1 ? values : values[0];
  return renderToStaticMarkup(await HelpPage({ searchParams: Promise.resolve({ q }) }));
}

const searchBoxValue = (markup: string) => /<input[^>]*\bvalue="([^"]*)"/.exec(markup)?.[1];

describe("opening the Help page from an address", () => {
  it("#1113: a repeated q shows the page with the first value in the line and in the search box", async () => {
    const markup = await open("q=a&q=b");
    expect(markup).toContain("You came here looking for “a”.");
    expect(searchBoxValue(markup)).toBe("a");
  });

  it("one q shows that word in the line and in the search box", async () => {
    const markup = await open("q=timer");
    expect(markup).toContain("You came here looking for “timer”.");
    expect(searchBoxValue(markup)).toBe("timer");
  });

  it.each([
    ["no q", ""],
    ["a blank q", "q=%20%20"],
  ])("%s shows the general line", async (_name, search) => {
    const markup = await open(search);
    expect(markup).toContain(NO_TOPIC);
    expect(markup).not.toContain("You came here looking for");
  });
});
