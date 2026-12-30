# Staging's smoke test waits for the deployed commit (issue 1432, 2026-12-30)

The smoke test ran directly after the deploy. A short delay before the new build answered failed the run, and the smoke test could pass against the previous build.

- **Version:** staging's 200 answer of `/api/health` has `version`, the commit. `staging.yml` sets it at build time (`NEXT_PUBLIC_APP_COMMIT`). Production's answer has none. The repository is public, so the commit reveals nothing new.
- **Wait:** `scripts/wait-for-staging-version.mjs` uses the bounded loop of `scripts/wait-for-new-scripts.mjs` (30 tries, 10 s apart, request time included) and fails the job when the time is over. Production's shell loop in `ci.yml` stays as it is.
- **A 503 does not end the wait,** also from the new build: its body stays `{"ok":false}`, which the drills rely on.
- **Hand deploy:** it has no `version`, because its working tree need not match a commit. `npm run staging:smoke` does not wait.
