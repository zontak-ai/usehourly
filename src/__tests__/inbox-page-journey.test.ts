import type { ComponentProps } from "react";

import { TRPCClientError } from "@trpc/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxCount } from "@/app/(main)/dashboard/_components/header/inbox-count";
import { TopbarTimer } from "@/app/(main)/dashboard/_components/header/topbar-timer";
import { useProjectEditing } from "@/app/(main)/dashboard/clients/_components/use-project-editing";
import { InboxDraftRow } from "@/app/(main)/dashboard/inbox/_components/inbox-draft-row";
import { InboxQuestions } from "@/app/(main)/dashboard/inbox/_components/inbox-questions";
import { RejectConfirm, RejectSeveral } from "@/app/(main)/dashboard/inbox/_components/inbox-reason";
import { InboxView } from "@/app/(main)/dashboard/inbox/_components/inbox-view";
import { entryFormText } from "@/components/day/entry-edit-form";
import { DeleteEntryConfirm } from "@/components/delete-entry-dialog";
import { MergeDaysPanel } from "@/components/merge-days-panel";
import { MergeEntriesBar } from "@/components/merge-entries-bar";
import { STOPPED_EVENT, type Stopped, TIMER_LOCK_MS, TimerPanel } from "@/components/timer-panel";
import { useUndoEntry } from "@/components/use-undo-entry";
import type { InboxDraft, InboxQuestion } from "@/lib/inbox";

import { screen } from "./helpers/drawn-screen";
import { stubFormFields } from "./helpers/form-fields";
import { mount } from "./helpers/hook-runtime";

/**
 * The Inbox page and the actions elsewhere that change its drafts. The components run on the small
 * stand-in for React's hooks (node has no DOM), over a stand-in for the tRPC client that records what is refreshed.
 * The real focus and keyboard are in e2e/inbox.spec.ts.
 */

const api = vi.hoisted(() => ({
  /** What each query answers, by procedure; a query not named here is still loading. */
  queries: {} as Record<
    string,
    { data?: unknown; isError?: boolean; isFetchNextPageError?: boolean; hasNextPage?: boolean }
  >,
  /** Answers a mutation, given what was sent. */
  answer: async (_procedure: string, _input?: unknown): Promise<unknown> => ({}),
  invalidated: [] as string[],
  /** Holds the reload that follows an invalidation, by procedure; a query not named here has reloaded at once. */
  reloads: {} as Record<string, Promise<void>>,
  refetched: [] as string[],
  /** The paged queries whose next page was asked for. */
  nextPages: [] as string[],
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("next/link", () => ({ default: "a" }));
/** Puts the row back that the screen took away before the server answered. */
const putRowBack = vi.hoisted(() => vi.fn());
vi.mock("@/components/use-optimistic-entries", () => ({
  useOptimisticEntries: () => ({ remove: async () => putRowBack }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/trpc", () => {
  const query = (name: string) => ({
    isPending: !api.queries[name],
    isError: false,
    refetch: async () => void api.refetched.push(name),
    ...api.queries[name],
  });
  const procedure = (name: string) => ({
    useQuery: () => query(name),
    useInfiniteQuery: () => ({ ...query(name), fetchNextPage: async () => void api.nextPages.push(name) }),
    useMutation: () => ({ isPending: false, mutateAsync: (input: unknown) => api.answer(name, input) }),
    invalidate: async () => {
      api.invalidated.push(name);
      await api.reloads[name];
    },
    getData: () => api.queries[name]?.data,
  });
  const router = (name: string) => new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
  /** The plain client (`utils.client`): the same answers, called without a hook. */
  const plainRouter = (name: string) =>
    new Proxy({}, { get: (_, key) => ({ mutate: (input: unknown) => api.answer(`${name}.${String(key)}`, input) }) });
  const client = new Proxy({}, { get: (_, key) => plainRouter(String(key)) });
  const routers = new Proxy({}, { get: (_, key) => (key === "client" ? client : router(String(key))) });
  return {
    trpc: new Proxy({}, { get: (_, key) => (key === "useUtils" ? () => routers : router(String(key))) }),
  };
});

const draft: InboxDraft = {
  id: "d1",
  date: "2026-10-20",
  project_id: "p1",
  project: "Acme / Website",
  minutes: 90,
  note: "login fix",
  proof: [],
  started_at: null,
  updated_at: "2026-10-20T10:00:00.000Z",
};
const question: InboxQuestion = {
  id: "q1",
  question: "Which project?",
  answers: ["Website", "App"],
  date: null,
  asked_by: "Flow",
  asked_at: "2026-10-20T15:10:00.000Z",
};
const entry = (id: string, date = "2026-10-20") => ({
  id,
  project_id: "p1",
  date,
  minutes: 45,
  note: id,
  started_at: null,
  project: { name: "Website" },
});

beforeEach(() => {
  // The page watches the date and the timer on these two; nothing else of a browser is needed.
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", title: "" }));
  api.queries = {};
  api.answer = async () => ({});
  api.invalidated = [];
  api.reloads = {};
  api.refetched = [];
  api.nextPages = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const LISTS = ["entry.list", "entry.drafts"];
const listsRefreshed = () => LISTS.filter((name) => api.invalidated.includes(name));
/** The server's refusal with this code, as the tRPC client throws it. */
const refusal = (code: string, message = "No.") =>
  TRPCClientError.from({ error: { message, code: -32000, data: { code, httpStatus: 400 } } });

describe("Stop on the timer bar after the timer was stopped elsewhere (issue 1324)", () => {
  it.each([
    { code: "NOT_FOUND", message: "No timer is running.", refreshed: ["entry.running", "entry.list"] },
    { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong.", refreshed: [] },
  ])("refused with $code, it shows the message and refreshes $refreshed", async ({ code, message, refreshed }) => {
    const project = { name: "Website", client: { name: "Acme" } };
    api.queries["entry.running"] = { data: { id: "t1", started_at: "2026-10-20T10:00:00.000Z", note: "", project } };
    api.answer = () => Promise.reject(refusal(code, message));
    const view = mount(TimerPanel, undefined);
    screen(view).press("Stop");
    await vi.waitFor(() => expect(toast.error).toHaveBeenLastCalledWith(message));
    expect(api.invalidated).toEqual(refreshed);
    view.unmount();
  });
});

describe("the running timer's clock in the top bar (issue 1333)", () => {
  /** A resumed timer: started 30 minutes before the test's time, with 15 minutes from before. */
  const resumed = {
    id: "t1",
    started_at: "2026-10-20T10:00:00.000Z",
    minutes: 15,
    note: "",
    project: { name: "Website", client: { name: "Acme" } },
  };
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-20T10:30:00.000Z") });
    vi.mocked(toast.success).mockClear();
    api.queries["entry.running"] = { data: resumed };
  });
  /** Records what is sent; a stop answers with the saved entry. */
  function recordCalls() {
    const sent: unknown[] = [];
    api.answer = async (name, input) => {
      sent.push([name, input]);
      return { ...resumed, minutes: 45, project_id: "p1" };
    };
    return sent;
  }

  it("draws nothing without a running timer", () => {
    api.queries["entry.running"] = { data: null };
    const view = mount(TopbarTimer, undefined);
    expect(view.value).toBeNull();
    view.unmount();
  });

  it("counts the minutes a resumed entry already had, each second, and names the client and project", async () => {
    const view = mount(TopbarTimer, undefined);
    const clock = screen(view);
    expect(clock.byRole("timer")).toEqual(["0:45:00"]);
    expect(clock.text()).toContain("Acme / Website");
    await vi.advanceTimersByTimeAsync(1000);
    expect(clock.byRole("timer")).toEqual(["0:45:01"]);
    view.unmount();
  });

  it("shows the right time at once when a timer appears long after the page opened", async () => {
    api.queries["entry.running"] = { data: null };
    const view = mount(TopbarTimer, undefined);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    const startedAMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    api.queries["entry.running"] = { data: { ...resumed, minutes: 0, started_at: startedAMinuteAgo } };
    view.rerender(undefined);
    expect(screen(view).byRole("timer")).toEqual(["0:01:00"]);
    view.unmount();
  });

  it("Stop saves the time and says what was saved; Undo deletes that entry", async () => {
    const sent = recordCalls();
    const view = mount(TopbarTimer, undefined);
    screen(view).press("Stop timer");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([["entry.stop", undefined]]);
    expect(api.invalidated).toEqual(["entry.running", "entry.list"]);
    expect(toast.success).toHaveBeenLastCalledWith("Saved 0:45 · Website · Acme", {
      action: { label: "Undo", onClick: expect.any(Function) },
    });

    const action = vi.mocked(toast.success).mock.lastCall?.[1]?.action as unknown as { onClick: () => void };
    action.onClick();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.at(-1)).toEqual(["entry.delete", { id: "t1" }]);
    expect(toast.success).toHaveBeenLastCalledWith("Undone. Nothing was saved.");
    view.unmount();
  });

  it.each([
    { code: "NOT_FOUND", message: "No timer is running.", refreshed: ["entry.running", "entry.list"] },
    { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong.", refreshed: [] },
  ])("Stop refused with $code shows the message and refreshes $refreshed", async ({ code, message, refreshed }) => {
    api.answer = () => Promise.reject(refusal(code, message));
    const view = mount(TopbarTimer, undefined);
    screen(view).press("Stop timer");
    await vi.advanceTimersByTimeAsync(0);
    expect(toast.error).toHaveBeenLastCalledWith(message);
    expect(api.invalidated).toEqual(refreshed);
    expect(toast.success).not.toHaveBeenCalled();
    view.unmount();
  });

  it("the Time page's bar on another day counts the same time", () => {
    const view = mount(TimerPanel, undefined);
    expect(screen(view).byRole("timer")).toEqual(["0:45:00"]);
    view.unmount();
  });
});

describe("the delete question and its Undo (issue 1335)", () => {
  const doomed = {
    id: "e1",
    date: "2026-10-20",
    minutes: 45,
    note: "login fix",
    project: { name: "Website", client: { name: "Acme" } },
  };
  const copy = { copy: "the deleted row", signature: "signed" };

  /** Confirms the question and presses Undo in the toast; `restore` answers the Undo. */
  async function deleteThenUndo(restore: () => Promise<unknown>) {
    vi.mocked(toast.success).mockClear();
    const sent: unknown[] = [];
    api.answer = async (name, input) => {
      sent.push([name, input]);
      return name === "entry.restore" ? restore() : { ok: true, undo: copy };
    };
    const onClose = vi.fn();
    const question = screen(mount(DeleteEntryConfirm, { entry: doomed, onClose }));
    expect(question.text()).toContain("login fix");
    expect(question.text()).not.toContain("undone");
    question.press("Delete entry");
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(sent).toEqual([["entry.delete", { id: "e1", undoable: true }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Exactly these options: no `duration`, so it stays as long as the other Undo toasts.
    expect(toast.success).toHaveBeenLastCalledWith("Entry deleted.", {
      action: { label: "Undo", onClick: expect.any(Function) },
    });

    api.invalidated = [];
    const action = vi.mocked(toast.success).mock.lastCall?.[1]?.action as unknown as { onClick: () => void };
    action.onClick();
    return sent;
  }

  it("Undo sends the copy back, refreshes the lists and says that the entry is back", async () => {
    const sent = await deleteThenUndo(async () => ({ id: "e1" }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenLastCalledWith("The entry is back."));
    expect(sent.at(-1)).toEqual(["entry.restore", copy]);
    expect(listsRefreshed()).toEqual(LISTS);
    expect(putRowBack).not.toHaveBeenCalled();
  });

  it("a refused Undo shows the server's message", async () => {
    const message = "This entry's project was deleted, so the entry can't be brought back.";
    await deleteThenUndo(() => Promise.reject(refusal("NOT_FOUND", message)));
    await vi.waitFor(() => expect(toast.error).toHaveBeenLastCalledWith(message));
    expect(toast.success).not.toHaveBeenCalledWith("The entry is back.");
  });
});

describe("the menu's count after an action elsewhere (issue 1043)", () => {
  it("a merge on a day refreshes the drafts", async () => {
    api.answer = async () => ({ merged: 2, minutes: 90 });
    const bar = screen(mount(MergeEntriesBar, { entries: [entry("a"), entry("b")] }));
    bar.press("Merge 2 Website entries into one");
    bar.press("Merge");
    await vi.waitFor(() => expect(listsRefreshed()).toEqual(LISTS));
  });

  it("a merge of several days refreshes the drafts, also when one day was refused", async () => {
    const answers = [Promise.resolve({}), Promise.reject(new Error("No."))];
    api.answer = () => answers.shift() ?? Promise.resolve({});
    const days = ["2026-10-19", "2026-10-20"].flatMap((date) => [entry(`a ${date}`, date), entry(`b ${date}`, date)]);
    screen(mount(MergeDaysPanel, { entries: days })).press("Merge all 2 days");
    await vi.waitFor(() => expect(listsRefreshed()).toEqual(LISTS));
    expect(answers).toEqual([]);
  });

  it("a saved project edit refreshes the drafts, whose lines name the project", async () => {
    stubFormFields();
    const fields = Object.entries({ name: "Renamed", clientId: "c1", rate: "100", website: "" });
    const submit = { preventDefault: () => undefined, currentTarget: fields } as unknown;
    await mount(useProjectEditing, undefined).value.saveProject(submit as React.FormEvent<HTMLFormElement>, "p1");
    expect(listsRefreshed()).toEqual(LISTS);
  });

  it("Undo of time just saved refreshes the drafts", async () => {
    expect(await mount(useUndoEntry, undefined).value.undo("d1")).toBe(true);
    expect(listsRefreshed()).toEqual(LISTS);
  });

  it("Discard after a stopped timer refreshes the drafts", async () => {
    vi.useFakeTimers();
    const view = mount(TimerPanel, undefined);
    const detail: Stopped = { id: "d1", minutes: 5, where: "Website · Acme" };
    window.dispatchEvent(new CustomEvent(STOPPED_EVENT, { detail }));
    await vi.advanceTimersByTimeAsync(TIMER_LOCK_MS);
    screen(view).press("Discard");
    await vi.advanceTimersByTimeAsync(0);
    expect(listsRefreshed()).toEqual(LISTS);
    view.unmount();
  });
});

describe("the Inbox page", () => {
  const clients = [
    { id: "c1", name: "Acme", color: "#111111", projects: [{ id: "p1", name: "Website" }] },
    { id: "c2", name: "Beta", color: "#222222", projects: [{ id: "p2", name: "App" }] },
  ];
  function open(drafts: InboxDraft[], listed = clients) {
    api.queries["entry.drafts"] = { data: { drafts, recent: [] } };
    api.queries["clients.list"] = { data: listed };
    return screen(mount(InboxView, undefined));
  }
  const rowProps: ComponentProps<typeof InboxDraftRow> = {
    draft,
    project: null,
    isEditing: false,
    isRejecting: false,
    isOtherOpen: false,
    isBusy: false,
    onEdit: vi.fn(),
    onAskReject: vi.fn(),
    onCancel: vi.fn(),
    onApprove: vi.fn(),
    onSave: vi.fn(),
    onReject: vi.fn(),
  };

  it.each([
    { isBusy: true, closed: 0 },
    { isBusy: false, closed: 1 },
  ])("cancel closes the edit form only while nothing is being sent (busy: $isBusy)", ({ isBusy, closed }) => {
    const onCancel = vi.fn();
    screen(mount(InboxDraftRow, { ...rowProps, isEditing: true, isBusy, onCancel }))
      .form()
      .onCancel();
    expect(onCancel).toHaveBeenCalledTimes(closed);
  });

  it("a failed load of the drafts offers a retry and never says that nothing is waiting", () => {
    api.queries["entry.drafts"] = { isError: true };
    api.queries["question.list"] = { data: { open: [], closed: [] } };
    const page = screen(mount(InboxView, undefined));
    expect(page.alerts()).toEqual(["Couldn't load your drafts.Try again"]);
    expect(page.text()).not.toContain("Nothing is waiting");
    page.press("Try again");
    expect(api.refetched).toEqual(["entry.drafts"]);
  });

  it("a failed load of the week offers a retry", () => {
    api.queries["entry.list"] = { isError: true };
    const page = open([]);
    expect(page.alerts()).toEqual(["Couldn't load this week's total.Try again"]);
    page.press("Try again");
    expect(api.refetched).toEqual(["entry.list"]);
  });

  it("an approval refreshes the year summary, which now counts the time (issue 1269)", async () => {
    open([draft]).press("Approve Acme / Website 1:30");
    await vi.waitFor(() => expect(api.invalidated).toContain("report.annual"));
    expect(api.invalidated).toContain("entry.list"); // the month card on Time is drawn from it
  });

  describe("the log of what the agents did (issue 877)", () => {
    const LOG_FAILED = "Couldn't load what your agents did.Try again";
    const at = "2026-10-20T10:00:00.000Z";
    const data = { pages: [{ items: [{ kind: "asked", id: "1", at, agent: "Flow", question: "Which?" }] }] };

    it("a failed first load offers a retry, not the empty state", () => {
      api.queries["agentLog.list"] = { isError: true };
      const page = open([]);
      expect(page.alerts()).toEqual([LOG_FAILED]);
      expect(page.text()).not.toContain("Nothing yet.");
      page.press("Try again");
      expect(api.refetched).toEqual(["agentLog.list"]);
    });

    it("Show more asks for the next page; when that fails, the lines stay and the retry asks for it again", () => {
      api.queries["agentLog.list"] = { data, hasNextPage: true };
      open([]).press("Show more");
      expect(api.nextPages).toEqual(["agentLog.list"]);

      api.queries["agentLog.list"] = { data, hasNextPage: true, isError: true, isFetchNextPageError: true };
      const page = open([]);
      expect(page.text()).toContain("Flow asked: Which?");
      expect(page.alerts()).toEqual([LOG_FAILED]);
      page.press("Try again");
      expect(api.nextPages).toEqual(["agentLog.list", "agentLog.list"]);
      expect(api.refetched).toEqual([]);
    });

    it("an approval refreshes the log", async () => {
      open([draft]).press("Approve Acme / Website 1:30");
      await vi.waitFor(() => expect(api.invalidated).toContain("agentLog.list"));
    });

    describe("while the log's reload never finishes (issue 1049)", () => {
      beforeEach(() => {
        api.reloads["agentLog.list"] = new Promise(() => undefined);
      });

      it("an approval is announced and the buttons are on again", async () => {
        const page = open([draft]);
        page.press("Approve Acme / Website 1:30");
        await vi.waitFor(() => expect(page.announced()).toBe("Approved Acme / Website 1:30."));
        expect(api.invalidated).toContain("agentLog.list");
        page.press("Approve Acme / Website 1:30");
      });

      it.each([
        { button: "Website", text: "Answered: Website" },
        { button: "Skip", text: "Question skipped." },
      ])("$button on a question is announced and the buttons are on again", async ({ button, text }) => {
        // Mounted by itself: `screen` mounts nested components anew at each look, so inside InboxView their state is lost.
        const card = screen(mount(InboxQuestions, { questions: [question], page: { current: null } }));
        card.press(button);
        await vi.waitFor(() => expect(card.announced()).toBe(text));
        expect(api.invalidated).toContain("agentLog.list");
        card.press(button);
      });
    });
  });

  it("an approval of a draft whose project is deleted names it as its line does", async () => {
    const page = open([{ ...draft, project: null }]);
    page.press("Approve Deleted project 1:30");
    await vi.waitFor(() => expect(page.announced()).toBe("Approved Deleted project 1:30."));
  });

  it.each([
    { change: "another project", projectId: "p2", listed: clients, text: "Approved Beta / App 0:45." },
    { change: "the same project", projectId: "p1", listed: clients, text: "Approved Acme / Website 0:45." },
    { change: "the same, archived project", projectId: "p1", listed: [], text: "Approved Acme / Website 0:45." },
  ])("Save and approve with $change announces the saved project and time", async ({ projectId, listed, text }) => {
    const page = open([draft], listed);
    page.press("Edit Acme / Website 1:30");
    page.form().onSave({ ...entryFormText(draft), projectId, minutes: 45 });
    await vi.waitFor(() => expect(page.announced()).toBe(text));
  });

  describe("rejecting, and saying why (issue 1097)", () => {
    const REASON = "Reason (optional)";
    const LINE = "Acme / Website 1:30";
    const sameDay = { ...draft, id: "d2", updated_at: "2026-10-20T10:05:00.000Z" };
    const dayBefore = { ...draft, id: "d3", date: "2026-10-19", updated_at: "2026-10-20T10:10:00.000Z" };
    const running = { ...draft, id: "d4", started_at: "2026-10-20T10:00:00.000Z" };
    const shown = (...drafts: InboxDraft[]) => drafts.map((d) => ({ id: d.id, updatedAt: d.updated_at }));
    /** The page with these drafts, what it sends, and a way to reload its list. */
    function openRecorded(...drafts: InboxDraft[]) {
      const sent: unknown[] = [];
      const answers: Record<string, unknown> = {};
      api.answer = async (name, input) => {
        sent.push([name, input]);
        return answers[name] ?? {};
      };
      api.queries["entry.drafts"] = { data: { drafts, recent: [] } };
      api.queries["clients.list"] = { data: clients };
      const view = mount(InboxView, undefined);
      const reload = (...next: InboxDraft[]) => {
        api.queries["entry.drafts"] = { data: { drafts: next, recent: [] } };
        view.rerender(undefined);
      };
      return { page: screen(view), sent, answers, reload };
    }
    const dayButton = (page: ReturnType<typeof screen>, count: number) => {
      const several = page.propsOf(RejectSeveral);
      expect([several.children, several.count]).toEqual(["Reject day", count]);
      return several;
    };

    it("the question keeps the typed reason and hands it over on the confirming press; Cancel hands over nothing", () => {
      const onConfirm = vi.fn();
      const onCancel = vi.fn();
      const ask = { title: "Reject this draft?", confirmLabel: "Reject draft", isBusy: false, onConfirm, onCancel };
      const question = mount(RejectConfirm, ask);
      screen(question).type("not my work", REASON);
      screen(question).press("Cancel");
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onConfirm).not.toHaveBeenCalled();
      screen(question).press("Reject draft");
      expect(onConfirm.mock.calls).toEqual([["not my work"]]);

      question.rerender({ ...ask, isBusy: true });
      screen(question).press("Cancel");
      expect(onCancel).toHaveBeenCalledTimes(1); // the rejection is already sent
    });

    it("the edit form hands over the typed reason, and opening it again starts empty", () => {
      const onSave = vi.fn();
      const row = mount(InboxDraftRow, { ...rowProps, isEditing: true, onSave });
      const typeReason = (text: string) => screen({ value: screen(row).form().notice }).type(text, REASON);
      const values = { ...entryFormText(draft), minutes: 45 };
      typeReason("round to 15 minutes");
      screen(row).form().onSave(values);
      screen(row).form().onCancel();
      screen(row).form().onSave(values);
      expect(onSave.mock.calls).toEqual([
        [values, "round to 15 minutes"],
        [values, ""],
      ]);
    });

    it("Save and approve sends the reason; Approve sends none", async () => {
      const { page, sent } = openRecorded(draft);
      page.press(`Edit ${LINE}`);
      const values = { projectId: "p1", date: draft.date, note: "typed", minutes: 45 };
      page.propsOf(InboxDraftRow).onSave({ ...values, duration: "0:45" }, " round to 15 minutes ");
      await vi.waitFor(() => expect(page.announced()).toBe("Approved Acme / Website 0:45."));
      page.press(`Approve ${LINE}`);
      await vi.waitFor(() => expect(page.announced()).toBe("Approved Acme / Website 1:30."));

      const [version] = shown(draft);
      expect(sent).toEqual([
        ["entry.editAndApprove", { ...version, ...values, reason: "round to 15 minutes" }],
        ["entry.approveDraft", version],
      ]);
    });

    it("Reject on a line asks first, then sends the version from when it was pressed and the reason", async () => {
      const { page, sent, reload } = openRecorded(draft);
      page.press(`Reject ${LINE}`);
      expect(page.text()).toContain("login fix"); // the note stays in view
      page.press("Cancel");
      page.press(`Reject ${LINE}`);
      expect(() => page.press("Approve all")).toThrow("No enabled button");
      reload({ ...draft, minutes: 60, updated_at: "2026-10-20T11:00:00.000Z" });
      expect(sent).toEqual([]);

      page.propsOf(RejectConfirm).onConfirm(" not my work ");

      await vi.waitFor(() => expect(page.announced()).toBe("Rejected Acme / Website 1:00."));
      expect(sent).toEqual([["entry.rejectDraft", { ...shown(draft)[0], reason: "not my work" }]]);
      expect(api.invalidated).toEqual(expect.arrayContaining(["entry.drafts", "agentLog.list"]));
    });

    it("Reject day sends that day's stopped drafts as shown when it was pressed", async () => {
      const { page, sent, answers, reload } = openRecorded(draft, sameDay, running, dayBefore);
      dayButton(page, 2).onOpen();
      expect(() => page.press(`Approve ${LINE}`)).toThrow("No enabled button");
      page.press("Cancel");
      dayButton(page, 2).onOpen();
      reload({ ...draft, updated_at: "2026-10-20T11:00:00.000Z" }, sameDay, dayBefore);
      expect(sent).toEqual([]);

      answers["entry.rejectMany"] = { rejected: 1, running: 0, changed: 1 };
      page.press("Reject 2 drafts");

      const left = "Rejected 1 of 2. The others changed after this page loaded: check them again.";
      await vi.waitFor(() => expect(page.announced()).toBe(left));
      expect(sent).toEqual([["entry.rejectMany", { drafts: shown(draft, sameDay) }]]);
    });

    it("Reject all sends every stopped draft and the reason", async () => {
      const { page, sent, answers } = openRecorded(draft, sameDay, dayBefore, running);
      answers["entry.rejectMany"] = { rejected: 3, running: 0, changed: 0 };
      page.press("Reject all");
      page.press("Cancel");
      page.press("Reject all");
      expect(sent).toEqual([]);

      page.propsOf(RejectConfirm).onConfirm("wrong week");

      await vi.waitFor(() => expect(page.announced()).toBe("Rejected 3 drafts."));
      expect(sent).toEqual([["entry.rejectMany", { drafts: shown(draft, sameDay, dayBefore), reason: "wrong week" }]]);
    });

    it("one draft has no button for several, and drafts of one day have no Reject all", () => {
      expect(openRecorded(draft, running).page.text()).not.toMatch(/Reject (day|all)/);
      const oneDay = openRecorded(draft, sameDay).page.text();
      expect(oneDay).toContain("Reject day");
      expect(oneDay).not.toContain("Reject all");
    });

    it("a question whose drafts are all gone closes, also when a day's drafts moved to another day", () => {
      const { page, reload } = openRecorded(draft, sameDay, dayBefore);
      page.press(`Reject ${LINE}`);
      reload(sameDay, dayBefore);
      page.press("Approve all"); // on again

      const moved = openRecorded(draft, sameDay, dayBefore);
      dayButton(moved.page, 2).onOpen();
      moved.reload(...[draft, sameDay].map((d) => ({ ...d, date: "2026-10-18" })), dayBefore);
      moved.page.press("Approve all");
    });

    it.each([
      { code: "CONFLICT", isOpen: false },
      { code: "BAD_REQUEST", isOpen: false },
      { code: "INTERNAL_SERVER_ERROR", isOpen: true },
    ])("after $code the question is open: $isOpen", async ({ code, isOpen }) => {
      const { page } = openRecorded(draft);
      page.press(`Reject ${LINE}`);
      api.answer = async () => {
        throw refusal(code);
      };
      page.press("Reject draft");
      if (isOpen) {
        await vi.waitFor(() => expect(page.propsOf(RejectConfirm).isBusy).toBe(false));
        page.press("Cancel");
      }
      await vi.waitFor(() => page.press(`Approve ${LINE}`));
      expect(api.invalidated).toContain("entry.drafts");
    });

    it("a rejection that fails with no message of its own says that it could not reject", async () => {
      const { page } = openRecorded(draft);
      page.press(`Reject ${LINE}`);
      api.answer = () => Promise.reject("lost"); // not an Error, so the page's own words are shown
      page.press("Reject draft");
      await vi.waitFor(() => expect(toast.error).toHaveBeenLastCalledWith("Couldn't reject that."));
    });
  });

  describe("Save and approve after the draft changed elsewhere (issue 1022)", () => {
    it("sends the version from when Edit was pressed, also after the list reloaded with a newer one", async () => {
      const sent: unknown[] = [];
      api.answer = async (name, input) => {
        sent.push([name, input]);
        return {};
      };
      api.queries["entry.drafts"] = { data: { drafts: [draft], recent: [] } };
      const view = mount(InboxView, undefined);
      const page = screen(view);
      page.press("Edit Acme / Website 1:30");
      const newer = { ...draft, minutes: 480, updated_at: "2026-10-20T11:00:00.000Z" };
      api.queries["entry.drafts"] = { data: { drafts: [newer], recent: [] } };
      view.rerender(undefined);

      const typed = { projectId: "p1", date: "2026-10-20", minutes: 45, note: "typed" };
      page.form().onSave({ ...typed, duration: "0:45" });

      await vi.waitFor(() => expect(page.announced()).toBe("Approved Acme / Website 0:45."));
      expect(sent).toEqual([["entry.editAndApprove", { id: "d1", updatedAt: draft.updated_at, ...typed }]]);
    });

    it.each([
      { code: "CONFLICT", isOpen: false },
      { code: "INTERNAL_SERVER_ERROR", isOpen: true },
    ])("after $code the form is open: $isOpen", async ({ code, isOpen }) => {
      const page = open([draft]);
      page.press("Edit Acme / Website 1:30");
      api.answer = async () => {
        // The reload that follows the refusal brings the new values.
        api.queries["entry.drafts"] = { data: { drafts: [{ ...draft, minutes: 480 }], recent: [] } };
        throw refusal(code);
      };
      page.form().onSave({ ...entryFormText(draft), minutes: 45 });

      expect(page.form().busy).toBe(true);
      if (isOpen) {
        await vi.waitFor(() => expect(page.form().busy).toBe(false));
      } else {
        await vi.waitFor(() => expect(() => page.form()).toThrow("No edit form is open"));
        page.press("Approve Acme / Website 8:00"); // the line shows the new time, with its buttons on
      }
      expect(api.invalidated).toContain("entry.drafts");
    });
  });
});

describe("open questions in the count, while loading and in the empty state (issue 1046)", () => {
  const draftsList = (...drafts: InboxDraft[]) => ({ data: { drafts, recent: [] } });
  const questionList = (...open: InboxQuestion[]) => ({ data: { open, closed: [{ ...question, id: "closed" }] } });
  const secondDraft = { ...draft, id: "d2" };
  /** The pill's number, then what a screen reader hears; empty when nothing is shown. */
  const menuCount = () => screen(mount(InboxCount, undefined)).text();
  function openPage() {
    // Loaded, so This week and the log draw no skeleton of their own.
    api.queries["entry.list"] = { data: [] };
    api.queries["agentLog.list"] = { data: { pages: [{ items: [] }] } };
    return screen(mount(InboxView, undefined));
  }

  it.each([
    { what: "2 drafts and 1 question", drafts: [draft, secondDraft], open: [question], shown: "33 waiting" },
    { what: "1 question alone", drafts: [], open: [question], shown: "11 waiting" },
    { what: "nothing, with a closed question", drafts: [], open: [], shown: "" },
  ])("the menu counts $what", ({ drafts, open, shown }) => {
    api.queries["entry.drafts"] = draftsList(...drafts);
    api.queries["question.list"] = questionList(...open);
    expect(menuCount()).toBe(shown);
  });

  it.each([
    { missing: "questions", loaded: "entry.drafts", list: draftsList(draft) },
    { missing: "drafts", loaded: "question.list", list: questionList(question) },
  ])("the menu shows no partial count while the $missing are not loaded", ({ loaded, list }) => {
    api.queries[loaded] = list;
    expect(menuCount()).toBe("");
  });

  it.each([
    { button: "Website", procedure: "question.answer" },
    { button: "Skip", procedure: "question.skip" },
  ])("$button closes the question and the menu counts one less", async ({ button, procedure }) => {
    api.queries["entry.drafts"] = draftsList(draft, secondDraft);
    api.queries["question.list"] = questionList(question);
    const sent: string[] = [];
    api.answer = async (name) => {
      sent.push(name);
      api.queries["question.list"] = questionList();
      return {};
    };
    const page = openPage();
    expect(menuCount()).toBe("33 waiting");
    page.press(button);
    await vi.waitFor(() => expect(api.invalidated).toContain("question.list"));
    expect(sent).toEqual([procedure]);
    expect(menuCount()).toBe("22 waiting");
  });

  it.each([
    { pending: "questions", loaded: "entry.drafts", empty: draftsList(), drawn: draftsList(draft) },
    { pending: "drafts", loaded: "question.list", empty: questionList(), drawn: questionList(question) },
  ])("while the $pending load, a skeleton stands until something is drawn", ({ loaded, empty, drawn }) => {
    api.queries[loaded] = empty;
    const page = openPage();
    expect(page.skeletons()).toBe(1);
    expect(page.text()).not.toContain("Nothing is waiting");

    api.queries[loaded] = drawn;
    expect(openPage().skeletons()).toBe(0);
  });

  it.each([
    { failed: "entry.drafts", notice: "Couldn't load your drafts.Try again" },
    { failed: "question.list", notice: "Couldn't load your questions.Try again" },
  ])("a failed $failed keeps the skeleton while the other list loads", ({ failed, notice }) => {
    api.queries[failed] = { isError: true };
    const page = openPage();
    expect(page.alerts()).toEqual([notice]);
    expect(page.skeletons()).toBe(1);
  });

  it("with both lists empty, the page says that questions show here too", () => {
    api.queries["entry.drafts"] = draftsList();
    api.queries["question.list"] = questionList();
    const page = openPage();
    expect(page.skeletons()).toBe(0);
    expect(page.text()).toContain("Nothing is waiting");
    expect(page.text()).toContain("Questions it asks you show here too.");
    // Issue 1332: a person without an agent learns that the page can be left alone.
    expect(page.text()).toContain("Without an agent, there is nothing to do here.");
    expect(page.link("Agents")).toBe("/dashboard/agents");
    expect(page.text()).not.toMatch(/assistant/i);
  });
});
