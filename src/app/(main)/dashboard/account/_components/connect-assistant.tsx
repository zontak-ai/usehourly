"use client";

import { type ReactNode, useEffect, useState } from "react";

import { Blocks, ExternalLink, Sparkle, SquareCode } from "lucide-react";

import { ClaudeMark, CursorMark, OpenAIMark } from "@/components/assistant-logos";
import { CopyBox } from "@/components/copy-box";
import { SectionCard } from "@/components/section-card";
import { claudeCodeCommands } from "@/lib/claude-code";

type Choice = "claude" | "chatgpt" | "cursor" | "code" | "vscode" | "devin" | "other";

type Logo = (props: { "aria-hidden"?: boolean; className?: string }) => ReactNode;

// VS Code and Devin have no freely usable mark, so they get plain icons (the button's text names them).
const CHOICES: { id: Choice; label: string; Logo: Logo }[] = [
  { id: "claude", label: "Claude", Logo: ClaudeMark },
  { id: "chatgpt", label: "ChatGPT", Logo: OpenAIMark },
  { id: "cursor", label: "Cursor", Logo: CursorMark },
  { id: "code", label: "Claude Code", Logo: ClaudeMark },
  { id: "vscode", label: "VS Code", Logo: SquareCode },
  { id: "devin", label: "Devin Desktop (Windsurf)", Logo: Sparkle },
  { id: "other", label: "Another app", Logo: Blocks },
];

/** A link that takes you straight to the place in the assistant where the next step happens. */
function Go({ href, children }: { href: string; children: ReactNode }) {
  const outside = href.startsWith("http");
  return (
    <a
      href={href}
      {...(outside ? { target: "_blank", rel: "noreferrer" } : {})}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-foreground px-4 font-semibold text-background text-sm transition-opacity hover:opacity-90"
    >
      {children}
      {outside && <ExternalLink className="size-3.5" aria-hidden />}
    </a>
  );
}

/** Cursor installs an MCP server from a link: the name and the config, the config as base64 JSON. */
function cursorInstallLink(endpoint: string): string {
  const config = btoa(JSON.stringify({ url: endpoint }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=usehourly&config=${encodeURIComponent(config)}`;
}

/** VS Code installs an MCP server from a link: the server's settings as URL-encoded JSON (it then asks to install). */
function vscodeInstallLink(endpoint: string): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "usehourly", type: "http", url: endpoint }))}`;
}

/**
 * Two or three short steps for one assistant, each with the link, button or text it needs right there (2026-10-23:
 * the steps used to describe menus in words). `endpoint` is this site's MCP address.
 */
function steps(choice: Choice, endpoint: string): { text: ReactNode; extra?: ReactNode }[] {
  const address = <CopyBox text={endpoint} />;
  switch (choice) {
    case "claude":
      return [
        {
          text: "Open Claude's connectors page. (On a Team or Enterprise plan, an owner adds the connector first.)",
          extra: <Go href="https://claude.ai/customize/connectors">Open Claude connectors</Go>,
        },
        { text: "Choose Add, then Add custom connector, and enter this address:", extra: address },
        { text: "Choose Continue, then Add, then Connect. Log in to UseHourly and approve." },
      ];
    case "chatgpt":
      return [
        {
          text: "Open ChatGPT's connectors and turn on Developer mode (under Advanced).",
          extra: <Go href="https://chatgpt.com/#settings/Connectors">Open ChatGPT connectors</Go>,
        },
        { text: "Choose Create, name it UseHourly, paste this address and pick OAuth:", extra: address },
        { text: "Create it, then log in to UseHourly and approve. (Your ChatGPT plan must allow custom connectors.)" },
      ];
    case "cursor":
      return [
        {
          text: "Add UseHourly to Cursor in one click.",
          extra: <Go href={cursorInstallLink(endpoint)}>Add to Cursor</Go>,
        },
        { text: "In Cursor, choose Install, then log in to UseHourly and approve." },
      ];
    case "code": {
      const { add, login } = claudeCodeCommands(endpoint);
      return [
        { text: "Run this in your terminal:", extra: <CopyBox text={add} /> },
        {
          text: "Then run this. Your browser opens: log in to UseHourly, choose Read only or Read and change, and approve.",
          extra: <CopyBox text={login} />,
        },
      ];
    }
    case "vscode":
      return [
        {
          text: "Add UseHourly to VS Code in one click.",
          extra: <Go href={vscodeInstallLink(endpoint)}>Add to VS Code</Go>,
        },
        { text: "In VS Code, choose Install, then log in to UseHourly in the browser window and approve." },
        {
          text: "No button? Run MCP: Add Server from the Command Palette, choose HTTP, paste this address and name it usehourly:",
          extra: address,
        },
      ];
    case "devin":
      return [
        { text: "In Devin Desktop (formerly Windsurf), open the MCP config file from the agent panel's ··· menu." },
        {
          text: "Add this inside mcpServers and save:",
          extra: <CopyBox text={`"usehourly": { "url": "${endpoint}" }`} />,
        },
        { text: "Turn the usehourly server on, then log in to UseHourly in the browser window and approve." },
      ];
    case "other":
      return [
        {
          text: "Any app that supports MCP works. In its MCP settings, add a remote (HTTP) server with this address:",
          extra: address,
        },
        {
          text: "When it asks, log in to UseHourly and approve. If the app wants a token instead, make one under API tokens below.",
        },
      ];
  }
}

/**
 * The whole job of this card: get an assistant such as Claude or ChatGPT talking to UseHourly. Pick the assistant, then
 * two or three short steps with the link or the text to copy right where it is needed, and what to say first.
 */
export function ConnectAssistant() {
  const [choice, setChoice] = useState<Choice>("claude");
  // The address of this site, known only in the browser (the server renders a neutral path first).
  const [endpoint, setEndpoint] = useState("/api/mcp");
  useEffect(() => setEndpoint(`${window.location.origin}/api/mcp`), []);
  const list = steps(choice, endpoint);

  return (
    <SectionCard
      title="Connect your assistant"
      description="Let Claude, ChatGPT, Cursor, VS Code or any MCP app log time, make timesheets and prepare invoices for you."
    >
      <div className="grid gap-5">
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
          <legend className="mb-2 font-medium text-sm">Which assistant do you use?</legend>
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={choice === c.id}
              onClick={() => setChoice(c.id)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 font-semibold text-sm ring-1 ring-foreground/15 transition-colors ${
                choice === c.id ? "bg-foreground text-background ring-transparent" : "hover:bg-muted"
              }`}
            >
              <c.Logo aria-hidden className="size-4 shrink-0" />
              {c.label}
            </button>
          ))}
        </fieldset>
        <ol className="grid gap-4">
          {list.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a short fixed list of steps
            <li key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3">
              <span
                aria-hidden
                className="grid size-7 place-items-center rounded-full bg-muted font-bold font-mono text-xs"
              >
                {i + 1}
              </span>
              <div className="grid min-w-0 gap-2 pt-0.5">
                <p>{s.text}</p>
                {s.extra && <div className="max-w-xl">{s.extra}</div>}
              </div>
            </li>
          ))}
        </ol>
        {choice === "claude" && (
          <p className="text-sm">
            Do you use Claude Code?{" "}
            <button type="button" onClick={() => setChoice("code")} className="underline underline-offset-4">
              Connect with two commands
            </button>
            . This connects Claude Code only, not the Claude app.
          </p>
        )}
        <p className="text-muted-foreground text-sm">
          Then try: <strong className="text-foreground">&ldquo;Log 2 hours on Acme today.&rdquo;</strong> When you
          approve, Read only lets it look; Read and change also lets it log time and make invoices.
        </p>
      </div>
    </SectionCard>
  );
}
