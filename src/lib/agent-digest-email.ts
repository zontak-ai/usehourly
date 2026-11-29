import { renderEmail } from "./email-template";
import type { MailMessage } from "./mailer";

/** Most entries listed in one evening email; the rest are a count line. */
export const AGENT_DIGEST_MAX_ROWS = 50;

export type AgentDigestEntry = {
  date: string;
  minutes: number;
  note: string;
  logged_by: string;
  project: { name: string; client: { name: string } };
};

const shortDate = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** The evening email listing what the person's AI assistant logged. Pure: returns the message, sends nothing. */
export function buildAgentDigest(input: {
  name: string | null;
  email: string;
  entries: AgentDigestEntry[];
  appUrl: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
}): MailMessage {
  const { entries, appUrl } = input;
  const shown = entries.slice(0, AGENT_DIGEST_MAX_ROWS);
  const hidden = entries.length - shown.length;
  const days = new Set(entries.map((e) => e.date));
  const todayUrl = `${appUrl}/dashboard/today${days.size === 1 ? `?date=${[...days][0]}` : ""}`;
  const first = (input.name ?? "").trim().split(/\s+/)[0];
  const blocks: Parameters<typeof renderEmail>[0]["blocks"] = [
    "Your AI assistant logged this time today. It is already saved.",
    {
      rows: shown.map((e): [string, string] => [
        `${shortDate(e.date)} · ${e.project.client.name} · ${e.project.name}`,
        `${clock(e.minutes)} · ${e.note.trim() || "No note"} · Logged by ${e.logged_by}`,
      ]),
    },
    ...(hidden > 0 ? [`and ${hidden} more on Today`] : []),
    { button: { label: "Check or fix on Today", url: todayUrl } },
  ];
  const mail = renderEmail({
    title: "Time your AI logged today",
    greeting: `Hi${first ? ` ${first}` : ""},`,
    blocks,
    footnote: {
      text: "Don't want this email?",
      link: { label: "Turn it off with one click", url: input.unsubscribeUrl },
    },
  });
  return {
    to: input.email,
    subject: `Your AI logged ${entries.length} ${entries.length === 1 ? "entry" : "entries"} today`,
    text: mail.text,
    html: mail.html,
    headers: {
      "List-Unsubscribe": `<${input.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
