import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

const prismaMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ getPrisma: prismaMock }));

const { GET: drillGet, POST: drillPost } = await import("@/app/api/drill/route");

const TOKEN = "FAKE-drill-token-0123456789abcdef0123456789abcdef";
const STAGING = "https://staging.usehourly.app";
const PRODUCTION = "https://usehourly.app";
const EVIDENCE = "\nInvalid `prisma.rateLimit.updateMany()` invocation:\n\n\nInvalid array buffer length";

function failingDb() {
  const db = {
    ...memoryRateLimit(),
    appSetting: { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  };
  db.rateLimit.updateMany.mockRejectedValue(new Error(EVIDENCE));
  return db;
}

const request = (method: "GET" | "POST", url: string, body?: unknown) =>
  new Request(`${url}/api/drill`, {
    method,
    headers: {
      "cf-connecting-ip": "203.0.113.7",
      authorization: `Bearer ${TOKEN}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

let db: ReturnType<typeof failingDb>;
let logs: string[];

function useEnv(url: string, appEnv: string) {
  vi.stubEnv("NEXT_PUBLIC_APP_ENV", appEnv);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", url);
  vi.stubEnv("DRILL_TOKEN", TOKEN);
}

beforeEach(() => {
  db = failingDb();
  prismaMock.mockResolvedValue(db);
  logs = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logs.push(line);
  });
  vi.spyOn(console, "warn").mockImplementation((line: string) => {
    logs.push(line);
  });
  vi.spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(line);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const nothingElseRan = () => {
  expect(db.appSetting.findUnique).not.toHaveBeenCalled();
  expect(db.appSetting.upsert).not.toHaveBeenCalled();
  expect(db.appSetting.deleteMany).not.toHaveBeenCalled();
  expect(db.rateLimit.updateMany).toHaveBeenCalledTimes(1);
  expect(db.rateLimit.update).not.toHaveBeenCalled();
  expect(db.rateLimit.create).not.toHaveBeenCalled();
};

describe("/api/drill when the rate-limit counter write fails", () => {
  it("GET answers 503 busy, logs one warn line and runs nothing else", async () => {
    useEnv(STAGING, "staging");
    const res = await drillGet(request("GET", STAGING));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Busy, try again in a few seconds." });
    expect(res.headers.get("cache-control")).toBe("no-store");

    const lines = logs.map((l) => JSON.parse(l) as Record<string, unknown>);
    const failed = lines.filter((l) => l.event === "drill_limit_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].level).toBe("warn");
    expect(Object.keys(failed[0]).sort()).toEqual(["event", "level", "message", "time"]);
    expect(failed[0].message).toContain("Invalid array buffer length");
    expect(lines.some((l) => l.event === "drill_refused")).toBe(false);
    expect(logs.join("\n")).not.toContain(TOKEN);
    nothingElseRan();
  });

  it("POST stop answers 503 too and does not delete the drill", async () => {
    useEnv(STAGING, "staging");
    const res = await drillPost(request("POST", STAGING, { action: "stop" }));
    expect(res.status).toBe(503);
    expect(db.appSetting.deleteMany).not.toHaveBeenCalled();
    nothingElseRan();
  });

  it("production still answers 404 before any database call", async () => {
    useEnv(PRODUCTION, "production");
    const res = await drillGet(request("GET", PRODUCTION));
    expect(res.status).toBe(404);
    expect(db.rateLimit.updateMany).not.toHaveBeenCalled();
  });
});
