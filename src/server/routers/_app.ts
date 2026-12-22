import { router } from "../trpc";
import { accountRouter } from "./account";
import { accountingRouter } from "./accounting";
import { agentLogRouter } from "./agent-log";
import { clientRouter } from "./client";
import { dataExportRouter } from "./data-export";
import { entryRouter } from "./entry";
import { expenseRouter } from "./expense";
import { helpRouter } from "./help";
import { insightsRouter } from "./insights";
import { invoiceRouter } from "./invoice";
import { invoiceLinkRouter } from "./invoice-link";
import { invoiceMailRouter } from "./invoice-mail";
import { memberRouter } from "./member";
import { oauthRouter } from "./oauth";
import { paceRouter } from "./pace";
import { projectRouter } from "./project";
import { questionRouter } from "./question";
import { reportRouter } from "./report";
import { syncRouter } from "./sync";
import { teamRouter } from "./team";
import { timeImportRouter } from "./time-import";
import { timeStripRouter } from "./time-strip";
import { timesheetShareRouter } from "./timesheet-share";
import { totalsRouter } from "./totals";

export const appRouter = router({
  account: accountRouter,
  accounting: accountingRouter,
  clients: clientRouter,
  project: projectRouter,
  dataExport: dataExportRouter,
  entry: entryRouter,
  expense: expenseRouter,
  help: helpRouter,
  invoice: invoiceRouter,
  report: reportRouter,
  totals: totalsRouter,
  timeImport: timeImportRouter,
  oauth: oauthRouter,
  insights: insightsRouter,
  invoiceLink: invoiceLinkRouter,
  invoiceMail: invoiceMailRouter,
  timesheetShare: timesheetShareRouter,
  team: teamRouter,
  member: memberRouter,
  sync: syncRouter,
  pace: paceRouter,
  timeStrip: timeStripRouter,
  question: questionRouter,
  agentLog: agentLogRouter,
});

export type AppRouter = typeof appRouter;
