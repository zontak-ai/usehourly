# A drill read that hangs counts as "no drill" (issue 1426, 2026-12-30)

Staging's `/api/health` answered 503 when the read of the drill setting was slow, before the database was asked the check's own question. Production makes no such read, so staging was judged more strictly.

- All drill reads of one check together have their own limit, `DRILL_READS_MS` (1000 ms), after the client is open. When it is reached, the check logs `drill_read_timeout` and goes on. Only opening the database, `SELECT 1` and the probe decide between 200 and 503.
- The drill question is asked once per check: a retry does not repeat it after an answer or a timeout.
- A running drill whose read hangs is ignored.
- The staging worst case is 7.75 s (production stays at 6.75 s), under Night Watch's 10 s.
- The test "on staging, the drill read never finishes" in `hang-guard-journey.test.ts` expected 503. That expectation was the fault, so it now expects 200.
