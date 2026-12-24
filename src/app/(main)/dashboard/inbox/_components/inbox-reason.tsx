"use client";

import { type ReactNode, useId, useRef, useState } from "react";

import { flushSync } from "react-dom";

import { FIELD_LABEL } from "@/components/day/entry-edit-form";
import { InlineConfirm } from "@/components/inline-confirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REASON_MAX } from "@/lib/notes";

/** One optional line on why a draft is rejected or changed. It is never required. */
export function ReasonField({
  value,
  onChange,
  onEscape,
}: {
  value: string;
  onChange: (reason: string) => void;
  /** Escape in the field, where no element around it handles the key. */
  onEscape?: () => void;
}) {
  const uid = useId();
  return (
    <div className="flex flex-col gap-1.5 lg:col-span-2">
      <label htmlFor={`${uid}-reason`} className={FIELD_LABEL}>
        Reason (optional)
      </label>
      <Input
        id={`${uid}-reason`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onEscape?.();
        }}
        maxLength={REASON_MAX}
        autoComplete="off"
        aria-describedby={`${uid}-reason-hint`}
        className="h-11"
      />
      <p id={`${uid}-reason-hint`} className="text-foreground/75 text-sm">
        Your agent reads it before it drafts again.
      </p>
    </div>
  );
}

/** Asks once before drafts are rejected, with the reason field in the question. It keeps what is typed until it closes. */
export function RejectConfirm({
  title,
  confirmLabel,
  isBusy,
  onConfirm,
  onCancel,
}: {
  title: string;
  confirmLabel: string;
  /** The rejection is being sent: Cancel and Escape do nothing, because it may already be recorded. */
  isBusy: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="overflow-hidden rounded-xl">
      <InlineConfirm
        title={title}
        confirmLabel={confirmLabel}
        pending={isBusy}
        onConfirm={() => onConfirm(reason)}
        onCancel={() => {
          if (!isBusy) onCancel();
        }}
      >
        <p className="mb-3">This removes the time from your timesheet. It can't be undone.</p>
        <ReasonField value={reason} onChange={setReason} />
      </InlineConfirm>
    </div>
  );
}

/** The quiet button that rejects several drafts at once. Its question opens in its place. */
export function RejectSeveral({
  children,
  name,
  count,
  isOpen,
  isOff,
  isBusy,
  onOpen,
  onCancel,
  onConfirm,
}: {
  /** The button's words. */
  children: ReactNode;
  /** The button's name for a screen reader, when its words do not say which drafts. */
  name?: string;
  /** How many drafts the open question is about. */
  count: number;
  isOpen: boolean;
  isOff: boolean;
  isBusy: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const drafts = `${count} ${count === 1 ? "draft" : "drafts"}`;
  if (isOpen) {
    return (
      <RejectConfirm
        title={`Reject ${drafts}?`}
        confirmLabel={`Reject ${drafts}`}
        isBusy={isBusy}
        onConfirm={onConfirm}
        onCancel={() => {
          flushSync(onCancel); // the button is back on the page before it takes the focus
          button.current?.focus();
        }}
      />
    );
  }
  return (
    <Button
      ref={button}
      variant="ghost"
      className="h-10 self-end px-3"
      aria-label={name}
      disabled={isOff}
      onClick={onOpen}
    >
      {children}
    </Button>
  );
}
