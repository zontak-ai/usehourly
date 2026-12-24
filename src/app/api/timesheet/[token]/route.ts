import { getPrisma } from "@/lib/prisma";
import { createContext } from "@/server/context";
import { approveTimesheetData, readTimesheetData } from "@/server/timesheet-data";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/** The data form of /timesheet/<token>; the proxy rewrites that address to this one when JSON is asked for. */
export async function GET(_req: Request, { params }: Params) {
  const { token } = await params;
  return readTimesheetData(await getPrisma(), token);
}

export async function POST(req: Request, { params }: Params) {
  const { token } = await params;
  return approveTimesheetData(req, token, () => createContext(req));
}
