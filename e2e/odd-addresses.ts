import { accessDecision, isMalformedPath, LOGIN_PATH } from "../src/lib/route-access";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Every page and route of the app with odd input in its address, and the check of the answers (issue 1197). The browser
 * suite asks the built app (odd-addresses.spec.ts); src/__tests__/odd-addresses.test.ts tests the list and the check.
 */

/**
 * The address settings each page or route reads, by route pattern. A page.tsx or route.ts that contains `searchParams`
 * must be listed. A setting that only a component reads (`useSearchParams`, `location.search`) is not found
 * automatically: add it by hand.
 */
export const SETTINGS: Settings = {
  "/account-deleted": ["on"],
  "/agent-digest/off": ["u", "t", "done"],
  "/api/trpc/[trpc]": ["batch", "input"],
  "/auth/v2/forgot-password": ["next"],
  "/auth/v2/login": ["next", "error", "why"],
  "/auth/v2/register": ["next", "error", "why"],
  "/dashboard/invoices": ["month"],
  "/dashboard/invoices/[id]": ["full", "month"],
  "/dashboard/invoices/new": ["client", "from", "to"],
  "/dashboard/month": ["project", "month", "date", "view"],
  "/dashboard/report": ["period", "year"],
  "/dashboard/today": ["date", "project"],
  "/dashboard/week": ["date", "project"],
  "/help": ["q", "a"],
  "/oauth/authorize": [
    "response_type",
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
    "state",
    "scope",
    "resource",
  ],
  "/reminders/off": ["u", "t", "done"],
  "/reset-password": ["token"],
  "/stop-emails": ["e", "t", "done"],
  "/terms": ["paper"],
  "/tools/hours-calculator": ["sample"],
  "/tools/minutes-to-decimal": ["step"],
  "/tools/minutes-to-decimal/table.csv": ["separator"],
  "/tools/time-between": ["from", "to"],
  "/tools/time-zone": ["zone"],
  "/verify-email": ["token"],
};

/**
 * Addresses with a known fault that has its own issue. This list may only get shorter: a line is taken out when its
 * fault is fixed. A line applies to one run, because an address can fail signed in and answer well signed out.
 */
export const SKIPPED: readonly Skip[] = [];

type Settings = Readonly<Record<string, readonly string[]>>;
type Session = "signed-out" | "signed-in";
/** `issue` is the number of the fault's issue, `since` the day the line was added (YYYY-MM-DD). */
type Skip = { address: string; session: Session; issue: number; since: string };
type Answer = { status: number; location: string | null; body: string };

const APP_ROOT = "src/app";
/** A word where a number or a date is expected; it also finds a lookup in a plain object without `Object.hasOwn`. */
const WORD = "constructor";
const LONG = "a".repeat(3000);
const ENCODED_PERCENT = "%25";
const RAW_PERCENT = "%";
/** Fills a dynamic path part that is not under test. */
const PLAIN_PART = "abc";
const HUGE = "99999999999999999999";
const REQUESTS_AT_ONCE = 8;

const DYNAMIC_PART = /^\[.+\]$/;
const ROUTE_GROUP = /^\(.+\)$/;

/** The route patterns under `root`, such as `/help/[slug]`, each with the file that serves it. */
export function routeFiles(root: string = APP_ROOT): Map<string, string> {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) =>
    /(^|\/)(page\.tsx|route\.ts)$/.test(f),
  );
  return new Map(
    files.sort().map((file) => {
      const parts = file.split("/").slice(0, -1);
      return [`/${parts.filter((part) => !ROUTE_GROUP.test(part)).join("/")}`, join(root, file)];
    }),
  );
}

function checkSettings(routes: Map<string, string>, settings: Settings) {
  for (const [pattern, file] of routes) {
    if (!Object.hasOwn(settings, pattern) && readFileSync(file, "utf8").includes("searchParams")) {
      throw new Error(`${file} reads searchParams: list its settings under "${pattern}" in SETTINGS.`);
    }
  }
  for (const pattern of Object.keys(settings)) {
    if (!routes.has(pattern)) throw new Error(`SETTINGS names "${pattern}", but no page or route has that address.`);
  }
}

function addressesOf(pattern: string, settings: readonly string[]): string[] {
  const parts = pattern.split("/");
  const fill = (tested: number, value: string) =>
    parts.map((part, i) => (i === tested ? value : DYNAMIC_PART.test(part) ? PLAIN_PART : part)).join("/");
  const path = fill(-1, "");
  return [
    `${path}?no-such-setting=1`,
    ...settings.flatMap((key) => [
      `${path}?${key}=a&${key}=b`,
      ...["", WORD, "-1", HUGE, LONG, ENCODED_PERCENT].map((value) => `${path}?${key}=${value}`),
    ]),
    ...parts.flatMap((part, i) =>
      DYNAMIC_PART.test(part) ? [WORD, LONG, ENCODED_PERCENT, RAW_PERCENT].map((value) => fill(i, value)) : [],
    ),
    `${path === "/" ? "" : path}/${RAW_PERCENT}`,
  ];
}

const pathOf = (address: string) => address.split("?")[0] ?? "";

/**
 * The odd addresses of every page and route under `root`. `signedOut` and `signedIn` are for the built app. `rawApi`,
 * the raw `%` addresses under /api, are for the Worker: it refuses them on the live site (issue 1092), and the built
 * app of the browser suite runs without it.
 */
export function oddAddresses({ root = APP_ROOT, settings = SETTINGS }: { root?: string; settings?: Settings } = {}) {
  const routes = routeFiles(root);
  checkSettings(routes, settings);
  const all = [...new Set([...routes.keys()].flatMap((pattern) => addressesOf(pattern, settings[pattern] ?? [])))];
  const isRawApi = (address: string) => isMalformedPath(pathOf(address)) && address.startsWith("/api/");
  const signedOut = all.filter((address) => !isRawApi(address));
  return {
    signedOut,
    signedIn: signedOut.filter((address) => {
      const path = pathOf(address);
      return !isMalformedPath(path) && accessDecision(path, false) === "to-login";
    }),
    rawApi: all.filter(isRawApi),
  };
}

/**
 * What a server error leaves in a page that still answers 200: the heading of the error screens, or a React error digest
 * in one of its three forms (a failed Suspense boundary, the same boundary streamed later, the page's inline data). The
 * digest of a real error is a number; those of `notFound`, `redirect` and a client-only part are words and are no fault.
 */
const ERROR_MARKS = [/<h1[^>]*>Something went wrong\./, /data-dgst="\d/, /\$RX\("[^"]*","\d/, /E\{\\"digest\\":\\"\d/];

/** Why this answer is a fault, or null for a good answer. Any 4xx is a good answer to an odd address. */
function faultIn({ status, location, body }: Answer, session: Session): string | null {
  if (status >= 500) return `answered ${status}`;
  if (status < 300 && ERROR_MARKS.some((mark) => mark.test(body)))
    return `answered ${status} with an error in the page`;
  // Signed in, the log-in page means that the page itself was never asked.
  const isToLogin = location !== null && new URL(location, "http://localhost").pathname === LOGIN_PATH;
  if (session === "signed-in" && isToLogin) return "was sent to the log-in page";
  return null;
}

/**
 * Asks every address and returns one line per fault, in the order of the addresses, then one per skip line whose address
 * is not in the list; an empty list means all is well.
 */
export async function findFaults({
  addresses,
  session,
  ask,
  skipped = SKIPPED,
}: {
  addresses: readonly string[];
  session: Session;
  ask: (address: string) => Promise<Answer>;
  skipped?: readonly Skip[];
}): Promise<string[]> {
  const known = new Set(skipped.filter((line) => line.session === session).map((line) => line.address));
  const check = async (address: string): Promise<string | null> => {
    const fault = await ask(address)
      .then((answer) => faultIn(answer, session))
      .catch((err: unknown) => `could not be checked: ${err}`);
    if (!known.has(address)) return fault && `${session} ${address} ${fault}`;
    return fault ? null : `${session} ${address} answers well: take this line out of SKIPPED`;
  };

  const lines: (string | null)[] = [];
  const queue = addresses.entries();
  const askInTurn = async () => {
    for (const [i, address] of queue) lines[i] = await check(address);
  };
  await Promise.all(Array.from({ length: REQUESTS_AT_ONCE }, askInTurn));
  const neverAsked = [...known].filter((address) => !addresses.includes(address));
  return [
    ...lines.filter((line) => line !== null),
    ...neverAsked.map((address) => `${session} ${address} is not asked any more: take this line out of SKIPPED`),
  ];
}
