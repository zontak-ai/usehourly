import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectAssistant } from "@/app/(main)/dashboard/account/_components/connect-assistant";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/** Account > Connect your assistant: from the Claude steps to the two commands for Claude Code (issue 1077). */

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
  useContext: () => false, // SectionCard reads one context, whose default is false
}));

beforeEach(() => {
  vi.stubGlobal("window", { location: { origin: "https://usehourly.app" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const LINE = "Do you use Claude Code? Connect with two commands. This connects Claude Code only, not the Claude app.";
// Each command is directly followed by the Copy button of its own box.
const COMMANDS =
  /Run this in your terminal:claude mcp add --transport http usehourly https:\/\/usehourly\.app\/api\/mcpCopy.*and approve\.claude mcp login usehourlyCopy/;

describe("connecting Claude Code from the account page", () => {
  it("the Claude choice offers the two commands and says what they connect", () => {
    const card = screen(mount(ConnectAssistant, undefined));
    expect(card.text()).toContain(LINE);
    expect(card.text()).not.toContain("claude mcp");
  });

  it.each(["Connect with two commands", "Claude Code"])("%s shows each command in its own box", (button) => {
    const card = screen(mount(ConnectAssistant, undefined));
    card.press(button);
    expect(card.text()).toMatch(COMMANDS);
    expect(card.text().match(/Copy/g)).toHaveLength(2);
    expect(card.text()).not.toContain("Do you use Claude Code?");
    expect(card.text()).not.toContain("type /mcp");
  });
});
