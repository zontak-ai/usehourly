# Staging deploys by itself after every release (issue 1430, 2026-12-30)

No workflow deployed staging. On 2026-12-30 it still ran a build of 2026-12-19 and missed four migrations.

- **A workflow of its own** (`.github/workflows/staging.yml`), not a job in `ci.yml`. `release.yml` waits for the whole `ci.yml` run, and the next push to `main` waits for its concurrency group, so a job there could delay a release or turn it red.
- **Start:** a green `CI` push run on `main`. Every such run has deployed production. When production was deployed but the run is red for another reason, staging is not deployed; the next release brings it up to date.
- **Only the two ids come from variables** (`CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID` of the GitHub environment `staging`). Worker name, database name and address are fixed in `scripts/ci-wrangler-config.mjs`.
- **Database check:** an id does not say whose database it is, so `scripts/staging-deploy.mjs` asks Cloudflare before the migrations and refuses every id that is not that of `hourly-staging-db`. It uses `wrangler d1 list`: `wrangler d1 info` also reads analytics, which a token with only Workers Scripts and D1 rights may not allow.
- **Token:** `--build-only` and `--publish-only` split the deploy, so the build runs in a step without the token.
- **Issue:** a live release does not close `Staging: the deploy failed`. A person closes it.
- **Concurrency:** it covers the workflow only. A hand deploy at the same moment is not locked out.
