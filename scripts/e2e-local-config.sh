#!/usr/bin/env bash
# The local config with throwaway secrets that the app needs for the browser tests; writes into the current folder.
# Used by ci.yml, e2e.yml and scripts/waver-repeat.mjs.
set -euo pipefail

cp wrangler.example.jsonc wrangler.jsonc
secret=$(openssl rand -hex 32)
# Dummy provider ids: the tests wait for the "Continue with Google" button as proof the page's script has
# loaded, and that button only renders when a provider is configured. Nothing here ever calls Google or GitHub.
printf 'AUTH_SECRET=%s\nAUTH_URL=http://localhost:3029\nAUTH_GITHUB_ID=e2e\nAUTH_GITHUB_SECRET=e2e\nAUTH_GOOGLE_ID=e2e\nAUTH_GOOGLE_SECRET=e2e\n' "$secret" > .dev.vars
cp .dev.vars .env.local
