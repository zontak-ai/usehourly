const MINUTES_PER_HOUR = 60;
const STEP = 5;

/** What `?separator=` may name. Spreadsheets in some regions expect a semicolon rather than a comma. */
const SEPARATORS: Record<string, { mark: string }> = {
  comma: { mark: "," },
  semicolon: { mark: ";" },
  tab: { mark: "\t" },
};

/**
 * The minutes to decimal hours table in steps of 5, as a CSV download. Without `?separator=` it uses commas;
 * an unknown separator answers 400 with the allowed names.
 */
export function GET(request: Request) {
  const chosen = new URL(request.url).searchParams.get("separator") || "comma";
  if (!Object.hasOwn(SEPARATORS, chosen)) {
    const allowed = Object.keys(SEPARATORS).join(", ");
    return new Response(`The separator in the address must be one of: ${allowed}.`, {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const mark = SEPARATORS[chosen].mark;
  const rows = Array.from(new Array(MINUTES_PER_HOUR / STEP), (_, row) => {
    const minutes = (row + 1) * STEP;
    return [minutes, (minutes / MINUTES_PER_HOUR).toFixed(2)];
  });
  const body = [["minutes", "decimal hours"], ...rows].map((cells) => `${cells.join(mark)}\r\n`).join("");
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="usehourly-minutes-to-decimal.csv"',
    },
  });
}
