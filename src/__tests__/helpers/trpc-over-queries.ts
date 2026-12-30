/**
 * A stand-in for `@/lib/trpc` over a real QueryClient, so that a page runs on React Query's own caching. The test gives
 * `api` its QueryClient and the way to the procedures, mocks "react" with `hookRuntime` (hook-runtime.ts) and mocks
 * the client:
 *
 *   vi.mock("@/lib/trpc", () => import("./helpers/trpc-over-queries"));
 */
import {
  InfiniteQueryObserver,
  notifyManager,
  type QueryClient,
  type QueryKey,
  QueryObserver,
  type QueryObserverOptions,
  skipToken,
} from "@tanstack/react-query";

import { hookRuntime } from "./hook-runtime";

/** What the test fills: the cache the page reads, how a procedure answers, and the names of the procedures asked. */
export const api = {
  queries: undefined as unknown as QueryClient,
  call: (() => Promise.reject(new Error("no server"))) as (name: string, input: unknown) => Promise<unknown>,
  asked: [] as string[],
};

type Watched<Options> = {
  setOptions: (options: Options) => void;
  subscribe: (listener: () => void) => () => void;
};

/** One observer for the life of the component, which draws again when the observer reports a change. */
function useObserver<Options, Observer extends Watched<Options>>(options: Options, create: () => Observer) {
  const [, setDraws] = hookRuntime.useState(0);
  const held = hookRuntime.useRef<Observer | null>(null);
  held.current ??= create();
  const observer = held.current;
  observer.setOptions(options);
  // Deferred as React Query's own hooks do it: a report during `setOptions` must not draw in the middle of a draw.
  hookRuntime.useEffect(
    () => observer.subscribe(notifyManager.batchCalls(() => setDraws((draws) => draws + 1))),
    [observer],
  );
  return observer;
}

// `staleTime` as in the app's provider.
const optionsFor = (name: string, input: unknown) => ({
  queryKey: [name, input ?? null] as QueryKey,
  queryFn: () => api.call(name, input),
  staleTime: 60_000,
});

type QueryExtra = { enabled?: boolean; trpc?: { abortOnUnmount?: boolean } };

const procedure = (name: string) => ({
  useQuery(input?: unknown, extra?: QueryExtra) {
    const options: QueryObserverOptions = { ...optionsFor(name, input), ...extra };
    // As tRPC does with `abortOnUnmount`: once the signal is read, React Query drops the question with its last observer.
    if (extra?.trpc?.abortOnUnmount) {
      options.queryFn = ({ signal }) => {
        signal.throwIfAborted();
        return api.call(name, input);
      };
    }
    return useObserver(options, () => new QueryObserver(api.queries, options)).getCurrentResult();
  },
  useInfiniteQuery(input: unknown, extra: object) {
    const options = {
      ...optionsFor(name, input),
      ...extra,
      enabled: input !== skipToken,
      initialPageParam: undefined as unknown,
      getNextPageParam: (page: { nextCursor: unknown }) => page.nextCursor ?? undefined,
      queryFn: ({ pageParam }: { pageParam: unknown }) =>
        api.call(name, { ...(input as object), cursor: pageParam }) as Promise<{ nextCursor: unknown }>,
    };
    return useObserver(options, () => new InfiniteQueryObserver(api.queries, options)).getCurrentResult();
  },
  useMutation: () => ({ isPending: false, mutateAsync: (input: unknown) => api.call(name, input) }),
  query: (input: unknown) => api.call(name, input),
  invalidate: (input?: unknown) =>
    api.queries.invalidateQueries({ queryKey: input === undefined ? [name] : [name, input] }),
  setData: (input: unknown, update: (cached: unknown) => unknown) =>
    api.queries.setQueryData([name, input ?? null], update),
  fetch: (input: unknown) => api.queries.fetchQuery(optionsFor(name, input)),
});

const routers = (path: string[]): object =>
  new Proxy(
    {},
    {
      get: (_, key) => (path.length ? procedure(`${path[0]}.${String(key)}`) : routers([String(key)])),
    },
  );

/** `utils.client` calls a procedure directly; every other name under `utils` is a router's cache. */
const utils = new Proxy({}, { get: (_, key) => routers(key === "client" ? [] : [String(key)]) });

export const trpc = new Proxy({}, { get: (_, key) => (key === "useUtils" ? () => utils : routers([String(key)])) });
