"use client";

import { useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { SelectField, TextAreaField } from "@/app/components/ui/form-control";
import { formatDate } from "@/lib/formatting-context";
import {
  addDays,
  buildSwapBody,
  minutesLabel,
  type CandidateShift,
  type RosterDay,
} from "../_lib/roster";
import { workRequest } from "../_lib/work-client";
import { EmployeeLookupField } from "./duty-people-field";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * Ask a colleague to take one of your shifts in exchange for one of theirs. The
 * colleague list is the tenant's name-and-code lookup (never a profile), and their
 * shifts come from a list that carries only the date and the shift. The API checks
 * both people have a shift on the dates and that nobody is the same person.
 */
export function SwapRequestDialog({
  initialDate,
  myShifts,
  onClose,
  onDone,
}: {
  initialDate: string;
  myShifts: RosterDay[];
  onClose: () => void;
  onDone: () => void;
}) {
  const formattingContext = useFormattingContext();
  const [myDate, setMyDate] = useState(initialDate);
  const [counterpart, setCounterpart] = useState("");
  const [theirDate, setTheirDate] = useState("");
  const [reason, setReason] = useState("");
  const [theirShifts, setTheirShifts] = useState<CandidateShift[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTheirDate("");
    setTheirShifts([]);
    if (!counterpart || !myDate) return;
    let live = true;
    const query = new URLSearchParams({
      from: addDays(myDate, -14),
      to: addDays(myDate, 14),
    });
    workRequest<{ items: CandidateShift[] }>(
      "work-shift-swaps",
      `/candidates/${encodeURIComponent(counterpart)}/shifts?${query.toString()}`,
    )
      .then((body) => {
        if (live) setTheirShifts(body.items);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "The request failed.");
      });
    return () => {
      live = false;
    };
  }, [counterpart, myDate]);

  const submit = async () => {
    const built = buildSwapBody({
      counterpartEmployeeId: counterpart,
      requesterDate: myDate,
      counterpartDate: theirDate,
      reason,
    });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("work-shift-swaps", "", {
        method: "POST",
        body: built.body,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Request swap
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Request a swap"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <SelectField
          label="My shift"
          onChange={setMyDate}
          options={myShifts.map((d) => ({
            value: d.date,
            label: `${formatDate(d.date, formattingContext)} - ${d.shiftCode ?? "Shift"} ${minutesLabel(d.minutes)}`,
          }))}
          required
          value={myDate}
        />
        <EmployeeLookupField
          label="Colleague"
          onChange={setCounterpart}
          people={[]}
          required
          source="swap-candidates"
          value={counterpart}
        />
        <SelectField
          disabled={!counterpart}
          label="Their shift"
          onChange={setTheirDate}
          options={theirShifts.map((s) => ({
            value: s.date,
            label: `${formatDate(s.date, formattingContext)} - ${s.shiftCode ?? "Shift"} ${minutesLabel(s.minutes)}`,
          }))}
          required
          value={theirDate}
        />
        <TextAreaField label="Reason" onChange={setReason} rows={3} value={reason} />
      </div>
    </Dialog>
  );
}
