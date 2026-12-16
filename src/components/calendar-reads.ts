"use client";

import { toast } from "sonner";

import { useGoogleCalendarClientId } from "@/components/google-calendar-config";
import { useSavedCalendar } from "@/components/use-calendar";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

type Read = { count: number; truncated: boolean };

const newest = (truncated: boolean) => (truncated ? " (the newest ones)" : "");

function connectedToast({ count, truncated }: Read) {
  toast.success(
    count === 0
      ? "Connected, but found no meetings in the last 3 months."
      : `Connected. Read ${count} meeting${count === 1 ? "" : "s"}${newest(truncated)}.`,
  );
}

/**
 * The ways to read a calendar (private address, Google, a file, a refresh) with their toasts, shared by Account's
 * connect card and Month's meetings card. Returns the saved calendar and the Google client id (empty when not set up).
 */
export function useCalendarReads() {
  const utils = trpc.useUtils();
  const cal = useSavedCalendar();
  const googleClientId = useGoogleCalendarClientId();

  // The person's own address (to leave out meetings they declined) is asked for only when a calendar is read, so opening a page stays free of the request.
  const myEmail = () =>
    utils.account.me.fetch().then(
      (me) => me.email,
      () => null,
    );

  /** Reads a private address; true when it was read, so the form can close. */
  async function connect(address: string) {
    try {
      const read = await cal.readLink(address, await myEmail());
      if (!read) return false;
      connectedToast(read);
      return true;
    } catch (err) {
      toastError(err, "Couldn't read that calendar.");
      return false;
    }
  }

  async function connectGoogle() {
    if (!googleClientId) return;
    try {
      const read = await cal.connectGoogle(googleClientId);
      if (read) connectedToast(read);
    } catch (err) {
      toastError(err, "Couldn't connect Google Calendar.");
    }
  }

  async function refreshLink(quiet: boolean) {
    try {
      const read = await cal.readLink(null, await myEmail());
      if (read && !quiet) toast.success("Calendar updated.");
    } catch (err) {
      // The automatic read on opening Month stays quiet (the card shows when the calendar was last read); a press of Refresh says why.
      if (!quiet) toastError(err, "Couldn't update the calendar.");
    }
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const { count, truncated } = await cal.importFile(f, await myEmail());
      toast.success(
        count === 0
          ? "Read the calendar, but found no meetings in the last 3 months."
          : `Read ${count} meeting${count === 1 ? "" : "s"}${newest(truncated)}.`,
      );
    } catch (err) {
      toastError(err, "Couldn't read that file.");
    }
  }

  return { cal, googleClientId, connect, connectGoogle, refreshLink, pick };
}
