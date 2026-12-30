import { createElement } from "react";

import * as htmlParser from "next/dist/compiled/node-html-parser";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import LandingPage, { metadata } from "@/app/(landing)/page";
import { APP_CONFIG } from "@/config/app-config";
import { LANDING_JSON_LD } from "@/lib/landing-json-ld";

/** The homepage as a visitor gets it (issue 875): the agent first, typing second, and only claims that are true. */

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/app/(main)/dashboard/_components/header/theme-switcher", () => ({ ThemeSwitcher: () => null }));

const html = renderToStaticMarkup(createElement(LandingPage));
// A parser, never a regex on HTML (CodeQL js/bad-tag-filter). Scripts are left out: a visitor does not read them.
const page = htmlParser.parse(html, { blockTextElements: { script: false } });
type Node = typeof page;
const texts = (selector: string, within: Node = page) => within.querySelectorAll(selector).map((el) => el.text.trim());
/** Where each link with exactly these words goes. */
const linksNamed = (words: string, within: Node = page) =>
  within
    .querySelectorAll("a")
    .filter((a) => a.text.trim() === words)
    .map((a) => a.getAttribute("href"));

describe("the homepage", () => {
  it("opens with the promise, both ways in, and a word for people without an agent", () => {
    expect(texts("h1")).toEqual(["Your agent keeps your timesheet. You say yes."]);
    const [hero] = page.querySelectorAll("section");
    expect(hero.text).toContain("Free, open source, agent-first");
    expect(hero.text).toContain("No agent? It is still the fastest timesheet to type in.");
    expect(texts("button", hero)).toEqual(["Try the demo, no sign-up"]);

    const agentsPage = ["/auth/v2/register?next=%2Fdashboard%2Fagents"];
    expect(linksNamed("Connect your agent")).toEqual(agentsPage);
    expect(linksNamed("Connect your agent", hero)).toEqual(agentsPage);
  });

  it("then shows the three steps, the two doors and the four promises, in that order", () => {
    const headings = [...texts("h2"), ...texts("h3")];
    const expected = [
      "Three steps. One of them is yours.",
      "Come in as a person or as an agent.",
      "Ask it in your own words.",
      "See it working.",
      "Free. Open. Honest.",
    ];
    expect(headings.filter((h) => expected.includes(h))).toEqual(expected);
    for (const title of [
      ...["Connect your agent", "It drafts with proof", "You say yes"],
      ...["Free, really", "Open source", "Private by design", "Still a timesheet"],
    ]) {
      expect(headings).toContain(title);
    }
  });

  it("gives people an account and agents the two commands, each once and with a Copy button", () => {
    const [people, agents] = page.querySelectorAll("article");
    expect(linksNamed("Create a free account", people)).toEqual(["/auth/v2/register"]);
    for (const command of [
      "claude mcp add --transport http usehourly https://usehourly.app/api/mcp",
      "claude mcp login usehourly",
    ]) {
      expect(agents.text).toContain(`${command}Copy`);
      expect(page.text.split(command)).toHaveLength(2); // once on the page
    }
  });

  it("draws an Inbox whose times add up, with nothing in it to press", () => {
    const [picture] = page.querySelectorAll("figure");
    const minutes = [...picture.text.matchAll(/(\d+):(\d\d)/g)].map((m) => Number(m[1]) * 60 + Number(m[2]));
    const [total, ...drafts] = minutes;
    expect(picture.text).toContain("3:45 waiting · 3 drafts");
    expect(drafts).toEqual([90, 45, 90]);
    expect(total).toBe(225);
    expect(picture.querySelectorAll("button, a")).toHaveLength(0);
    expect(picture.getAttribute("role")).toBe("img");
    expect(picture.getAttribute("aria-label")).toMatch(/^The Inbox in UseHourly: 3 drafts from an agent, 3:45 in all/);
  });

  it("#1332: counts the screens it shows", () => {
    const [section] = page.querySelectorAll("#see-it");
    expect(section.text).toContain("Three real screens");
    expect(texts('[role="tab"]', section)).toEqual(["Time", "Inbox", "Invoices"]);
  });

  it("promises proof only when there is some, and approval only by the person", () => {
    expect(page.text).toContain("with proof of what it did when it has any");
    expect(page.text).toContain("with proof of the work when it has any");
    expect(page.text).toContain("an agent cannot approve time");
  });

  it("says the same to search engines and on pages without a title of their own", () => {
    const title = "UseHourly: your agent keeps your timesheet. You say yes.";
    expect(metadata.title).toBe(title);
    expect(APP_CONFIG.meta.title).toBe(title);
    expect(LANDING_JSON_LD.description).toMatch(/^Your agent keeps your timesheet\. You say yes\. /);
    for (const words of [metadata.description, APP_CONFIG.meta.description, LANDING_JSON_LD.description]) {
      expect(words).toMatch(/drafts your time, with proof when it has any.*you approve it/i);
    }
    expect(LANDING_JSON_LD.featureList[0]).toMatch(/^MCP server: your AI agent drafts your time/);
    expect(LANDING_JSON_LD.featureList[1]).toMatch(/^Inbox: /);
    expect(html).not.toMatch(/intuitive time tracking/i);
  });
});
