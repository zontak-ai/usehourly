# The pull request check waver-repeat runs a wavering test 20 times (issue 1443, 2027-01-02)

**Why:** the issue of a wavering test ordered "run this test 20 times first". Forge's builder has no browser, so its plan had to say "not done", and a person had to merge.

**Decision:**
- The issue orders nobody to run the test. It says that the pull request's check does it, and that the pull request names the cause.
- The check: a pull request that closes such an issue gets `waver-repeat`, which runs the test 20 times on each screen.
- A screen that the issue names needs 20 of 20; skipped or absent there is red. Any other screen that ran the test needs 20 of 20 too. Any other screen that only skipped it is named in the log and is not red.
- All of GitHub's closing words are read, before `#N` only.
- 20 of 20 shows that no run of 20 failed. It is no proof for a rare fault: a test that fails 1 time in 33 still passes 20 of 20 about 54 times in 100.
- A failed lookup of the issue makes `waver-repeat` red, never skipped, because GitHub counts a skipped job as success. So `waver-repeat` alone is enough as a required check.
- The repeats of the `serial` project run one at a time (`workers: 1`): its spec writes a setting that all accounts see. All other tests keep the 2 workers of CI.
- Off switch for the check: repository variable `WAVER_REPEAT=off`.
- Time limit: 45 minutes for the job `waver-repeat`.

**No count in the release:** the ticket also asked the release to run the test 20 times and to write the result into the issue. That ran code of `next` in the job that holds the keys of the release, and each way to separate the two brought new faults. There were only 3 wavering tickets so far, and the release does not need the count, because the check does the 20 runs.

Operations: `docs/operations.md`, "Staging and releases".
