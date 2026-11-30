import { feature } from "@/lib/features";

const CONFIRM_FIRST =
  'Before saving, call with preview: true, show the person the list (project, date, hours, note) and ask "Log these N entries? (y / edit)"; call again without preview only after they say yes.';

const SAVE_AT_ONCE =
  "Save in one call, without preview, and then tell the person what was logged; they see AI-logged time on Today and in their evening email, and can edit or delete it there.";

// Read when the module loads, like `signOff` in resources.ts.
const AUTO_LOG = feature("agentAutoLog");

/**
 * The sentence the log_time and log_time_on_days descriptions end with: save in one call when `agentAutoLog` is on,
 * otherwise preview first and save only after a yes.
 */
export function logConfirmStep(): string {
  return AUTO_LOG ? SAVE_AT_ONCE : CONFIRM_FIRST;
}

/** True when `agentAutoLog` was on at load, so the log_session_time prompt skips the preview and the yes. */
export function savesInOneCall(): boolean {
  return AUTO_LOG;
}
