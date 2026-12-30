import { createElement, type ReactElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ListRateField } from "@/app/(main)/dashboard/clients/_components/list-rate-field";
import { NewClientCard } from "@/app/(main)/dashboard/clients/_components/new-client-card";
import { ProjectEditCard } from "@/app/(main)/dashboard/clients/_components/project-row";
import { CharactersLeft } from "@/components/characters-left";
import { SetupForm } from "@/components/setup-form";

vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) };
  return {
    trpc: {
      useUtils: () => ({}),
      clients: { create: mutation, list: { useQuery: () => ({ data: [] }) } },
      project: { create: mutation },
    },
  };
});

// Issue 1328: a freelancer with no clients sees a button to add the first one, and the forms say what happens.
const render = (element: ReactElement) => renderToStaticMarkup(element);
const longName = "a".repeat(75);

/** The first tag holding this attribute, so a test reads the attributes of one box. */
const tagWith = (html: string, attribute: string) => html.match(new RegExp(`<[^>]*${attribute}[^>]*>`))?.[0] ?? "";

describe("the empty Clients page", () => {
  it("#1328: holds one solid New client button with a plus, and no dashed card", () => {
    const html = render(createElement(NewClientCard, { clientCount: 0, open: false, onOpenChange: vi.fn() }));
    expect(html).toContain("No clients yet");
    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain('data-variant="primary"');
    expect(buttons[0]).toContain("lucide-plus");
    expect(buttons[0]).toContain("New client</button>");
    expect(html).not.toContain("border-dashed");
  });
});

describe("the usual rate hint", () => {
  it("#1328: says the rate is struck through on invoices and the billing rate is set on each project", () => {
    const html = render(createElement(ListRateField, { value: 6000, currency: "USD" }));
    expect(html).toContain("Shown struck through on invoices when it is higher than the project");
    expect(html).toContain("The rate you bill is set on each project.");
    expect(html).not.toContain("What you normally charge");
  });
});

describe("characters left near a limit", () => {
  const shown = (length: number) => render(createElement(CharactersLeft, { length, max: 80 }));

  it("#1328: says nothing until 80% of the limit, then how many are left, never below zero", () => {
    expect(shown(63)).toBe("");
    expect(shown(64)).toContain(">16 characters left<");
    expect(shown(79)).toContain(">1 character left<");
    expect(shown(80)).toContain(">0 characters left<");
    expect(shown(95)).toContain(">0 characters left<");
  });
});

describe("name boxes in the client and project forms", () => {
  it("#1328: a project being edited says what is left of its name, and the website example is example.com", () => {
    const project = {
      id: "p1",
      client_id: "c1",
      name: longName,
      hourly_rate: 0,
      billable: true,
      budget_amount: null,
      budget_unit: null,
      budget_period: "month",
      website: null,
    };
    const editing = { logoDraft: undefined, isSaving: false };
    const html = render(
      createElement(ProjectEditCard, {
        project: project as never,
        clients: [],
        logos: {},
        editing: editing as never,
        onArchive: vi.fn(),
      }),
    );
    expect(html).toContain("5 characters left");
    expect(tagWith(html, 'name="name"')).toContain('maxLength="80"');
    expect(tagWith(html, 'name="website"')).toContain('placeholder="example.com"');
  });

  it("#1328: a client name filled in for the person shows what is left of it", () => {
    const html = render(createElement(SetupForm, { clientName: longName }));
    expect(html).toContain("5 characters left");
    expect(tagWith(html, 'name="client"')).toContain('maxLength="80"');
    expect(tagWith(html, 'name="project"')).toContain('maxLength="80"');
  });

  it("#1328: a said name longer than the limit is cut to it", () => {
    const html = render(createElement(SetupForm, { clientName: "b".repeat(90) }));
    expect(tagWith(html, 'name="client"')).toContain(`value="${"b".repeat(80)}"`);
    expect(html).toContain("0 characters left");
  });

  it("#1328: the Clients bar gives example.com as the website example", () => {
    const html = render(createElement(SetupForm, { clientId: "c1", bar: true }));
    expect(tagWith(html, 'name="website"')).toContain('placeholder="example.com"');
  });
});
