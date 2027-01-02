import { describe, expect, it } from "vitest";

import { readdirSync, readFileSync } from "node:fs";

/** One shared section made UI jobs in line conflict (issue 1444): each screen has its own spec file. */
const PAGE_RULE =
  'The rules of one screen are in a file of their own, `docs/ui-spec/pages/<screen>.md`: update the file of the screen you change; a new screen gets a new file and a link under "Per page" in `docs/ui-spec.md`.';

const SPEC = "docs/ui-spec.md";
const PAGES = "docs/ui-spec/pages";
const HEADING = /^## Per page.*$/m;
const LINK_LINE = /^- \[([^\]]+)\]\(ui-spec\/pages\/([a-z-]+\.md)\)$/;

const read = (path: string) => readFileSync(path, "utf8");

/** The lines of the "Per page" section; fails when the spec has no such section. */
function perPageLines(spec: string): string[] {
  const afterHeading = spec.split(HEADING)[1];
  if (afterHeading === undefined) throw new Error(`${SPEC} has no "## Per page" section`);
  return (afterHeading.split(/^## /m)[0] ?? "").split("\n");
}

const pageLinks = (spec: string) =>
  perPageLines(spec).flatMap((line) => {
    const [, label, file] = LINK_LINE.exec(line) ?? [];
    return label && file ? [{ label, file }] : [];
  });

/** One message for each line of "Per page" that belongs in a screen's own file. */
function screenEntries(spec: string): string[] {
  const links = pageLinks(spec);
  return perPageLines(spec)
    .filter((line) => line.trim() !== "" && line !== PAGE_RULE && !LINK_LINE.test(line))
    .map((line) => {
      const title = /\*\*(.+?)\*\*/.exec(line)?.[1] ?? "";
      const link = links.find(({ label }) => title.startsWith(label));
      const where = link ? `Write it in ${PAGES}/${link.file}.` : PAGE_RULE;
      return `${SPEC} holds a screen entry, "${line.slice(0, 60)}". ${where}`;
    });
}

/** The real spec with one more entry at the top of "Per page". */
const specWith = (entry: string) => read(SPEC).replace(HEADING, (heading) => `${heading}\n${entry}`);

describe("one UI spec file per screen (issue 1444)", () => {
  it("keeps every screen entry out of the shared spec", () => {
    expect(screenEntries(read(SPEC))).toEqual([]);
  });

  it("names the screen's file for an entry added back to the shared spec", () => {
    expect(screenEntries(specWith("- **Clients (new bar):** a second bar."))).toEqual([
      expect.stringContaining(`${PAGES}/clients.md`),
    ]);
  });

  it("states the rule for an entry of a screen that has no file yet", () => {
    expect(screenEntries(specWith("- **Quarterly report:** a new screen."))).toEqual([
      expect.stringContaining(PAGE_RULE),
    ]);
  });

  it("links each screen file once, under the title the file starts with", () => {
    const links = pageLinks(read(SPEC));

    expect(links.map(({ file }) => file).sort(), PAGE_RULE).toEqual(readdirSync(PAGES).sort());
    for (const { label, file } of links) {
      expect(read(`${PAGES}/${file}`).split("\n", 1)[0], file).toBe(`# ${label}`);
    }
  });

  it.each(["CLAUDE.md", SPEC])("%s states the rule", (path) => {
    expect(read(path)).toContain(PAGE_RULE);
  });
});
