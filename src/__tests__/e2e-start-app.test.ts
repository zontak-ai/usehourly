import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Agent, get, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";

// The browser tests' copy of the app (e2e/start-app.mjs) must not close an idle connection while a test may still
// reuse it: the test then fails with ECONNRESET although the app has no fault (#1083).
const ROOT = join(__dirname, "../..");
const DIST_DIR = "build";

// Node closes an idle connection after 5 s; newer versions add a buffer of 1 s.
const PAST_DEFAULT_IDLE_LIMIT_MS = 7_500;
// Longer than the client waits, so its second request arrives while the server is still busy.
const SERVER_BUSY_MS = 9_000;
const BUSY_PATH = "/then-busy";

// Stands in for `npx next build` and `npx next start`. Like Next, the server changes Node's default idle limit only
// when it gets --keepAliveTimeout. After it answers BUSY_PATH, its event loop is blocked for SERVER_BUSY_MS. Node then
// runs the timer that closes idle connections before it reads the request that arrived meanwhile. So the race that a
// browser test meets rarely (the server closes while a request is on its way) happens every time. Blocking the client
// instead does not work: the agent of Node 22.24 does not reuse a connection that the server has already closed.
const FAKE_NPX = `#!/usr/bin/env node
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (args[1] === "build") {
  require("node:fs").mkdirSync(process.env.NEXT_DIST_DIR, { recursive: true });
} else if (args[1] === "start") {
  const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${SERVER_BUSY_MS});
  const server = require("node:http").createServer((request, response) => {
    if (request.url === "${BUSY_PATH}") response.on("finish", () => setImmediate(block));
    response.end("ok");
  });
  const keepAlive = option("--keepAliveTimeout");
  if (keepAlive !== undefined) server.keepAliveTimeout = Number(keepAlive);
  server.listen(Number(option("-p")), "127.0.0.1", () => {
    console.log("listening " + server.address().port + " " + keepAlive);
  });
} else {
  throw new Error("Unexpected command: npx " + args.join(" "));
}
`;

let folder = "";
let app: ChildProcess | undefined;
let agent: Agent;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "start-app-"));
  writeFileSync(join(folder, "npx"), FAKE_NPX, { mode: 0o755 });
  agent = new Agent({ keepAlive: true, maxSockets: 1 });
});

afterEach(async () => {
  agent.destroy();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, "exit");
    app.kill("SIGTERM");
    await exited;
  }
  app = undefined;
  rmSync(folder, { recursive: true, force: true });
});

/** Runs the real start script; resolves when its server listens, with the port and the --keepAliveTimeout it got. */
async function startApp() {
  const { E2E_PERSIST: _persist, E2E_REBUILD: _rebuild, ...inherited } = process.env;
  const child = spawn(process.execPath, [join(ROOT, "e2e/start-app.mjs")], {
    cwd: folder,
    env: { ...inherited, PATH: `${folder}:${process.env.PATH}`, E2E_PORT: "0", NEXT_DIST_DIR: DIST_DIR },
    stdio: ["ignore", "pipe", "inherit"],
  });
  app = child;
  const output: string[] = [];
  for await (const line of createInterface({ input: child.stdout })) {
    output.push(line);
    const listening = /^listening (\d+) (\S+)$/.exec(line);
    if (listening) return { port: Number(listening[1]), keepAliveMs: Number(listening[2]) };
  }
  throw new Error(`e2e/start-app.mjs ended before its server listened:\n${output.join("\n")}`);
}

/** Sends a GET on the pooled agent and reads the whole answer. */
async function send(port: number, path: string) {
  const request = get({ host: "127.0.0.1", port, path, agent });
  const [response] = (await once(request, "response")) as [IncomingMessage];
  response.resume();
  await once(response, "end");
  return { status: response.statusCode, isReused: request.reusedSocket };
}

describe("the browser tests' copy of the app keeps idle connections open", () => {
  it("#1083: answers a request on a connection idle past Node's default limit", { timeout: 30_000 }, async () => {
    const { port } = await startApp();
    const pooled = once(agent, "free");
    expect(await send(port, BUSY_PATH)).toEqual({ status: 200, isReused: false });
    await pooled;

    await setTimeout(PAST_DEFAULT_IDLE_LIMIT_MS);
    expect(await send(port, "/")).toEqual({ status: 200, isReused: true });
  });

  /** Reads a duration written as a number or a product of numbers, such as `30 * 60_000`. */
  function milliseconds(expression: string, file: string) {
    const factors = expression.split("*").map((factor) => factor.trim());
    const value = factors.every((factor) => /^\d[\d_]*$/.test(factor))
      ? factors.reduce((product, factor) => product * Number(factor.replaceAll("_", "")), 1)
      : 0;
    // Playwright reads 0 as "no limit", which no keep-alive value can exceed.
    if (value <= 0) throw new Error(`${file}: cannot read the test timeout "${expression}"`);
    return value;
  }

  /** Every test timeout of the browser suite, with the file that sets it. */
  function testTimeouts() {
    const config = "playwright.config.ts";
    const suiteTimeout = /^ {2}timeout: (.+),$/m.exec(readFileSync(join(ROOT, config), "utf8"));
    if (!suiteTimeout) throw new Error(`${config}: has no test timeout`);
    const specs = readdirSync(join(ROOT, "e2e"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".ts"))
      .map((path) => join("e2e", path));
    const ownTimeouts = specs.flatMap((file) =>
      [...readFileSync(join(ROOT, file), "utf8").matchAll(/\btest\.setTimeout\((.*)\);/g)].map(([, expression]) => ({
        file,
        ms: milliseconds(expression, file),
      })),
    );
    return [{ file: config, ms: milliseconds(suiteTimeout[1], config) }, ...ownTimeouts];
  }

  it("#1083: for longer than any browser test may run", async () => {
    const { keepAliveMs } = await startApp();
    const timeouts = testTimeouts();
    expect(timeouts).toContainEqual({ file: "e2e/every-control.spec.ts", ms: 1_800_000 });
    for (const { file, ms } of timeouts) expect(keepAliveMs, file).toBeGreaterThan(ms);
  });
});
