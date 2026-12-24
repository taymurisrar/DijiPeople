"use client";

import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  CheckboxField,
  SelectField,
  TextAreaField,
} from "@/app/components/ui/form-control";
import { formatDate } from "@/lib/formatting-context";
import {
  buildEntryBody,
  shiftOptionLabel,
  type RosterDay,
  type ShiftOption,
} from "../_lib/roster";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * Give one person one shift on one day, mark it off, or return it to the schedule
 * pattern. The API refuses an overlap (an overnight shift spilling into the next
 * morning included), an inactive person and a day of approved leave; its message is
 * shown as it arrives. Rostering over leave is a governed exception, offered only
 * to someone holding roster.exception, and it must carry a reason.
 */
export function RosterEntryDialog({
  canException,
  current,
  date,
  employeeId,
  employeeName,
  onClose,
  onDone,
  shifts,
}: {
  canException: boolean;
  current: RosterDay;
  date: string;
  employeeId: string;
  employeeName: string;
  onClose: () => void;
  onDone: () => void;
  shifts: ShiftOption[];
}) {
  const formattingContext = useFormattingContext();
  const [choice, setChoice] = useState(
    current.rosteredOff ? "OFF" : (current.shiftId ?? ""),
  );
  const [exception, setException] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hasEntry = current.source !== "SCHEDULE";

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const built = buildEntryBody({
      employeeId,
      forDate: date,
      choice,
      exception,
      reason,
    });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    void run(() =>
      workRequest("work-roster", "/entries", {
        method: "PUT",
        body: built.body,
      }),
    );
  };

  const clear = () =>
    void run(() =>
      workRequest(
        "work-roster",
        `/entries?${new URLSearchParams({ employeeId, forDate: date }).toString()}`,
        { method: "DELETE" },
      ),
    );

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          {hasEntry ? (
            <Button disabled={busy} onClick={clear} variant="outline">
              Return to schedule
            </Button>
          ) : null}
          <Button loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={`${employeeName} - ${formatDate(date, formattingContext)}`}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <SelectField
          label="Shift"
          onChange={setChoice}
          options={[
            { value: "OFF", label: "Day off" },
            ...shifts.map((s) => ({ value: s.id, label: shiftOptionLabel(s) })),
          ]}
          required
          value={choice}
        />
        {canException ? (
          <CheckboxField
            checked={exception}
            label="Governed exception"
            onChange={setException}
          />
        ) : null}
        {canException && exception ? (
          <TextAreaField
            label="Reason"
            onChange={setReason}
            required
            rows={3}
            value={reason}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
