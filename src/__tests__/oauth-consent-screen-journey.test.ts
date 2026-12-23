import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import AuthorizePage from "@/app/(main)/oauth/authorize/page";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { authorizeParams, fakeDb, register } from "./helpers/oauth-world";

/**
 * The approve screen's words and markup (issue 1078), fed by the real oauth.inspect. Only the browser's side is faked:
 * the address bar and the query hook. The layout and the clicks are in e2e/oauth-consent.spec.ts.
 */

const browser = vi.hoisted(() => ({ search: "", useQuery: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(browser.search) }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    oauth: {
      inspect: { useQuery: browser.useQuery },
      decide: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) },
    },
  },
}));

const REDIRECT = "https://agent.example.test/connections/usehourly/callback?from=desktop&step=2";
const EMAIL = "jo@example.com"; // the account in fakeDb
const APP_NAME = "Desk Agent";

const render = () =>
  renderToStaticMarkup(createElement(AuthorizePage)).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

/** Opens the screen with an app's request, the way the browser does: the address, then the server's answer to it. */
async function open(over: Record<string, string> = {}, user: Parameters<typeof fakeDb>[0] = {}) {
  const db = fakeDb(user);
  const clientId = await register(db, REDIRECT, APP_NAME);
  const params = await authorizeParams(clientId, { redirect_uri: REDIRECT, ...over });
  const caller = createCallerFactory(appRouter)({
    session: { user: { id: "u1" }, expires: "" },
    prisma: db.prisma,
  });
  const answer = await caller.oauth.inspect(params).then(
    (data) => ({ data, error: null, isPending: false }),
    (error: Error) => ({ data: undefined, error, isPending: false }),
  );
  browser.search = new URLSearchParams(params).toString();
  browser.useQuery.mockReset().mockReturnValue(answer);
  const markup = render();
  expect(browser.useQuery).toHaveBeenCalledWith(params, { retry: false });
  return markup;
}

/** What the page's one card holds; fails when there is no card, or more than one. */
function insideCard(markup: string) {
  const cards = [...markup.matchAll(/<main [^>]*\bbg-card\b[^>]*>([\s\S]*?)<\/main>/g)];
  expect(cards).toHaveLength(1);
  return cards[0][1];
}

const alertIn = (card: string) => /<div role="alert"[^>]*>([^<]*)<\/div>/.exec(card)?.[1];

/** The option row (label) that holds this title. */
const optionRow = (markup: string, title: string) =>
  markup.match(/<label[\s\S]*?<\/label>/g)?.find((row) => row.includes(`>${title}<`)) ?? "";

describe("before the person allows an app", () => {
  it("shows the warning, the full address and the account's email before Allow", async () => {
    const card = insideCard(await open({ scope: "write" }));
    const allow = card.indexOf(">Allow</button>");
    expect(allow).toBeGreaterThan(-1);
    const beforeAllow = card.slice(0, allow);
    for (const text of [
      `Connect ${APP_NAME} to UseHourly?`,
      `Signed in as ${EMAIL}`,
      "Did you just start this yourself?",
      "We haven't checked this app, and it chose its own name. If you allow it, you go back to",
      `>${REDIRECT}</code>`,
      ">Cancel</button>",
    ]) {
      expect(beforeAllow).toContain(text);
    }
    expect(card.slice(allow)).toContain("You can turn it off any time in Account.");
  });

  it("selects Read only although the app asked for write, says so, and focuses no button", async () => {
    const markup = await open({ scope: "write" });
    expect(optionRow(markup, "Read only")).toContain('checked=""');
    expect(optionRow(markup, "Read only")).not.toContain("The app asked for this.");
    expect(optionRow(markup, "Read and change")).toContain('type="radio"');
    expect(optionRow(markup, "Read and change")).not.toContain('checked=""');
    expect(optionRow(markup, "Read and change")).toContain("The app asked for this.");
    expect(markup.toLowerCase()).not.toContain("autofocus");
  });

  it("does not say the app asked for write when it asked to read", async () => {
    const markup = await open({ scope: "read" });
    expect(optionRow(markup, "Read only")).toContain('checked=""');
    expect(markup).not.toContain("The app asked for this.");
  });
});

describe("the other states use the same card", () => {
  it("loading", () => {
    browser.useQuery.mockReset().mockReturnValue({ data: undefined, error: null, isPending: true });
    const card = insideCard(render());
    expect(card).toContain("One moment…");
    expect(card).not.toContain("<button");
  });

  it("an error: a demo account is refused", async () => {
    const card = insideCard(await open({}, { is_demo: true }));
    expect(card).toContain("Connect an app</h1>");
    expect(alertIn(card)).toBe("Create a free account first, then connect your AI assistant.");
    expect(card).not.toContain("<button");
  });

  it("fatal: an app that is not registered, with no way back to it", async () => {
    const card = insideCard(await open({ client_id: "nope" }));
    expect(card).toContain("Connect an app</h1>");
    expect(alertIn(card)).toBe("This app is not registered with UseHourly. Start again from the app.");
    expect(card).not.toMatch(/<(a|button)[\s>]/);
  });

  it("a malformed request could not be completed, with a link back to the app", async () => {
    const card = insideCard(await open({ response_type: "token" }));
    expect(card).toContain("Connect an app</h1>");
    expect(alertIn(card)).toBe(
      "This connection request could not be completed. The app sent something UseHourly does not accept.",
    );
    expect(card).toContain("Go back to agent.example.test</a>");
    expect(card).not.toContain("<button");
  });
});
