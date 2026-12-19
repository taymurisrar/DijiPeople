"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  DateField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import {
  RATE_KINDS,
  RATE_KIND_LABELS,
  buildCreateRatePayload,
  type LaborRate,
  type RateKind,
} from "../_lib/labor-cost";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import { workRequest } from "../_lib/work-client";

export type RatePending =
  | { kind: "create" }
  | { kind: "end"; rate: LaborRate };

const KIND_OPTIONS = RATE_KINDS.map((value) => ({
  value,
  label: RATE_KIND_LABELS[value],
}));

function ActionDialog({
  children,
  confirmLabel,
  onClose,
  onSubmit,
  title,
}: {
  children: ReactNode;
  confirmLabel: string;
  onClose: () => void;
  /** Returns a message to show, or null when the change was accepted. */
  onSubmit: () => Promise<string | null>;
  title: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const problem = await onSubmit();
      if (problem) setError(problem);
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
            {confirmLabel}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={title}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {children}
      </div>
    </Dialog>
  );
}

/** Create a new effective-dated rate, or end an open one. Rows are never rewritten. */
export function LaborRateDialogs({
  onClose,
  onDone,
  pending,
  people,
}: {
  onClose: () => void;
  onDone: () => void;
  pending: RatePending | null;
  people: readonly PersonOption[];
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  return pending.kind === "create" ? (
    <CreateRateDialog onClose={onClose} onDone={done} people={people} />
  ) : (
    <EndRateDialog onClose={onClose} onDone={done} rate={pending.rate} />
  );
}

function CreateRateDialog({
  onClose,
  onDone,
  people,
}: {
  onClose: () => void;
  onDone: () => void;
  people: readonly PersonOption[];
}) {
  const [employeeId, setEmployeeId] = useState("");
  const [kind, setKind] = useState<RateKind>("COST");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [effectiveFrom, setEffectiveFrom] = useState("");

  return (
    <ActionDialog
      confirmLabel="Save rate"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildCreateRatePayload({
          employeeId,
          kind,
          amount,
          currency,
          effectiveFrom,
        });
        if (!built.ok) return built.message;
        await workRequest("labor-rates", "", {
          method: "POST",
          body: built.payload,
        });
        onDone();
        return null;
      }}
      title="Add rate"
    >
      <SelectField
        label="Person"
        onChange={setEmployeeId}
        options={personSelectOptions(people)}
        placeholder="Select a person"
        required
        value={employeeId}
      />
      <SelectField
        label="Kind"
        onChange={(value) => setKind(value as RateKind)}
        options={KIND_OPTIONS}
        required
        value={kind}
      />
      <TextField
        label="Rate per hour"
        onChange={setAmount}
        placeholder="0.00"
        required
        value={amount}
      />
      <TextField
        label="Currency"
        maxLength={3}
        onChange={setCurrency}
        required
        value={currency}
      />
      <DateField
        label="Effective from"
        onChange={setEffectiveFrom}
        required
        value={effectiveFrom}
      />
    </ActionDialog>
  );
}

function EndRateDialog({
  onClose,
  onDone,
  rate,
}: {
  onClose: () => void;
  onDone: () => void;
  rate: LaborRate;
}) {
  const [effectiveTo, setEffectiveTo] = useState("");

  return (
    <ActionDialog
      confirmLabel="End rate"
      onClose={onClose}
      onSubmit={async () => {
        if (!effectiveTo) return "Choose the last day the rate applies.";
        await workRequest("labor-rates", `/${rate.id}/end`, {
          method: "POST",
          body: { effectiveTo },
        });
        onDone();
        return null;
      }}
      title={`End rate: ${rate.employeeName}`}
    >
      <DateField
        label="Last day"
        min={rate.effectiveFrom}
        onChange={setEffectiveTo}
        required
        value={effectiveTo}
      />
    </ActionDialog>
  );
}
