# The release counts a wavering test, and the pull request check waver-repeat proves its repair (issue 1443, 2027-01-02)

**Why:** the issue of a wavering test ordered "run this test 20 times first". Forge's builder has no browser, so its plan had to say "not done", and a person had to merge.

**Decision:**
- The release counts: before a `Wavering test:` issue opens, the test runs 20 times on the commit of `next` and the result is written into the issue (`scripts/waver-repeat.mjs count`). A count that cannot be made is written as `not counted: <reason>`.
- CI proves the repair: a pull request that closes such an issue gets the check `waver-repeat`, which runs the test 20 times on each screen and needs 20 of 20.
- A failed lookup of the issue makes `waver-repeat` red, never skipped, because GitHub counts a skipped job as success. So `waver-repeat` alone is enough as a required check.
- The repeats of the `serial` project run one at a time (`workers: 1`): its spec writes a setting that all accounts see. All other tests keep the 2 workers of CI.
- Off switch for the check: repository variable `WAVER_REPEAT=off`.
- Time limits: 10 minutes for one Playwright run, 20 minutes for all counting of one release run, 45 minutes for the job `waver-repeat`.
- The count runs the code of `next` in a release step of its own, which has no token and reads no secret: removing the token from the child processes alone would leave it readable in the environment of their parents. The counted commands get no `GITHUB_ENV`, and every process that they leave in their worktree is killed.

Operations: `docs/operations.md`, "Staging and releases".
