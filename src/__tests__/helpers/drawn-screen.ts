import { type ComponentProps, isValidElement, type ReactNode } from "react";

import { EntryEditForm } from "@/components/day/entry-edit-form";
import { Skeleton } from "@/components/ui/skeleton";

import { mount } from "./hook-runtime";

/** Reads a component mounted with `mount` (hook-runtime.ts) the way a person does; the test mocks "react" as told there. */
type Drawn = { type: unknown; props: Record<string, unknown>; children: (Drawn | string)[] };

/** What a component returned, with the components in it drawn as well; the edit form stays closed (it needs a browser). */
function draw(node: ReactNode): (Drawn | string)[] {
  if (Array.isArray(node)) return node.flatMap(draw);
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { type, props } = node;
  if (type === EntryEditForm) return [{ type, props, children: [] }];
  if (typeof type !== "function") return [{ type, props, children: draw(props.children as ReactNode) }];
  const view = mount(type as (props: unknown) => ReactNode, props);
  const children = draw(view.value);
  view.unmount();
  return [{ type, props, children }];
}

const all = (nodes: (Drawn | string)[]): Drawn[] =>
  nodes.flatMap((n) => (typeof n === "string" ? [] : [n, ...all(n.children)]));
const words = (nodes: (Drawn | string)[]): string =>
  nodes
    .map((n) => (typeof n === "string" ? n : words(n.children)))
    .join("")
    .trim();

/** A drawn component as the person meets it: its text, its notices, its buttons by name and its open edit form. */
export function screen(view: { readonly value: ReactNode }) {
  const nodes = () => all(draw(view.value));
  const byRole = (role: string) =>
    nodes()
      .filter((n) => typeof n.type === "string" && n.props.role === role)
      .map((n) => words(n.children));
  return {
    text: () => words(draw(view.value)),
    /** The text of each element with this role, in page order. */
    byRole,
    alerts: () => byRole("alert"),
    announced: () => byRole("status").join(""),
    skeletons: () => nodes().filter((n) => n.type === Skeleton).length,
    press(name: string) {
      const button = nodes().find(
        (n) => n.type === "button" && (n.props["aria-label"] ?? words(n.children)) === name && !n.props.disabled,
      );
      if (!button) throw new Error(`No enabled button "${name}"`);
      (button.props.onClick as () => void)();
    },
    /** Ticks or unticks the checkbox with this name. */
    toggle(name: string) {
      const box = nodes().find(
        (n) => n.type === "input" && n.props.type === "checkbox" && n.props["aria-label"] === name && !n.props.disabled,
      );
      if (!box) throw new Error(`No enabled checkbox "${name}"`);
      (box.props.onChange as (e: { target: { checked: boolean } }) => void)({
        target: { checked: !box.props.checked },
      });
    },
    /** Presses the link with this text without leaving the page: only what the link itself does here happens. */
    follow(name: string) {
      const link = nodes().find((n) => n.type === "a" && words(n.children) === name && n.props.onClick);
      if (!link) throw new Error(`No link "${name}" that does anything here`);
      (link.props.onClick as () => void)();
    },
    /** Where the link with this text leads, or undefined when there is none. A test draws next/link as a plain "a". */
    link: (name: string) => nodes().find((n) => n.type === "a" && words(n.children) === name)?.props.href,
    /** Replaces the text of the combobox, or with `field` of the text box or drop-down with this label. */
    type(value: string, field?: string) {
      const drawn = nodes();
      const label = drawn.find((n) => n.type === "label" && words(n.children) === field);
      const isWanted = (box: Drawn) =>
        field === undefined
          ? box.props.role === "combobox"
          : label !== undefined && box.props.id === label.props.htmlFor;
      const box = drawn.find((n) => (n.type === "input" || n.type === "select") && isWanted(n));
      if (!box) throw new Error(field === undefined ? "No combobox is shown" : `No text box "${field}"`);
      (box.props.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
    },
    form() {
      const form = nodes().find((n) => n.type === EntryEditForm);
      if (!form) throw new Error("No edit form is open");
      return form.props as ComponentProps<typeof EntryEditForm>;
    },
    /** What the page hands to a component drawn in it: a nested component keeps no state here, so a test acts through this. */
    propsOf<P>(component: (props: P) => ReactNode): P {
      const found = nodes().find((n) => n.type === component);
      if (!found) throw new Error(`No ${component.name} is shown`);
      return found.props as P;
    },
  };
}
