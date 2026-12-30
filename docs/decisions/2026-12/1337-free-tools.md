# Free tools: fields, one list and a footer link (issue 1337, 2026-12-30)

- `lib/free-tools.ts` is the one list of the tools, for `/tools`, the search and the sitemap. `lib/route-access.ts` keeps its own literal addresses: it is a guarded file, and a list derived from an unguarded one would let a later change open an address to signed-out visitors. `free-tools-journey.test.ts` keeps the two in step.
- The tools run in the browser. Time zones use `Intl` only (`lib/time-zone.ts`).
- A time the clocks skip gives a message, not a guess. A time that comes twice uses the first one and says so. Dates run from 2000 to 2099, so a half-typed year gives a message.
- Tests: `free-tools-journey.test.ts`, `time-between.test.ts`, `minutes-to-decimal.test.ts`, `time-zone.test.ts`, `global-search.test.ts`, `e2e/free-tools.spec.ts`.
