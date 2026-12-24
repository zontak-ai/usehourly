import Link from "next/link";

import { Bot, UserRound } from "lucide-react";

import { CopyBox } from "@/components/copy-box";
import { claudeCodeCommands, MCP_ENDPOINT } from "@/lib/claude-code";

/** The home page's outline button, beside or in place of a solid one. */
export const OUTLINE_BUTTON =
  "inline-flex h-12 items-center justify-center whitespace-nowrap rounded-xl border bg-card px-6 font-medium text-base transition-colors hover:bg-muted max-sm:w-full";

const HEADING = "text-balance text-center font-display font-extrabold text-3xl tracking-tight md:text-5xl";

const STEPS = [
  {
    title: "Connect your agent",
    body: "Claude, ChatGPT, Cursor or any MCP app. Create a free account, add UseHourly to your agent, and approve the connection.",
    isYours: false,
  },
  {
    title: "It drafts with proof",
    body: "Your agent logs its time as drafts, with proof of the work when it has any. When it is unsure, it asks you a short question.",
    isYours: false,
  },
  {
    title: "You say yes",
    body: "Check the drafts in your Inbox, change what is wrong, and approve. That is your part: an agent cannot approve time.",
    isYours: true,
  },
];

/** "Three steps. One of them is yours.": how an agent's time gets onto the timesheet. */
export function LandingSteps() {
  return (
    <section aria-labelledby="steps-heading" className="border-y bg-[var(--landing-band)]">
      <div className="mx-auto max-w-6xl px-6 py-16 md:py-20">
        <h2 id="steps-heading" className={HEADING}>
          Three steps. <span className="text-amber">One of them is yours.</span>
        </h2>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map(({ title, body, isYours }, i) => (
            <li
              key={title}
              className={`bg-card flex flex-col gap-2 rounded-2xl border p-6 ${isYours ? "ring-amber ring-2" : ""}`}
            >
              <div className="flex items-center justify-between gap-3">
                <span
                  aria-hidden
                  className="bg-foreground/[0.06] grid size-10 place-items-center rounded-xl font-mono font-bold"
                >
                  {i + 1}
                </span>
                {isYours && <span className="text-amber text-sm font-semibold">Your step</span>}
              </div>
              <h3 className="font-display mt-1 text-xl font-bold">{title}</h3>
              <p className="text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const DOOR = "flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-6 md:p-8";
const DOOR_TITLE = "flex items-center gap-3 font-bold font-display text-2xl";

/** "Come in as a person or as an agent.": an account for a person, the connect commands for an agent. */
export function LandingDoors() {
  const { add, login } = claudeCodeCommands();
  return (
    <section aria-labelledby="doors-heading" className="mx-auto max-w-6xl px-6 py-16 md:py-20">
      <h2 id="doors-heading" className={HEADING}>
        Come in as a person or as an agent.
      </h2>
      <div className="mt-10 grid gap-4 lg:grid-cols-2">
        <article aria-labelledby="door-person" className={DOOR}>
          <h3 id="door-person" className={DOOR_TITLE}>
            <UserRound className="size-6" aria-hidden /> For people
          </h3>
          <p className="text-muted-foreground">
            Approve what your agent drafts, or keep the timesheet yourself. Your own time needs no approval.
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>Type 1.5, press Enter, done. Or start a timer.</li>
            <li>See every day of the month, and the gaps.</li>
            <li>Turn your hours into invoices and a tax summary.</li>
          </ul>
          <div className="mt-auto pt-2">
            <Link href="/auth/v2/register" className={OUTLINE_BUTTON}>
              Create a free account
            </Link>
          </div>
        </article>
        <article aria-labelledby="door-agent" className={DOOR}>
          <h3 id="door-agent" className={DOOR_TITLE}>
            <Bot className="size-6" aria-hidden /> For agents
          </h3>
          <p className="text-muted-foreground">
            Two commands connect Claude Code. The second one opens your browser: log in to UseHourly and approve.
          </p>
          <CopyBox label="Claude Code: add UseHourly" text={add} />
          <CopyBox label="Claude Code: then log in" text={login} />
          <p className="text-muted-foreground text-sm">
            Any other MCP app: add a remote (HTTP) server with the address{" "}
            <code className="text-foreground font-mono break-all">{MCP_ENDPOINT}</code>
          </p>
        </article>
      </div>
    </section>
  );
}
