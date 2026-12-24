import { z } from "zod";

/**
 * The router state that the browser sends in the Next-Router-State-Tree header. It mirrors `flightRouterStateSchema`
 * of Next.js (next/dist/server/app-render/types.js). The Worker does not import that one, because it could stop the
 * Worker from starting (docs/decisions/2026-12.md, issue 1166); custom-worker.test.ts compares the two.
 */
type RouterState = [
  segment: string | [name: string, value: string, type: string, siblings: string[] | null],
  slots: Record<string, RouterState>,
  refreshState?: [string, string] | null,
  refreshMarker?: string | null,
  prefetchHints?: number | null,
  extra?: string,
];

/** Next.js refuses a longer header, before it decodes it. */
const MAX_HEADER_LENGTH = 40_000;

/**
 * Far above the nesting of any page. Next.js overflows the stack at a depth that varies (about 1,000 to 1,500 levels
 * when measured), so without a fixed limit a header could pass here and still make Next.js throw.
 */
const MAX_NESTING = 100;

const paramTypeSchema = z.enum([
  "c",
  "ci(..)(..)",
  "ci(.)",
  "ci(..)",
  "ci(...)",
  "oc",
  "d",
  "di(..)(..)",
  "di(.)",
  "di(..)",
  "di(...)",
]);

const routerStateSchema: z.ZodType<RouterState> = z.lazy(() =>
  z.tuple([
    z.union([z.string(), z.tuple([z.string(), z.string(), paramTypeSchema, z.array(z.string()).nullable()])]),
    z.record(z.string(), routerStateSchema),
    z.tuple([z.string(), z.string()]).nullable().optional(),
    z.enum(["refetch", "inside-shared-layout", "metadata-only"]).nullable().optional(),
    z.number().nullable().optional(),
    z.string().optional(),
  ]),
);

/** zod's record skips a "__proto__" key without checking its value, and Next.js checks it, so refuse the key here. */
function refuseProtoKey(key: string, value: unknown) {
  if (key === "__proto__") throw new SyntaxError("The router state has a __proto__ key");
  return value;
}

function nestingDepth([, slots]: RouterState): number {
  return 1 + Math.max(0, ...Object.values(slots).map(nestingDepth));
}

/** Whether Next.js can read this Next-Router-State-Tree header. Never throws. */
export function isReadableRouterState(header: string): boolean {
  if (header.length > MAX_HEADER_LENGTH) return false;
  try {
    const parsed = routerStateSchema.safeParse(JSON.parse(decodeURIComponent(header), refuseProtoKey));
    return parsed.success && nestingDepth(parsed.data) <= MAX_NESTING;
  } catch {
    // A broken escape, text that is not JSON, or a RangeError: safeParse overflows the stack on very deep nesting, and
    // an error that leaves this function would be a new 500.
    return false;
  }
}
