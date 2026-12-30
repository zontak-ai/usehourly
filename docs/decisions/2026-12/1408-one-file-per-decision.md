# Each decision gets its own file (issue 1408, 2026-12-30)

- Why: almost every job added a section at the end of one monthly file, so two open jobs conflicted there. From 2026-12-29 00:00Z to 2026-12-30 09:50Z, 15 of 18 conflicted rebases touched only `docs/decisions/2026-12.md` and/or `docs/ui-spec.md`.
- A new decision is `docs/decisions/<YYYY-MM>/<issue number>-<short-slug>.md`, first line `# <title> (issue <number>, <date>)`.
- The monthly files `2026-10.md`, `2026-11.md` and `2026-12.md` are closed. They keep their text, so code comments that name them stay true.
- Guard: `src/__tests__/decision-files.test.ts`.
