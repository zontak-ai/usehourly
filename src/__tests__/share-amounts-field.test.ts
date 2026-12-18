import { createElement, isValidElement, type ReactNode } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ShareAmountsField } from "@/components/share-amounts-field";

const HINT = "Choose one client to show amounts";
const WARNING = "Your client will see your rates and the total.";

type Props = Parameters<typeof ShareAmountsField>[0];
type InputProps = { type?: string; onChange: (event: { target: { checked: boolean } }) => void };

const html = (props: Omit<Props, "onCheckedChange">) =>
  renderToStaticMarkup(createElement(ShareAmountsField, { ...props, onCheckedChange: vi.fn() }));

const box = (markup: string) => markup.match(/<input[^>]*>/)?.[0] ?? "";

/** The checkbox element inside what the component draws, so a test can tick it without a browser. */
function findCheckbox(node: ReactNode): InputProps | undefined {
  if (Array.isArray(node)) return node.map(findCheckbox).find(Boolean);
  if (!isValidElement<InputProps & { children?: ReactNode }>(node)) return undefined;
  if (node.type === "input") return node.props;
  return findCheckbox(node.props.children);
}

describe("ShareAmountsField: the 'Show amounts' box of the share form", () => {
  it("is disabled with the hint when the link is not for one client", () => {
    const out = html({ canShow: false, checked: false });
    expect(out).toContain("Show amounts</label>");
    expect(box(out)).toContain('type="checkbox"');
    expect(box(out)).toContain("disabled");
    expect(box(out)).not.toContain("checked");
    expect(out).toContain(`<p class="text-muted-foreground text-sm">${HINT}</p>`);
    expect(out).not.toContain(WARNING);
  });

  it("is enabled and unticked for one client, with neither the hint nor the warning", () => {
    const out = html({ canShow: true, checked: false });
    expect(out).toContain("Show amounts</label>");
    expect(box(out)).not.toContain("disabled");
    expect(box(out)).not.toContain("checked");
    expect(out).not.toContain(HINT);
    expect(out).not.toContain(WARNING);
  });

  it("shows the warning, once, as soon as the box is ticked", () => {
    const out = html({ canShow: true, checked: true });
    expect(box(out)).toContain("checked");
    expect(box(out)).not.toContain("disabled");
    expect(out.match(/<p[^>]*>([^<]*)<\/p>/g)).toEqual([`<p class="text-sm">${WARNING}</p>`]);
    expect(out).not.toContain(HINT);
  });

  it("reports a tick and an untick to the form", () => {
    const onCheckedChange = vi.fn();
    const checkbox = findCheckbox(ShareAmountsField({ canShow: true, checked: false, onCheckedChange }));
    expect(checkbox?.type).toBe("checkbox");
    checkbox?.onChange({ target: { checked: true } });
    checkbox?.onChange({ target: { checked: false } });
    expect(onCheckedChange.mock.calls).toEqual([[true], [false]]);
  });
});
