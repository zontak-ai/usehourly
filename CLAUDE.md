# CLAUDE.md — UseHourly

Time tracking for freelancers. Logging a day's time should take seconds: UX is the product. Free, no payment code anywhere; donations only (`DONATE_URL` in `src/lib/donate.ts`).
Renamed from "Hourly" on 2026-10-14. Internal ids keep the old name on purpose: Worker `hourly`, D1 `hourly-db`, `hourly:*` browser keys, `hourly_rate` fields. Repo `zontak-ai/usehourly`. Live at https://usehourly.app.

Past decisions, by date: docs/decisions/ — search there (rg) before changing a feature. A new decision gets a file of its own: `docs/decisions/<YYYY-MM>/<issue number>-<short-slug>.md`, first line `# <title> (issue <number>, <date>)`. The monthly files `2026-10.md`, `2026-11.md` and `2026-12.md` are closed: search them, never add to them.

## Stack
Next.js 16, React 19, Tailwind v4, shadcn/ui (no Material UI) · NextAuth v5 (Credentials, JWT; GitHub and Google) · tRPC v11 · Prisma 7 + Cloudflare D1 · Vitest + Playwright · Biome · OpenNext on Cloudflare Workers. Dev port **3028** (e2e app 3029).

## Commands
```bash
npm run ci                  # EXACTLY what CI runs (rules, biome, tsc, knip, dupes, vitest + coverage floor): run before every push
npm run dev                 # http://localhost:3028 (local D1 via wrangler state)
npm run d1:migrate:local    # apply migrations/ to local D1 (do this first; again after a deploy wipes local state)
npx vitest run              # scenario tests (src/__tests__)
npm run e2e                 # Playwright, desktop + phone, its own built app on 3029 and its own D1 folder
npm run build               # next build + the static-route check
npm run mcp:catalog         # after any MCP tool change: regenerates bridge/catalog.json (commit it)
npm run staging:deploy      # staging copy https://staging.usehourly.app (staging:migrate, staging:smoke)
```
Secrets: `.env.local` and `.dev.vars` (keep in sync). Production secrets are Worker secrets. Never put a token in the repo, an issue or a chat.

## Branches and releases
- Cut every change from `next` and open the PR into `next`. `main` takes changes only through PRs with a green `check` job, squash-merged.
- `.github/workflows/release.yml` opens and merges the `next` → `main` release PR; a push to `main` is the release (`ci.yml` `deploy` job: migrations, deploy, smoke test; a failed smoke test opens an urgent issue: fix forward). Never run `npm run deploy` by hand. After a green push run on `main`, `.github/workflows/staging.yml` deploys the same commit to staging.
- Treat the site as production with real users: every safeguard stays. Never point e2e (`E2E_BASE_URL`), load checks or stress seeds at production without the owner's say-so.
- Runbooks (rollback, D1 Time Travel, drills, staging, read-only tokens): `docs/operations.md`.

## Migrations and the database
- Migrations are additive and run BEFORE the new code (CI does this). They must work with both the old and the new code (expand now, remove later), so a code rollback never touches the database.
- Locally after a migration: `npm run d1:migrate:local`, restart the dev server, `npx prisma generate`.
- `getPrisma()` builds one client per request, never one per isolate. Never cache a client, a promise or an I/O object across requests (concurrent requests hang).
- Only reads are retried on short-lived D1 errors (`lib/d1-retry.ts`). Never retry writes: a failed write may have been applied. The one exception is "database is locked" (SQLITE_BUSY): the write never started, so it is sent again.
- On D1 the cost is queries in sequence, not rows. A busy page sends ONE batched request (`e2e/request-batches.spec.ts`). D1 allows 100 bound values per query. Measure with `PRISMA_QUERY_LOG=1 npm run dev`.
- D1 counts trigger rows in `meta.changes` (an entry insert reports 2). Never trust a write count; read the rows back.
- Limits are checked inside the insert (`insertWithinQuota` / `insertIfRoom`, `server/quota-insert.ts`), never count-then-insert. Limit constants live in `lib/quotas.ts`, `lib/rate-limit.ts`, `lib/request-limits.ts`: change the constants, not the call sites.
- A new user-owned table goes into `server/account-deletion.ts` (children first, account last; a test lists them).

## Money
- Money is whole cents inside, dollars at the MCP edge. Durations are integer minutes. `TimeEntry.date` is a local `YYYY-MM-DD`; the server runs in UTC and never computes "today" (the browser or the caller passes the date).
- `invoice.create` recomputes everything on the server with `buildInvoice` (`src/lib/invoice.ts`); the builder page runs the same function only for the preview.
- An invoice keeps a frozen `snapshot`; history never changes when rates, entries or the account change. `paid_date` lives outside it.
- The same hours are never billed twice: entries carry `invoice_id`; billed entries are locked (minutes, client, delete). A clash is found by reading the marked rows back; on failure the invoice is undone.
- Durations: two readers share one set of patterns in `src/lib/duration.ts` (server) and `src/lib/typed-duration.ts` (typed UI boxes). Do not "fix" one to match the other.
- Mutation testing (`npm run mutation`) guards the money and trust files. Surviving mutants mean missing tests: write the test, not an exclusion.

## Security
- Multi-tenancy is per user: every procedure uses `protectedProcedure` and filters by `ctx.userId`. That filter is the isolation boundary. `procedure-contract.test.ts` checks every procedure.
- Never read `cf-connecting-ip` directly: use `clientIpFrom(headers)` (`src/lib/client-ip.ts`); use `clientAddressFrom(headers)` when the full address itself is needed (for example Turnstile remoteip), never a limit key. Sign-up ceilings (demo, social register), the login throttle and the signed-out tRPC write limit use `clientBucketFrom(headers)`, which keys IPv6 by /48.
- CSP is nonce-based, set per request in `src/proxy.ts`; no `'unsafe-inline'` for scripts. A new inline `<script>` needs `nonce={nonce}`; a script from another host goes into `script-src` in `src/lib/security-policy.mjs`.
- `/` is a static file with a hash-based CSP (`npm run landing:static`). Every other page renders per request; the build fails if another page turns static. `next.config.mjs` must NOT redirect `/`.
- Every `<form>` has `method="post"` (a GET form once put a password in the address bar). A page-level `<form action={serverAction}>` needs the proxy's stray-form guard changed first.
- CSV exports escape `= + - @` at the start of a cell (`src/lib/csv.ts`).
- Server logs: `logError(event, err, fields)` / `logWarn` from `src/lib/log.ts`, snake_case event names listed in `docs/operations.md`. No prose `console.error`; never log bind values, headers, cookies or secrets.
- Rate limits are atomic (`hitRateLimit` with a conditional UPDATE). Never go back to read-then-write.
- This repository is public; the ticket of a security fault is not. Until its fix is live, the branch name, commit messages, test names, pull request text and comments describe the new behaviour only ("Validate the zone parameter"), never the fault, its effect, its trigger or the private ticket. A test that must hold the triggering input is added after the release.

## Architecture rules
- `trpc.ts` must not import next-auth or Prisma at runtime (context lives in `context.ts`). `lib` never imports server code; browser code never imports `src/server` (`architecture.test.ts`).
- No zod in the browser: request schemas live in `src/server/schemas/*`, never re-exported from `src/lib` (`client-zod-free.test.ts`, `npm run measure:bundle`).
- The tRPC router for clients is `clients` (`client` collides with tRPC's built-in).
- The sidebar user name is read from the DB, not the JWT.
- Feature switches: `src/lib/features.ts` (`feature(name)`). Off means no button, card, menu, setting, search result or guide topic, pages answer not found, and server procedures use `featureProcedure(name)` (NOT_FOUND).
- Logos are never included in list queries (`omit: { logo: true }`); use the cached `project.logos` / `clients.logos` queries.
- Keep new files under about 300 lines and component functions under about 150.

## MCP server
- `POST /api/mcp`, hand-written protocol (core in `packages/trpc-mcp/`), no SDK in the Worker. Auth: personal access tokens or OAuth 2.1 (PKCE S256); both are `api_tokens` rows.
- Every tool calls the tRPC procedures through `createCallerFactory` as the token's owner. Never add a tool that reads Prisma directly.
- A new tool needs an `outputSchema`, a `.describe(...)` on every input, a scenario test, and `npm run mcp:catalog`. Not exposed on purpose: password, tokens, email, account deletion, logos, business details.
- Bridge `bridge/` is published as `usehourly-mcp`: to release, bump `version` in `bridge/package.json` AND `server.json` (top level and `packages[0]`), then merge.

## UI
- The UI spec is `docs/ui-spec.md` (shared rules and the colour legend): read it and the file of the screen before changing how anything looks; update the spec in the same PR when a pattern changes. The rules of one screen are in a file of their own, `docs/ui-spec/pages/<screen>.md`: update the file of the screen you change; a new screen gets a new file and a link under "Per page" in `docs/ui-spec.md`.
- One solid (`primary`) button per screen. Cards go one level deep. A new colour goes into `src/lib/palette.ts` and the legend in the same PR; the colour ratchet only goes down.
- Do not modify `src/components/ui/`; style where it is used.

## Testing
- Scenario tests (journeys), not unit tests. Every bug fix ships with a test that fails without it (put the bug back to prove it). Every new control ships with a test that clicks it and checks the result. Every new or changed procedure has a test that another user's id is refused, and a test that invalid input is refused with no database call; `procedure-contract.test.ts` already checks that a missing session is refused, for every procedure not on its public list.
- `npm run ci` is the one gate (CI, `pre-push`, and `pre-commit` runs rules, Biome and `tsc`). Thresholds only ever tighten. Exempt a line only with `check-rules-ok: <reason>`.
- e2e uses its own D1 folder (`.wrangler/state-e2e`). Never run two servers on the same local D1 files; after a production-build test, kill the preview and its `wrangler`/`workerd` children.
- Every e2e account starts with `e2e-` and is deleted afterwards. A spec joins `withSharedAccount()` only when every test makes and reads only its own `stamp()` data.
- A page or route that reads a new address setting lists it in `SETTINGS` of `e2e/odd-addresses.ts`; `e2e/odd-addresses.spec.ts` asks every page and route with odd input.
- Local runs without the robot check: `TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= npm run dev`.

## Layout
`src/app/(main)/dashboard/<screen>/` (screens, `_components/` beside them) · `src/app/(landing)/` (`/` only) · `src/server/routers/` (tRPC) · `src/server/mcp/` · `src/lib/` (pure rules) · `src/__tests__/` (scenarios) · `e2e/` (Playwright) · `migrations/` (D1) · `packages/` (`trpc-mcp`, `quality-gates`) · `bridge/` (stdio MCP) · `docs/` (`ui-spec.md`, `ui-spec/pages/`, `operations.md`, `decisions/`).
