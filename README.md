# UseHourly

**Your agent keeps your timesheet. You say yes.** UseHourly is a free, open-source, agent-first timesheet: Claude, ChatGPT, Cursor or any MCP agent drafts your time, with proof when it has any, and you approve it in the Inbox. Or log your day in seconds yourself: type `1.5`, `1:30` or `90m`, press Enter, done.

**Live:** https://usehourly.app · Free to use, no paywall, no ads.

[![smithery badge](https://smithery.ai/badge/dzontak/usehourly)](https://smithery.ai/servers/dzontak/usehourly)

https://github.com/zontak-ai/usehourly/raw/main/public/landing/assistant-demo.mp4

![The Month page](public/landing/tour/1-month.webp)

## What it does

- **Quick entry.** Pick a project, type the time the way you would say it, add a note. Or press Start and let the timer count.
- **Month calendar.** Every day of the month with week totals and per-project totals; open a day to add, edit or move its entries.
- **Invoices.** Turn billable hours into a PDF invoice, track paid and unpaid, re-download any time.
- **Totals.** Hours, earned, paid and unpaid for this month, this year and all time. The Tax year view shows hours, earnings, invoiced and received by quarter and month, with Excel export, ready for your accountant.
- **Export.** Excel for any week, month or custom date range (for example March 3 to April 20), and one zip with everything: every client, all time.
- **Try it first.** "Try it with sample data" on the home page opens a throwaway account filled with a month of work. No sign-up; keep it with one click if you like it.
- **Switching from Toggl or Clockify?** Import their CSV export from the Account page. Clients and projects are created for you, and importing the same file twice adds nothing.
- **AI first: works with your assistant (MCP).** Any MCP client (Claude, Cursor, VS Code, ChatGPT, your own agent) can log time, start timers, build a client's timesheet, create a private sign-off link and prepare invoices. See below.
- **Free tools.** [No account needed](https://usehourly.app/tools): an hours calculator, the time between two times, minutes to decimal hours and the time in another time zone.
- **Your data is yours.** Per-user isolation; everything you log can be exported at any time.

## Use it from any AI assistant (MCP server)

UseHourly runs a remote [Model Context Protocol](https://modelcontextprotocol.io) server at `https://usehourly.app/api/mcp` (Streamable HTTP). It has 37 tools for projects, clients, time entries, timers, timesheets, invoices and reports; each one runs as you, so it only sees your own data. Create a token on the Agents page (read-only or read and write, with an expiry), then:

```bash
claude mcp add --transport http usehourly https://usehourly.app/api/mcp --header "Authorization: Bearer <your token>"
```

That example is for Claude Code. Other clients just need the URL and an `Authorization: Bearer <token>` header in their MCP settings.

Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "usehourly": { "url": "https://usehourly.app/api/mcp", "headers": { "Authorization": "Bearer <your token>" } } } }
```

VS Code (`.vscode/mcp.json`):

```json
{ "servers": { "usehourly": { "type": "http", "url": "https://usehourly.app/api/mcp", "headers": { "Authorization": "Bearer <your token>" } } } }
```

For clients that can only run local (stdio) servers, such as Claude Desktop, there is a small bridge published on npm ([`usehourly-mcp`](bridge/README.md)): set the command to `npx` with args `["-y", "usehourly-mcp"]` and `USEHOURLY_API_TOKEN` to your token.

Then ask: "Log 2 hours on the Acme website for yesterday" or "Make an invoice for Acme for September."

## Stack

Next.js 16 (App Router) · React 19 · Tailwind CSS v4 · shadcn/ui · NextAuth v5 (credentials) · tRPC v11 · Prisma 7 with Cloudflare D1 · Vitest · Biome · deployed to Cloudflare Workers with OpenNext.

## Run it locally

You need Node 22+.

```bash
npm install                 # also runs `prisma generate`

cp wrangler.example.jsonc wrangler.jsonc   # then set account_id and database_id (see Deploy)

# .env.local and .dev.vars (keep the two in sync):
#   AUTH_SECRET=<a long random string, e.g. `openssl rand -base64 32`>
#   AUTH_URL=http://localhost:3028

npm run d1:migrate:local    # create the local D1 database
npm run dev                 # http://localhost:3028
```

Register an account on the sign-up page and you are in.

```bash
npm test                    # scenario tests (Vitest)
npx biome check             # lint and format
npx tsc --noEmit            # type check
```

## Deploy

It runs on Cloudflare Workers with a D1 database:

1. `cp wrangler.example.jsonc wrangler.jsonc` and fill in your Cloudflare account id and a D1 database
   (`npx wrangler d1 create usehourly-db`). `wrangler.jsonc` is git-ignored, so your ids stay out of the repo.
2. Put your public address in `.env.production.local`: `NEXT_PUBLIC_APP_URL=https://app.example.com`
   (it is baked into the build) and set the same value as `AUTH_URL` in `wrangler.jsonc`.
3. `npm run d1:migrate:remote`
4. `npx wrangler secret put AUTH_SECRET`
5. `npm run deploy`

### Email (optional)

Password reset and email confirmation need an email service. UseHourly sends through
[Resend](https://resend.com): verify your sending domain there, then set two values on the Worker:

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM        # for example: UseHourly <noreply@your-domain.com>
```

Without them the app works as before, and the forgot-password page says email isn't set up.

### Deploy from GitHub Actions

`.github/workflows/ci.yml` runs the checks and the browser tests on every pull request and every push to `main` or `next`. The
browser tests are skipped when a green push run already tested exactly the same code. On a push to
`main` only, when the checks pass and the browser tests pass or are skipped for that reason, it applies the D1 migrations, deploys and smoke-tests the live site. The deploy reads its
settings from a GitHub **Environment** named `production` (Settings > Environments), with deployment branches limited
to `main`, so pull requests and other branches never see the token.

| Environment secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | a token with Workers Scripts: Edit and D1: Edit |

| Environment variable | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | your Cloudflare account id |
| `D1_DATABASE_ID` | the id of your D1 database |
| `APP_URL` | your public address, for example `https://app.example.com` |

Optional variables: `WORKER_NAME`, `D1_DATABASE_NAME` and `CUSTOM_DOMAIN`. When the smoke test fails twice, the
workflow opens an urgent issue; it never rolls back. `AUTH_SECRET` stays a Worker secret
(`npx wrangler secret put AUTH_SECRET`, once); CI never sees it. `scripts/ci-wrangler-config.mjs`
writes `wrangler.jsonc` from these variables, so no account ids live in the repository.

## Support

UseHourly is free. If it saves you time you can [sponsor it on GitHub](https://github.com/sponsors/zontak-ai).

### Supporters

Thank you to everyone who helps keep UseHourly free:

<!-- supporters:start -->
_Be the first: [sponsor UseHourly on GitHub](https://github.com/sponsors/zontak-ai)._
<!-- supporters:end -->

## Credits and license

Built on the excellent [next-shadcn-admin-dashboard](https://github.com/arhamkhnz/next-shadcn-admin-dashboard) template by Mohammed Arham Khan.

Released under the [MIT License](LICENSE). The code is open; the name "UseHourly" and its logo are not part of the license.

We don't take pull requests, but issues are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
