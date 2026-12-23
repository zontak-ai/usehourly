import { vi } from "vitest";

/**
 * Stand-in for the generated `.open-next/worker.js`, which exists only after an OpenNext build. The alias in
 * vitest.config.ts puts it in place of the real file, so custom-worker.ts loads the same way with or without a build.
 */
export default { fetch: vi.fn() };

export class BucketCachePurge {}
export class DOQueueHandler {}
export class DOShardedTagCache {}
