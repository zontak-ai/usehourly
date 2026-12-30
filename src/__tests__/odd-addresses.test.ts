import { createElement, Suspense, use } from "react";

import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AccountDeletedPage from "@/app/(main)/account-deleted/page";
import { ErrorScreen } from "@/components/error-screen";
import { LOGIN_PATH } from "@/lib/route-access";

import worker from "../../custom-worker";
import { findFaults, oddAddresses, SKIPPED } from "../../e2e/odd-addresses";
import openNext from "./helpers/open-next-worker";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The list of odd addresses and the check of their answers, which e2e/odd-addresses.spec.ts runs against the built app
 * (issue 1197).
 */

const { signedOut, signedIn, rawApi } = oddAddresses();
const everyAddress = [...signedOut, ...rawApi];

const page = (body: string) => ({ status: 200, location: null, body });
const status = (code: number) => ({ status: code, location: null, body: "" });
const redirect = (location: string) => ({ status: 307, location, body: "" });
type Answer = ReturnType<typeof page> | ReturnType<typeof redirect>;

const PRIVATE = "/dashboard/clients/constructor";
const checkOne = (answer: Answer, session: "signed-out" | "signed-in" = "signed-out") =>
  findFaults({ addresses: [PRIVATE], session, ask: async () => answer });

describe("the list of odd addresses", () => {
  it(`asks ${signedOut.length} addresses signed out, ${signedIn.length} signed in and ${rawApi.length} of the Worker`, () => {
    expect(new Set(everyAddress).size).toBe(everyAddress.length);
    expect(signedOut).toEqual(expect.arrayContaining(signedIn));
    expect(signedIn).toContain("/dashboard/month?month=-1");
    expect(signedIn).not.toContain("/help?q=-1");
    expect(signedOut).toEqual(expect.arrayContaining(["/%", "/help/%", "/dashboard/month/%"]));
  });

  it("covers every page.tsx and route.ts of src/app", () => {
    const files = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) =>
      ["page.tsx", "route.ts"].includes(f.split("/").at(-1) ?? ""),
    );
    expect(files.length).toBeGreaterThan(50);
    const missing = files.filter((file) => {
      const path = file
        .replace(/\([^)]+\)\//g, "")
        .replace(/\[[^\]]+\]/g, "abc")
        .replace(/\/?(page\.tsx|route\.ts)$/, "");
      return !signedOut.includes(`/${path}?no-such-setting=1`);
    });
    expect(missing).toEqual([]);
  });

  it("asks an invoice page with every kind of setting and path part", () => {
    const long = "a".repeat(3000);
    const invoices = "/dashboard/invoices";
    expect(signedOut.filter((a) => a.startsWith(`${invoices}/`) && !a.startsWith(`${invoices}/new`)).sort()).toEqual(
      [
        `${invoices}/abc?no-such-setting=1`,
        `${invoices}/abc?full=`,
        `${invoices}/abc?full=a&full=b`,
        `${invoices}/abc?full=constructor`,
        `${invoices}/abc?full=-1`,
        `${invoices}/abc?full=99999999999999999999`,
        `${invoices}/abc?full=${long}`,
        `${invoices}/abc?full=%25`,
        `${invoices}/abc?month=`,
        `${invoices}/abc?month=a&month=b`,
        `${invoices}/abc?month=constructor`,
        `${invoices}/abc?month=-1`,
        `${invoices}/abc?month=99999999999999999999`,
        `${invoices}/abc?month=${long}`,
        `${invoices}/abc?month=%25`,
        `${invoices}/constructor`,
        `${invoices}/${long}`,
        `${invoices}/%25`,
        `${invoices}/%`,
        `${invoices}/abc/%`,
      ].sort(),
    );
  });

  describe("on another app folder", () => {
    let root: string;
    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), "odd-addresses-"));
      mkdirSync(join(root, "(main)", "prices"), { recursive: true });
      writeFileSync(join(root, "(main)", "prices", "page.tsx"), "export default ({ searchParams }) => null;");
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it("a page that reads searchParams and is not listed fails with its file name", () => {
      expect(() => oddAddresses({ root, settings: {} })).toThrow("(main)/prices/page.tsx reads searchParams");
      expect(oddAddresses({ root, settings: { "/prices": ["tier"] } }).signedOut).toContain("/prices?tier=-1");
    });

    it("a listed page that no longer exists fails with its address", () => {
      expect(() => oddAddresses({ root, settings: { "/prices": ["tier"], "/gone": ["x"] } })).toThrow('"/gone"');
    });
  });
});

/** Fails while it renders: at once, or when `failure` rejects. */
function FailingPart({ failure }: { failure?: Promise<never> }) {
  if (!failure) throw new Error("a part of the page failed at once");
  return use(failure);
}

/** The HTML of a page in which one Suspense child fails, at once or after the page has started to stream. */
async function pageWithFailedPart(when: "at once" | "later"): Promise<string> {
  const failure =
    when === "later"
      ? new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error("a part of the page failed later")), 5);
        })
      : undefined;
  const part = createElement(FailingPart, { failure });
  const stream = await renderToReadableStream(
    createElement("main", null, createElement(Suspense, { fallback: "Loading" }, part)),
    { onError: () => "123" },
  );
  return new Response(stream).text();
}

describe("the check of the answers", () => {
  it("names the address of a server error", async () => {
    expect(await checkOne(status(500))).toEqual([`signed-out ${PRIVATE} answered 500`]);
  });

  it("names the address of a request that fails, and still asks the others", async () => {
    const ask = async (address: string) => {
      if (address === "/b") throw new Error("socket hang up");
      return status(address === "/c" ? 503 : 200);
    };
    expect(await findFaults({ addresses: ["/a", "/b", "/c"], session: "signed-out", ask })).toEqual([
      "signed-out /b could not be checked: Error: socket hang up",
      "signed-out /c answered 503",
    ]);
  });

  it("names the address of a redirect that cannot be read", async () => {
    expect(await checkOne(redirect("http://["))).toEqual([
      expect.stringContaining(`signed-out ${PRIVATE} could not be checked: TypeError`),
    ]);
  });

  it("names the address of a 200 that shows the general error page", async () => {
    const screen = renderToStaticMarkup(createElement(ErrorScreen, { error: new Error("x"), reset: () => undefined }));
    expect(await checkOne(page(screen))).toEqual([expect.stringContaining(PRIVATE)]);
  });

  it.each(["at once", "later"] as const)("names the address of a 200 in which a part fails %s", async (when) => {
    const html = await pageWithFailedPart(when);
    expect(html).toContain('"123"');
    expect(await checkOne(page(html))).toEqual([expect.stringContaining(PRIVATE)]);
  });

  it("names the address of a 200 with a server error in the page's inline data", async () => {
    const data = String.raw`<script>self.__next_f.push([1,"7:E{\"digest\":\"2338917\"}\n"])</script>`;
    expect(await checkOne(page(data))).toEqual([expect.stringContaining(PRIVATE)]);
  });

  it.each<[string, Answer]>([
    ["an ordinary page", page("<h1>Clients</h1>")],
    ["a page with a client-only part", page('<template data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING"></template>')],
    ["a not-found page", page(String.raw`<script>"7:E{\"digest\":\"NEXT_HTTP_ERROR_FALLBACK;404\"}"</script>`)],
    ["a 404", status(404)],
    ["a 400", status(400)],
    ["a 405", status(405)],
    ["a redirect elsewhere", redirect("/dashboard/month")],
  ])("%s is no fault, signed out or signed in", async (_name, answer) => {
    expect(await checkOne(answer, "signed-out")).toEqual([]);
    expect(await checkOne(answer, "signed-in")).toEqual([]);
  });

  it.each([LOGIN_PATH, `http://localhost:3029${LOGIN_PATH}`])(
    "a redirect to %s is a fault only when signed in",
    async (location) => {
      expect(await checkOne(redirect(location), "signed-out")).toEqual([]);
      expect(await checkOne(redirect(location), "signed-in")).toEqual([
        `signed-in ${PRIVATE} was sent to the log-in page`,
      ]);
    },
  );
});

describe("the skip list", () => {
  it("holds no line; from now on this number may only go down", () => {
    expect(SKIPPED).toHaveLength(0);
    for (const line of SKIPPED) {
      expect(["signed-out", "signed-in"]).toContain(line.session);
      expect(line.issue).toBeGreaterThan(0);
      expect(line.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("a line covers one address in one run, and is reported once the address answers well", async () => {
    const skipped = [{ address: PRIVATE, session: "signed-in", issue: 1, since: "2026-12-25" }] as const;
    const run = (session: "signed-out" | "signed-in", answer: Answer) =>
      findFaults({ addresses: [PRIVATE], session, ask: async () => answer, skipped });

    expect(await run("signed-in", status(500))).toEqual([]);
    expect(await run("signed-out", redirect(LOGIN_PATH))).toEqual([]);
    expect(await run("signed-in", status(200))).toEqual([expect.stringContaining("take this line out of SKIPPED")]);
    expect(await run("signed-out", status(500))).toEqual([`signed-out ${PRIVATE} answered 500`]);
  });

  it("a line whose address is not in the list any more is reported in its own run", async () => {
    const skipped = [{ address: "/gone", session: "signed-in", issue: 1, since: "2026-12-25" }] as const;
    const run = (session: "signed-out" | "signed-in") =>
      findFaults({ addresses: [PRIVATE], session, ask: async () => status(200), skipped });

    expect(await run("signed-in")).toEqual(["signed-in /gone is not asked any more: take this line out of SKIPPED"]);
    expect(await run("signed-out")).toEqual([]);
  });
});

describe("odd addresses asked without the built app", () => {
  /** Opens /account-deleted as Next.js does: a repeated key reaches the page as an array, and a throw is a 500. */
  async function askAccountDeleted(address: string) {
    const query = new URL(address, "https://usehourly.app").searchParams;
    const values = query.getAll("on");
    const on = values.length > 1 ? values : values[0];
    try {
      return page(renderToStaticMarkup(await AccountDeletedPage({ searchParams: Promise.resolve({ on }) })));
    } catch {
      return status(500);
    }
  }

  it("#1129: the account-deleted page answers every odd setting", async () => {
    const addresses = signedOut.filter((address) => address.startsWith("/account-deleted?"));
    expect(addresses).toContain("/account-deleted?on=a&on=b");
    expect(await findFaults({ addresses, session: "signed-out", ask: askAccountDeleted })).toEqual([]);
  });

  it("#1092: the Worker refuses every /api address with a raw percent sign", async () => {
    openNext.fetch.mockReset();
    openNext.fetch.mockResolvedValue(new Response("from OpenNext"));
    expect(rawApi).toContain("/api/trpc/%");
    const answers = await Promise.all(
      rawApi.map(async (address) => {
        const request = new Request(`https://usehourly.app${address}`);
        const res = await worker.fetch(request, { AUTH_URL: "https://usehourly.app" }, { waitUntil: vi.fn() });
        return `${address} ${res.status}`;
      }),
    );
    expect(answers).toEqual(rawApi.map((address) => `${address} 400`));
  });
});
