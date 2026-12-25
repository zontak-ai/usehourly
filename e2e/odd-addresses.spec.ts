import type { APIRequestContext } from "@playwright/test";

import { expect, test, withSharedAccount } from "./helpers";
import { findFaults, oddAddresses } from "./odd-addresses";

/**
 * No odd address gives a server error (issue 1197): every page and route is asked with odd settings and odd path parts,
 * with plain GET requests. A new page is covered by itself; its settings go into `SETTINGS` of odd-addresses.ts.
 */

const ADDRESSES = oddAddresses();

/** Asks one address without following a redirect, so the answer is the address's own. */
const askWith = (request: APIRequestContext) => async (address: string) => {
  const res = await request.get(address, { maxRedirects: 0 });
  return { status: res.status(), location: res.headers().location ?? null, body: await res.text() };
};

test("signed out, no odd address gives a server error", async ({ request }) => {
  test.setTimeout(60_000);
  console.log(`[odd addresses] signed out: ${ADDRESSES.signedOut.length} asked`);
  expect(await findFaults({ addresses: ADDRESSES.signedOut, session: "signed-out", ask: askWith(request) })).toEqual(
    [],
  );
});

test.describe("on the shared account", () => {
  withSharedAccount(); // sends GET requests only; reads no data

  test("signed in, no odd address of a private page gives a server error", async ({ page }) => {
    test.setTimeout(60_000);
    console.log(`[odd addresses] signed in: ${ADDRESSES.signedIn.length} asked`);
    expect(
      await findFaults({ addresses: ADDRESSES.signedIn, session: "signed-in", ask: askWith(page.request) }),
    ).toEqual([]);
  });
});
