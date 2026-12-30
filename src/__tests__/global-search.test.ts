import { describe, expect, it } from "vitest";

import { feature } from "@/lib/features";
import {
  allPages,
  entryResults,
  groupResults,
  invoiceResults,
  matchClientsAndProjects,
  matchesAll,
  matchPagesAndSettings,
} from "@/lib/global-search";

const clients = [
  {
    id: "c1",
    name: "Acme Studio",
    projects: [
      { id: "p1", name: "Website" },
      { id: "p2", name: "Brand refresh" },
    ],
  },
  { id: "c2", name: "Fable Labs", projects: [{ id: "p3", name: "Mobile app" }] },
];

/** A person types a few letters in the top bar and finds what they meant, wherever it lives. */
describe("global search", () => {
  it("finds the API tokens by any of the words people use for them", () => {
    for (const q of ["api key", "API token", "authentication", "api token authentication", "access token", "keys"]) {
      const found = matchPagesAndSettings(q).find((r) => r.title === "API tokens");
      expect(found?.href, q).toBe("/dashboard/agents");
    }
  });

  it("finds the Agents page by what a person wants to do there", () => {
    for (const q of ["agents", "connect ai", "turn off", "assistant"]) {
      expect(matchPagesAndSettings(q), q).toContainEqual(
        expect.objectContaining({ group: "Pages", title: "Agents", href: "/dashboard/agents" }),
      );
    }
    expect(matchPagesAndSettings("claude").map((r) => r.href)).toEqual(["/dashboard/agents"]);
  });

  it("matches the start of every typed word, ignoring case and punctuation", () => {
    expect(matchesAll("pass", "Change password")).toBe(true);
    expect(matchesAll("change pass", "Change password")).toBe(true);
    expect(matchesAll("  DATA!! ", "Your data")).toBe(true);
    expect(matchesAll("ssword", "Change password")).toBe(false); // the start of a word, not any part
    expect(matchesAll("", "anything")).toBe(false);
  });

  it("finds pages and settings from words in their names or keywords", () => {
    const titles = (q: string) => matchPagesAndSettings(q).map((r) => r.title);
    expect(titles("week")).toContain("Time"); // Week and Today live on Time now (issue 676)
    expect(titles("today")).toContain("Time");
    expect(titles("month")).toContain("Time"); // the pages' names until issue 878
    for (const q of ["year summary", "taxes"]) {
      expect(
        matchPagesAndSettings(q).map((r) => [r.title, r.href]),
        q,
      ).toEqual([["Tax year", "/dashboard/report?period=tax"]]);
    }
    expect(titles("unpaid")).toContain("Totals");
    expect(titles("password")).toContain("Change password");
    expect(titles("currency")).toContain("Currency");
    expect(titles("delete")).toEqual(["Delete account"]);
    expect(titles("zzzz")).toEqual([]);
    const pw = matchPagesAndSettings("password").find((r) => r.title === "Change password");
    expect(pw?.href).toBe("/dashboard/account#account"); // a setting scrolls to its section
    expect(pw?.group).toBe("Settings");
  });

  it("lists the pages in the menu's order", () => {
    const always = allPages().filter((p) => p.title !== "Team"); // Team is there only with its feature
    // "Tax year" is not in the menu: it is a view of Totals that search can open on its own.
    const names = [
      "Inbox",
      "Time",
      "Invoices",
      "New invoice",
      "Clients",
      "Totals",
      "Tax year",
      "Agents",
      "Account",
      "Help",
    ];
    expect(always.map((p) => p.title)).toEqual(names);
  });

  it("never offers a page or setting whose feature is hidden in this release", () => {
    const titles = (q: string) => matchPagesAndSettings(q).map((r) => r.title);
    expect(titles("xero").includes("Send invoices to Xero or QuickBooks")).toBe(feature("accountingExport"));
    expect(titles("team").includes("Team")).toBe(feature("team"));
    expect(allPages().some((p) => p.href === "/dashboard/team")).toBe(feature("team"));
    expect(titles("friday").includes("Friday reminder email")).toBe(feature("weeklyReminder"));
    expect(titles("toggl").length > 0).toBe(feature("importTime"));
    expect(titles("polish").length > 0).toBe(feature("aiPolish"));
    expect(titles("copy on this device").length > 0).toBe(feature("localFirst")); // "Log out on all devices" is not it
  });

  it("a sample-data account is not offered the password, the tokens or deleting (its Account page has none)", () => {
    const titles = (q: string, demo: boolean) => matchPagesAndSettings(q, { demo }).map((r) => r.title);
    for (const [q, title] of [
      ["password", "Change password"],
      ["api token", "API tokens"],
      ["delete", "Delete account"],
      ["claude", "Connect an AI assistant"],
    ]) {
      expect(titles(q, false), q).toContain(title);
      expect(titles(q, true), q).not.toContain(title);
    }
    expect(titles("currency", true)).toContain("Currency"); // the rest is still found
  });

  it("finds dark mode by the words people use, and choosing it switches the look instead of going somewhere", () => {
    for (const q of ["dark", "dark mode", "light", "theme", "night"]) {
      const hit = matchPagesAndSettings(q).find((r) => r.title === "Dark mode");
      expect(hit?.action, q).toBe("toggle-theme");
    }
    expect(matchPagesAndSettings("dark", { demo: true }).map((r) => r.title)).toContain("Dark mode");
  });

  it("finds each free tool and their list by name, also in a sample-data account", () => {
    for (const [q, title, href] of [
      ["calculator", "Hours calculator", "/tools/hours-calculator"],
      ["hours calculator", "Hours calculator", "/tools/hours-calculator"],
      ["time between", "Time between two times", "/tools/time-between"],
      ["minutes to decimal", "Minutes to decimal hours", "/tools/minutes-to-decimal"],
      ["time zone", "Time in another time zone", "/tools/time-zone"],
      ["free tools", "Free tools", "/tools"],
    ]) {
      for (const demo of [false, true]) {
        expect(matchPagesAndSettings(q, { demo }), q).toContainEqual(
          expect.objectContaining({ group: "Free tools", title, href }),
        );
      }
    }
    expect(allPages().filter((p) => p.href.startsWith("/tools"))).toEqual([]);
    const mixed = [...matchClientsAndProjects("acme", clients), ...matchPagesAndSettings("time zone")];
    expect(groupResults(mixed).map((g) => g.group)).toEqual(["Free tools", "Clients and projects"]);
  });

  it("finds clients and projects by name, a project with its client under it", () => {
    expect(matchClientsAndProjects("acme", clients).map((r) => r.title)).toEqual(["Acme Studio"]);
    const hit = matchClientsAndProjects("brand", clients);
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ title: "Brand refresh", detail: "Acme Studio", href: "/dashboard/clients" });
    expect(matchClientsAndProjects("nothing", clients)).toEqual([]);
  });

  it("an entry result opens that entry's day on Today; an invoice opens Invoices", () => {
    const e = entryResults(
      [{ id: "e1", date: "2026-10-19", minutes: 90, note: "Invoice maths", project: "Website", client: "Acme" }],
      (m) => `${m / 60}h`,
    );
    expect(e[0]).toMatchObject({
      title: "Invoice maths",
      href: "/dashboard/month?date=2026-10-19",
      detail: "2026-10-19 · 1.5h · Website, Acme",
    });
    expect(
      entryResults([{ id: "e2", date: "2026-10-20", minutes: 30, note: "", project: "P", client: "C" }], String)[0]
        .title,
    ).toBe("(no description)");
    expect(invoiceResults([{ id: "i1", number: "INV-2026-001", client_name: "Acme" }])[0]).toMatchObject({
      title: "INV-2026-001",
      href: "/dashboard/invoices",
    });
  });

  it("groups results in a fixed order and leaves out empty groups", () => {
    const mixed = [
      ...invoiceResults([{ id: "i1", number: "INV-1", client_name: "Acme" }]),
      ...matchClientsAndProjects("acme", clients),
      ...matchPagesAndSettings("invoices").slice(0, 1),
    ];
    expect(groupResults(mixed).map((g) => g.group)).toEqual(["Pages", "Clients and projects", "Invoices"]);
    expect(groupResults([])).toEqual([]);
  });
});
