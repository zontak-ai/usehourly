import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxCount } from "@/app/(main)/dashboard/_components/header/inbox-count";
import { useProjectEditing } from "@/app/(main)/dashboard/clients/_components/use-project-editing";
import { InboxDraftRow } from "@/app/(main)/dashboard/inbox/_components/inbox-draft-row";
import { InboxQuestions } from "@/app/(main)/dashboard/inbox/_components/inbox-questions";
import { InboxView } from "@/app/(main)/dashboard/inbox/_components/inbox-view";
import { entryFormText } from "@/components/day/entry-edit-form";
import { MergeDaysPanel } from "@/components/merge-days-panel";
import { MergeEntriesBar } from "@/components/merge-entries-bar";
import { STOPPED_EVENT, type Stopped, TIMER_LOCK_MS, TimerPanel } from "@/components/timer-panel";
import { useUndoEntry } from "@/components/use-undo-entry";
import type { InboxDraft, InboxQuestion } from "@/lib/inbox";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * The Inbox page and the actions elsewhere that change its drafts, with agentInbox on. The components run on the small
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
vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox"]),
);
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
  const routers = new Proxy({}, { get: (_, key) => router(String(key)) });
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
    const Real = FormData;
    // A form's fields, given as pairs: node's own FormData reads no form.
    vi.stubGlobal(
      "FormData",
      class extends Real {
        constructor(fields: [string, string][]) {
          super();
          for (const [name, value] of fields) this.set(name, value);
        }
      },
    );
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

  it.each([
    { isBusy: true, closed: 0 },
    { isBusy: false, closed: 1 },
  ])("cancel closes the edit form only while nothing is being sent (busy: $isBusy)", ({ isBusy, closed }) => {
    const onCancelEdit = vi.fn();
    const row = mount(InboxDraftRow, {
      draft,
      project: null,
      isEditing: true,
      isOtherEditing: false,
      isBusy,
      onEdit: vi.fn(),
      onCancelEdit,
      onApprove: vi.fn(),
      onSave: vi.fn(),
    });
    screen(row).form().onCancel();
    expect(onCancelEdit).toHaveBeenCalledTimes(closed);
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

  describe("Save and approve after the draft changed elsewhere (issue 1022)", () => {
    const refusal = (code: string) =>
      TRPCClientError.from({ error: { message: "No.", code: -32000, data: { code, httpStatus: 400 } } });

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
  });
});
