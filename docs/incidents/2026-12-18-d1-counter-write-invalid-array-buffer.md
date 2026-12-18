# D1 "Invalid array buffer length" on rate-limit counter writes

Issue #595, follow-up of #588 (PR #594). Closed as **no root-cause hunt**: the user-facing 500 is fixed, and the
error is written down here so triage can find it.

## What was seen

D1 threw `Invalid array buffer length` from `prisma.rateLimit.updateMany()` in `hitRateLimit`
(`src/lib/rate-limit.ts`, the first statement, which starts a fresh window). The evidence, exactly as
`src/__tests__/drill-limit-failure-journey.test.ts` holds it:

```text

Invalid `prisma.rateLimit.updateMany()` invocation:


Invalid array buffer length
```

- Incident `usehourly:a4348c3200ca8cee` hit the MCP failed-attempt counter (`mcp-fail:` keys): /api/mcp answered
  500, not 401.
- The same error hit the MCP per-token counter (`mcp:<tokenId>`): a valid token got a 500.

Root cause unknown. It was never reproduced.

## What the app does now

Paths where this error was seen, and what each does when the counter write throws:

- MCP per-token counter (`countTokenCall` in `src/server/mcp/http.ts`): logs `mcp_rate_limit_failed` (fields
  `accessId` and `error`) and still answers the call. Pinned by `src/__tests__/mcp-rate-limit-failure-journey.test.ts`.
- MCP failed-attempt counter (`failed` in `authenticateMcp`, `src/server/mcp/auth.ts`): logs
  `mcp_fail_counter_failed` and still answers 401 (a timeout logs `mcp_fail_counter_timeout` instead). Pinned by
  `src/__tests__/mcp-fail-counter-journey.test.ts`.
- /api/drill, staging only (`countCall` in `src/app/api/drill/route.ts`): logs `drill_limit_failed` (field `message`,
  first 300 characters) and answers 503; the token is not checked and nothing runs. Pinned by
  `src/__tests__/drill-limit-failure-journey.test.ts`.

`hitRateLimit` has other callers (sign-in, sign-up, invoices, OAuth and more). This error was not seen on them, and
their handling of a failed counter write is not covered by this note.

## Status

Status: no root-cause hunt. Reopen only if it recurs.

"Recurs" means a new `mcp_rate_limit_failed`, `mcp_fail_counter_failed` or `drill_limit_failed` line with
`Invalid array buffer length` in its message; when that happens, open a new issue that links this file and #595.
