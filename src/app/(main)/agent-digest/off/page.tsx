import type { Metadata } from "next";

import { singleParam } from "@/lib/one-click-off";
import { verifyAgentDigestOffToken } from "@/lib/reminder-token";

export const metadata: Metadata = { title: "Evening email · UseHourly", robots: { index: false } };

type Props = { searchParams: Promise<{ u?: string | string[]; t?: string | string[]; done?: string | string[] }> };

/** The page behind the "turn it off" link in the evening email. Nothing changes until the button is pressed. */
export default async function AgentDigestOffPage({ searchParams }: Props) {
  const query = await searchParams;
  const u = singleParam(query.u);
  const t = singleParam(query.t);
  const done = singleParam(query.done);
  const valid = await verifyAgentDigestOffToken(process.env.AUTH_SECRET ?? "", u, t);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-6 text-center">
      <h1 className="font-semibold text-2xl">Evening email</h1>
      {done ? (
        <p>Done. You won&rsquo;t get the evening email any more. You can turn it back on any time under Account.</p>
      ) : valid ? (
        <>
          <p>Stop the evening email of time your AI logged?</p>
          <form method="post" action={`/api/agent-digest/off?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`}>
            <input type="hidden" name="page" value="1" />
            <button
              type="submit"
              className="h-11 rounded-lg border border-tint-edge bg-tint px-6 font-medium text-foreground hover:bg-tint-hover"
            >
              Yes, turn it off
            </button>
          </form>
        </>
      ) : (
        <p>This link isn&rsquo;t valid. You can turn the evening email off under Account in UseHourly.</p>
      )}
    </main>
  );
}
