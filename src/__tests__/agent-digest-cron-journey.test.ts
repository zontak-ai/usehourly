import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as cronPost } from "@/app/api/cron/weekly-reminders/route";
import { getPrisma } from "@/lib/prisma";
import { cronToken } from "@/lib/reminder-token";
import { runAgentDigests } from "@/server/agent-digest";

vi.mock("@/lib/prisma", () => ({ getPrisma: vi.fn() }));
vi.mock("@/server/agent-digest", () => ({
  runAgentDigests: vi.fn(async () => ({ considered: 0, due: 0, sent: 0, failed: 0 })),
}));
const switches = vi.hoisted(() => ({ agentAutoLog: false }));
vi.mock("@/lib/features", async (orig) => {
  const real = await orig<typeof import("@/lib/features")>();
  return { ...real, feature: (name: never) => (name === "agentAutoLog" ? switches.agentAutoLog : real.feature(name)) };
});

const SECRET = "test-secret";
const env = { ...process.env };

const db = {
  rateLimit: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  emailToken: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  oauthCode: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  timesheetShare: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  invoiceLink: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  entryChange: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  invoice: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
  authUser: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
};

const call = async () =>
  cronPost(
    new Request("https://usehourly.app/api/cron/weekly-reminders", {
      method: "POST",
      headers: { authorization: `Bearer ${await cronToken(SECRET)}` },
    }),
  );

describe("the hourly cron route and the evening email switch", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    process.env.NEXT_PUBLIC_APP_URL = "https://usehourly.app";
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "UseHourly <hello@usehourly.app>";
    vi.mocked(getPrisma).mockResolvedValue(db as never);
    vi.mocked(runAgentDigests).mockClear();
  });
  afterEach(() => {
    process.env = { ...env };
    switches.agentAutoLog = false;
  });

  it("with the switch off, does not run the evening email and has no agentDigests key", async () => {
    const body = await (await call()).json();
    expect(runAgentDigests).not.toHaveBeenCalled();
    expect(body).not.toHaveProperty("agentDigests");
    expect(body).toHaveProperty("invoiceReminders");
  });

  it("with the switch on, runs it and answers with agentDigests", async () => {
    switches.agentAutoLog = true;
    const body = (await (await call()).json()) as { agentDigests: unknown };
    expect(runAgentDigests).toHaveBeenCalledTimes(1);
    expect(body.agentDigests).toEqual({ considered: 0, due: 0, sent: 0, failed: 0 });
  });
});
