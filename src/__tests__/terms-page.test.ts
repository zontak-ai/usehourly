import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import TermsPage from "@/app/(main)/terms/page";

/** The terms page, as it opens from an address. */

const HEADING = "Terms of use</h1>";
const NORMAL_WIDTH = "max-w-3xl";

/** Opens /terms with this query string. As in Next.js, values arrive decoded and a repeated key is an array. */
async function open(search: string) {
  const values = new URLSearchParams(search).getAll("paper");
  const paper = values.length > 1 ? values : values[0];
  return renderToStaticMarkup(await TermsPage({ searchParams: Promise.resolve({ paper }) }));
}

describe("opening the terms page from an address", () => {
  it.each([
    ["#1137: an unknown paper", "paper=a5"],
    ["#1137: a repeated paper", "paper=a4&paper=letter"],
    ["#1137: a broken percent escape", "paper=%"],
    ["#1137: the name of a built-in object property", "paper=constructor"],
    ["an empty paper", "paper="],
    ["no paper", ""],
  ])("%s shows the terms at the normal width", async (_name, search) => {
    const markup = await open(search);
    expect(markup).toContain(HEADING);
    expect(markup).toContain(NORMAL_WIDTH);
  });

  it.each([
    ["paper=a4", "max-w-[calc(170mm+3rem)]"],
    ["paper=letter", "max-w-[calc(7in+3rem)]"],
  ])("%s shows the terms at that paper's text width", async (search, width) => {
    const markup = await open(search);
    expect(markup).toContain(HEADING);
    expect(markup).toContain(width);
    expect(markup).not.toContain(NORMAL_WIDTH);
  });
});
