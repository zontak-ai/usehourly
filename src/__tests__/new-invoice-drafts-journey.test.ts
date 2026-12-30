import type { FormEvent, ReactElement, ReactNode } from "react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InvoiceDetailsCard } from "@/app/(main)/dashboard/invoices/new/_components/invoice-details-card";
import { InvoicePreviewCard } from "@/app/(main)/dashboard/invoices/new/_components/invoice-preview";
import { InvoiceReview } from "@/app/(main)/dashboard/invoices/new/_components/invoice-review";
import { NewInvoiceView } from "@/app/(main)/dashboard/invoices/new/_components/new-invoice-view";
import { RunningTimerDialog } from "@/app/(main)/dashboard/invoices/new/_components/running-timer-dialog";
import { DocButton } from "@/components/doc-button";
import { formatDuration } from "@/lib/duration";

import { sqliteWorld } from "./billed-world";
import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";
import { callToolOverHttp } from "./helpers/mcp-http-call";

/**
 * New invoice with a draft waiting (issue 1339): the live card, "Preview invoice" and the saved invoice show the same
 * amount, and the page names what it leaves out. "Preview invoice" also waits for the suggested invoice number, so that
 * no press is lost (issue 1368). The page runs on the small stand-in for React's hooks, over a stand-in for the tRPC
 * client that answers from the real procedures on a migrated SQLite; the drafts come from the real MCP endpoint.
 */
const api = vi.hoisted(() => ({
  /** Each query asked for, by procedure and input. */
  asked: new Map<string, { name: string; input: unknown }>(),
  /** Its answer as the browser receives it; the same object on each render. */
  answers: new Map<string, unknown>(),
  /** The procedures whose query fails, each with its error. */
  failures: new Map<string, Error>(),
  call: async (_name: string, _input: unknown): Promise<unknown> => undefined,
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
  useCallback: <T>(callback: T) => callback,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => {
  const params = new URLSearchParams("client=c1&from=2026-12-01&to=2026-12-31");
  return { useSearchParams: () => params, useRouter: () => ({ push: () => undefined }) };
});
vi.mock("sonner", () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock("@/components/currency-provider", async () => {
  const { formatMoney } = await import("@/lib/money");
  return {
    ClientCurrency: ({ children }: { children: ReactNode }) => children,
    useCurrency: () => "USD",
    useMoney: () => (cents: number) => formatMoney(cents, "USD"),
  };
});
vi.mock("@/components/ui/dialog", () => {
  const plain = ({ children }: { children?: ReactNode }) => children;
  return { Dialog: plain, DialogContent: plain, DialogDescription: plain, DialogHeader: plain, DialogTitle: plain };
});
vi.mock("@/lib/invoice-pdf", () => ({ downloadInvoicePdf: async () => undefined }));
vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: (input?: unknown, options?: { enabled?: boolean }) => {
      if (options?.enabled === false) return { data: undefined, error: null, isLoading: false, isPending: true };
      const failure = api.failures.get(name);
      if (failure) return { data: undefined, error: failure, isLoading: false, isPending: false };
      const key = `${name} ${JSON.stringify(input ?? null)}`;
      api.asked.set(key, { name, input });
      const waiting = !api.answers.has(key);
      return { data: api.answers.get(key), error: null, isLoading: waiting, isPending: waiting };
    },
    useMutation: () => ({ isPending: false, mutateAsync: (input: unknown) => api.call(name, input) }),
    query: (input: unknown) => api.call(name, input),
    invalidate: async () => undefined,
  });
  const router = (name: string) => new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
  const root = (extra: Record<string, unknown>) =>
    new Proxy(extra, { get: (own, key) => own[String(key)] ?? router(String(key)) });
  const utils = root({ client: root({}) });
  return { trpc: root({ useUtils: () => utils }) };
});

const DAY = "2026-12-15";
const TIMER_NOTE = "⚠ A timer is running. Its time is not on this invoice until you stop it.";
const DRAFT_TIMER_NOTE =
  "⚠ A timer is running on a draft. Its time is not included until you stop the timer and approve the draft in your Inbox.";
const ZERO = "rate, so this invoice would be $0.00.";
const NO_APPROVED = "No approved time to bill for Acme in this period.";
const waitingNote = (time: string) => `${time} waiting for your approval is not included.`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 12));
  // The review step scrolls to its top when it opens, and its invoice watches the local date.
  vi.stubGlobal("window", Object.assign(new EventTarget(), { scrollTo: () => undefined }));
  vi.stubGlobal("document", new EventTarget());
  api.asked.clear();
  api.answers.clear();
  api.failures.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Jo, whose client Acme has the project Website (p1) at `rate` cents an hour, and `confirmed` minutes typed on it. */
async function world({ rate = 6000, confirmed = 46 } = {}) {
  const w = sqliteWorld();
  w.db.exec(`UPDATE projects SET hourly_rate = ${rate} WHERE id = 'p1'`);
  if (confirmed) await w.c.entry.create({ projectId: "p1", date: DAY, minutes: confirmed });
  /** One call of a new access token, which only makes drafts; returns the draft's id. */
  async function draft(tool: "log_time" | "start_timer", args: { project?: string; minutes?: number } = {}) {
    const { token } = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
    const reply = await callToolOverHttp(w.prisma, token, { tool, args: { project: "p1", date: DAY, ...args } });
    const { logged, started } = reply.structuredContent as Record<string, { id: string } | undefined>;
    const id = (logged ?? started)?.id ?? "";
    expect(await w.row(id)).toMatchObject({ state: "draft" });
    return id;
  }
  return { ...w, draft };
}

/**
 * The New invoice page over `w`, once everything it asks for is answered. With `isNumberHeld`, the suggested invoice
 * number stays unanswered until `answerNumber`.
 */
async function open(w: Awaited<ReturnType<typeof world>>, { isNumberHeld = false } = {}) {
  let heldProcedure = isNumberHeld ? "invoice.nextNumber" : null;
  const overTheWire = <T>(data: T) => JSON.parse(JSON.stringify(data ?? null)) as T;
  const procedures = w.c as unknown as Record<string, Record<string, (input: unknown) => Promise<unknown>>>;
  api.call = async (name, input) => {
    const [router = "", procedure = ""] = name.split(".");
    return overTheWire(await procedures[router]?.[procedure]?.(input && overTheWire(input)));
  };
  const view = mount(NewInvoiceView, {});
  const page = screen(view);
  const answer = async (key: string) => {
    const query = api.asked.get(key);
    if (query) api.answers.set(key, await api.call(query.name, query.input));
  };
  /** Answers what is asked and not yet answered, until the page asks for nothing new. */
  async function settle() {
    for (;;) {
      page.text();
      const open = [...api.asked].filter(([key, query]) => !api.answers.has(key) && query.name !== heldProcedure);
      if (!open.length) return;
      for (const [key] of open) await answer(key);
      view.rerender({});
    }
  }
  await settle();
  return {
    page,
    /** Reads `entry.list` again, as after a change made elsewhere. */
    async readAgain() {
      for (const key of api.asked.keys()) if (key.startsWith("entry.list ")) await answer(key);
      view.rerender({});
      await settle();
    },
    /** The card's total, or undefined when it has no lines. */
    total: () => {
      const card = screen(mount(InvoicePreviewCard, page.propsOf(InvoicePreviewCard))).text();
      return /Total[\d.]+ h(\$[\d,.]+)/.exec(card)?.[1];
    },
    previewDisabled: () => page.propsOf(DocButton).disabled,
    /** The invoice number the form holds. */
    number: () => page.propsOf(InvoiceDetailsCard).values.number,
    typeNumber: (value: string) => page.propsOf(InvoiceDetailsCard).onNumber(value),
    async answerNumber() {
      heldProcedure = null;
      await settle();
    },
    submit: () =>
      (view.value as ReactElement<{ onSubmit: (e: FormEvent) => void }>).props.onSubmit({
        preventDefault: () => undefined,
      } as FormEvent),
    /** The review step, once it is open. */
    review: () => vi.waitFor(() => page.propsOf(InvoiceReview)),
  };
}

describe("New invoice with a draft waiting (issue 1339)", () => {
  it("#1339: the card, the preview and the saved invoice show the same amount", async () => {
    const w = await world();
    await w.draft("log_time", { minutes: 195 });
    const invoice = await open(w);

    expect(invoice.total()).toBe("$46.00");
    expect(invoice.page.text()).toContain(waitingNote("3:15"));
    expect(invoice.page.link("3:15 waiting for your approval")).toBe("/dashboard/inbox");

    invoice.submit();
    const review = await invoice.review();
    expect(review.snapshot.totalCents).toBe(4600);
    review.onSave();
    const saved = await vi.waitFor(() =>
      w.prisma.invoice.findFirstOrThrow({ where: { number: review.snapshot.number } }),
    );
    expect(saved.total_cents).toBe(4600);
  });

  it("counts the draft once it is approved and the time is read again", async () => {
    const w = await world();
    const id = await w.draft("log_time", { minutes: 195 });
    const invoice = await open(w);

    await w.c.entry.approveDraft(await w.versionShown(id));
    await invoice.readAgain();

    expect(invoice.total()).toBe("$241.00");
    expect(invoice.page.text()).not.toContain("waiting for your approval");
  });

  it("names a running draft beside approved time, and opens the preview without the timer question", async () => {
    const w = await world();
    const id = await w.draft("start_timer");
    expect((await w.row(id)).minutes).toBe(0);
    const invoice = await open(w);

    expect(invoice.total()).toBe("$46.00");
    expect(invoice.page.text()).toContain(DRAFT_TIMER_NOTE);
    expect(invoice.page.text()).not.toContain("Its time is not on this invoice until you stop it.");
    expect(invoice.page.link("approve the draft in your Inbox")).toBe("/dashboard/inbox");

    invoice.submit();

    expect((await invoice.review()).snapshot.totalCents).toBe(4600);
    expect(invoice.page.propsOf(RunningTimerDialog).choice).toBeNull();
  });

  it("has nothing to bill with only a running draft, and names its time once the timer is stopped", async () => {
    const w = await world({ confirmed: 0 });
    await w.draft("start_timer");
    const invoice = await open(w);

    expect(invoice.page.text()).toContain(NO_APPROVED);
    expect(invoice.page.text()).not.toContain("Log time");
    expect(invoice.page.text()).toContain(DRAFT_TIMER_NOTE);
    expect(invoice.page.link("approve the draft in your Inbox")).toBe("/dashboard/inbox");
    expect(invoice.previewDisabled()).toBe(true);

    vi.setSystemTime(new Date(2026, 11, 15, 12, 1));
    const stopped = await w.c.entry.stop();
    await invoice.readAgain();

    expect(invoice.page.text()).not.toContain(DRAFT_TIMER_NOTE);
    expect(invoice.page.text()).toContain(waitingNote(formatDuration(stopped.minutes)));
  });

  it("has nothing to bill with only a stopped draft, and names its time", async () => {
    const w = await world({ confirmed: 0 });
    await w.draft("log_time", { minutes: 195 });
    const invoice = await open(w);

    expect(invoice.page.text()).toContain(NO_APPROVED);
    expect(invoice.page.text()).not.toContain("Log time");
    expect(invoice.page.text()).toContain(waitingNote("3:15"));
    expect(invoice.previewDisabled()).toBe(true);
  });

  it("still asks about a confirmed running timer", async () => {
    const w = await world();
    await w.c.entry.start({ projectId: "p1", date: DAY });
    const invoice = await open(w);

    expect(invoice.page.text()).toContain(TIMER_NOTE);
    expect(invoice.page.text()).not.toContain("A timer is running on a draft.");

    invoice.submit();

    expect(invoice.page.propsOf(RunningTimerDialog).choice).not.toBeNull();
    expect(() => invoice.page.propsOf(InvoiceReview)).toThrow("No InvoiceReview is shown");
  });

  it("speaks of approved time in the $0.00 warning while a draft with a rate waits", async () => {
    const w = await world({ rate: 0 });
    w.db.exec(
      `INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p3', 'u1', 'c1', 'App', 6000, 1)`,
    );
    const id = await w.draft("log_time", { project: "p3", minutes: 195 });
    const invoice = await open(w);
    const text = invoice.page.text();

    expect(text).toContain(`Every project with approved time to bill in this period has a $0.00 ${ZERO}`);
    expect(text).not.toContain("Every project in this period has");
    expect(text).toContain(waitingNote("3:15"));
    expect(text).toContain("Website·Rate per hour");
    expect(text.match(/Rate per hour/g)).toHaveLength(1);
    expect(invoice.previewDisabled()).toBe(true);

    await w.c.entry.approveDraft(await w.versionShown(id));
    await invoice.readAgain();

    expect(invoice.page.text()).not.toContain(ZERO);
    expect(invoice.total()).toBe("$195.00");
    expect(invoice.previewDisabled()).toBe(false);
  });

  it("keeps the $0.00 warning's words without a draft", async () => {
    const invoice = await open(await world({ rate: 0 }));

    expect(invoice.page.text()).toContain(`Every project in this period has a $0.00 ${ZERO}`);
  });
});

describe("New invoice before the suggested number is there (issue 1368)", () => {
  it("#1368: Preview invoice waits for the suggested number, and the review step carries it", async () => {
    const invoice = await open(await world(), { isNumberHeld: true });

    expect(invoice.total()).toBe("$46.00");
    expect(invoice.previewDisabled()).toBe(true);

    await invoice.answerNumber();

    expect(invoice.previewDisabled()).toBe(false);
    invoice.submit();
    // The world already holds INV-2026-004 (billed-world.ts).
    expect((await invoice.review()).snapshot.number).toBe("INV-2026-005");
  });

  it("#1368: when the suggestion fails, Preview invoice is on and a typed number is previewed", async () => {
    api.failures.set("invoice.nextNumber", new Error("The server did not answer"));
    const invoice = await open(await world());

    expect(invoice.number()).toBe("");
    expect(invoice.previewDisabled()).toBe(false);

    invoice.typeNumber("INV-2026-042");
    invoice.submit();

    expect((await invoice.review()).snapshot.number).toBe("INV-2026-042");
  });

  it("#1368: a number typed while the suggestion is unanswered turns the button on and is kept", async () => {
    const invoice = await open(await world(), { isNumberHeld: true });

    invoice.typeNumber("A-7");
    expect(invoice.previewDisabled()).toBe(false);

    await invoice.answerNumber();

    expect(invoice.number()).toBe("A-7");
  });

  it("#1368: a number cleared by hand leaves Preview invoice on, so the browser can point at the field", async () => {
    const invoice = await open(await world());
    expect(invoice.number()).toBe("INV-2026-005");

    invoice.typeNumber("");

    expect(invoice.number()).toBe("");
    expect(invoice.previewDisabled()).toBe(false);
  });
});
