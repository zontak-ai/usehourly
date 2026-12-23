import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import LandingPage, { metadata } from "@/app/(landing)/page";
import { APP_CONFIG } from "@/config/app-config";
import { LANDING_JSON_LD } from "@/lib/landing-json-ld";

/** The homepage as a visitor gets it (issue 875): the agent first, typing second, and only claims that are true. */

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/app/(main)/dashboard/_components/header/theme-switcher", () => ({ ThemeSwitcher: () => null }));

const html = renderToStaticMarkup(createElement(LandingPage));
const textOf = (part: string) =>
  part
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
const text = textOf(html);
const all = (tag: string) => [...html.matchAll(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`, "g"))].map((m) => m[0]);
const count = (words: string) => text.split(words).length - 1;

describe("the homepage", () => {
  it("opens with the promise, both ways in, and a word for people without an agent", () => {
    expect(all("h1").map(textOf)).toEqual(["Your agent keeps your timesheet. You say yes."]);
    const [hero] = all("section");
    expect(textOf(hero)).toContain("Free, open source, agent-first");
    expect(textOf(hero)).toContain("No agent? It is still the fastest timesheet to type in.");
    expect(hero).toMatch(/<button[^>]*>Try the demo, no sign-up<\/button>/);

    const connect = (part: string) => part.match(/<a [^>]*>Connect your agent<\/a>/g) ?? [];
    expect(connect(html)).toHaveLength(1);
    expect(connect(hero)[0]).toContain('href="/auth/v2/register?next=%2Fdashboard%2Fagents"');
  });

  it("then shows the three steps, the two doors and the four promises, in that order", () => {
    const headings = [...all("h2"), ...all("h3")].map(textOf);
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
      expect(headings.map((h) => h.trim())).toContain(title);
    }
  });

  it("gives people an account and agents the two commands, each once and with a Copy button", () => {
    const [people, agents] = all("article");
    expect(people).toMatch(/<a [^>]*href="\/auth\/v2\/register"[^>]*>Create a free account<\/a>/);
    for (const command of [
      "claude mcp add --transport http usehourly https://usehourly.app/api/mcp",
      "claude mcp login usehourly",
    ]) {
      expect(textOf(agents)).toContain(`${command}Copy`);
      expect(count(command)).toBe(1);
    }
  });

  it("draws an Inbox whose times add up, with nothing in it to press", () => {
    const [picture] = all("figure");
    const minutes = [...textOf(picture).matchAll(/(\d+):(\d\d)/g)].map((m) => Number(m[1]) * 60 + Number(m[2]));
    const [total, ...drafts] = minutes;
    expect(textOf(picture)).toContain("3:45 waiting · 3 drafts");
    expect(drafts).toEqual([90, 45, 90]);
    expect(total).toBe(225);
    expect(picture).not.toMatch(/<(button|a)[ >]/);
    expect(picture).toMatch(/^<figure role="img" aria-label="[^"]+"/);
  });

  it("promises proof only when there is some, and approval only by the person", () => {
    expect(text).toContain("with proof of what it did when it has any");
    expect(text).toContain("with proof of the work when it has any");
    expect(text).toContain("an agent cannot approve time");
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
