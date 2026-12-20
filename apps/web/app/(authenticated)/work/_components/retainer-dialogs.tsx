"use client";

import { useState, type ReactNode } from "react";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  DateField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import { calendarDateLabel } from "../_lib/calendar-date";
import {
  RETAINER_CARRY_OVERS,
  RETAINER_CARRY_OVER_LABELS,
  RETAINER_PERIODS,
  RETAINER_PERIOD_LABELS,
  buildCreateRetainerPayload,
  buildUpdateRetainerPayload,
  type Retainer,
  type RetainerCarryOver,
  type RetainerPeriod,
} from "../_lib/retainers";
import { workRequest } from "../_lib/work-client";

export type RetainerPending =
  | { kind: "create" }
  | { kind: "edit"; retainer: Retainer }
  | { kind: "delete"; retainer: Retainer };

const PERIOD_OPTIONS = RETAINER_PERIODS.map((value) => ({
  value,
  label: RETAINER_PERIOD_LABELS[value],
}));
const CARRY_OPTIONS = RETAINER_CARRY_OVERS.map((value) => ({
  value,
  label: RETAINER_CARRY_OVER_LABELS[value],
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

/**
 * Create, edit or delete the retainer terms of one project. Commercial fields (value,
 * currency, contract reference) are offered only when the server said this caller may
 * see and write them; everything else is refused by the API regardless.
 */
export function RetainerDialogs({
  commercial,
  onClose,
  onDone,
  pending,
  projectId,
}: {
  commercial: boolean;
  onClose: () => void;
  onDone: () => void;
  pending: RetainerPending | null;
  projectId: string;
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  if (pending.kind === "create") {
    return (
      <CreateRetainerDialog
        commercial={commercial}
        onClose={onClose}
        onDone={done}
        projectId={projectId}
      />
    );
  }
  if (pending.kind === "edit") {
    return (
      <EditRetainerDialog
        commercial={commercial}
        onClose={onClose}
        onDone={done}
        projectId={projectId}
        retainer={pending.retainer}
      />
    );
  }
  return (
    <DeleteRetainerDialog
      onClose={onClose}
      onDone={done}
      projectId={projectId}
      retainer={pending.retainer}
    />
  );
}

function CreateRetainerDialog({
  commercial,
  onClose,
  onDone,
  projectId,
}: {
  commercial: boolean;
  onClose: () => void;
  onDone: () => void;
  projectId: string;
}) {
  const [period, setPeriod] = useState<RetainerPeriod>("MONTHLY");
  const [intervalMonths, setIntervalMonths] = useState("");
  const [anchorDate, setAnchorDate] = useState("");
  const [allocatedHours, setAllocatedHours] = useState("");
  const [allocatedValue, setAllocatedValue] = useState("");
  const [currency, setCurrency] = useState("");
  const [contractReference, setContractReference] = useState("");
  const [carryOver, setCarryOver] = useState<RetainerCarryOver>("NONE");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");

  return (
    <ActionDialog
      confirmLabel="Save retainer"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildCreateRetainerPayload({
          period,
          intervalMonths,
          anchorDate,
          allocatedHours,
          allocatedValue,
          currency,
          contractReference,
          carryOver,
          effectiveFrom,
          effectiveTo,
          commercial,
        });
        if (!built.ok) return built.message;
        await workRequest(
          "work-retainer-setup",
          `/projects/${encodeURIComponent(projectId)}`,
          { method: "POST", body: built.payload },
        );
        onDone();
        return null;
      }}
      title="Add retainer"
    >
      <SelectField
        label="Period"
        onChange={(value) => setPeriod(value as RetainerPeriod)}
        options={PERIOD_OPTIONS}
        required
        value={period}
      />
      {period === "EVERY_N_MONTHS" ? (
        <TextField
          label="Months per period"
          onChange={setIntervalMonths}
          required
          value={intervalMonths}
        />
      ) : null}
      <DateField
        label="First period begins"
        onChange={setAnchorDate}
        required
        value={anchorDate}
      />
      <TextField
        label="Hours per period"
        onChange={setAllocatedHours}
        value={allocatedHours}
      />
      <SelectField
        label="Carry over"
        onChange={(value) => setCarryOver(value as RetainerCarryOver)}
        options={CARRY_OPTIONS}
        required
        value={carryOver}
      />
      {commercial ? (
        <>
          <TextField
            label="Value per period"
            onChange={setAllocatedValue}
            value={allocatedValue}
          />
          <TextField
            label="Currency"
            maxLength={3}
            onChange={setCurrency}
            value={currency}
          />
          <TextField
            label="Contract reference"
            maxLength={120}
            onChange={setContractReference}
            value={contractReference}
          />
        </>
      ) : null}
      <DateField
        label="Effective from"
        onChange={setEffectiveFrom}
        required
        value={effectiveFrom}
      />
      <DateField
        label="Effective to"
        min={effectiveFrom || undefined}
        onChange={setEffectiveTo}
        value={effectiveTo}
      />
    </ActionDialog>
  );
}

function EditRetainerDialog({
  commercial,
  onClose,
  onDone,
  projectId,
  retainer,
}: {
  commercial: boolean;
  onClose: () => void;
  onDone: () => void;
  projectId: string;
  retainer: Retainer;
}) {
  const context = useFormattingContext();
  const [allocatedHours, setAllocatedHours] = useState(
    retainer.allocatedHours === null ? "" : String(retainer.allocatedHours),
  );
  const [allocatedValue, setAllocatedValue] = useState(
    retainer.allocatedValue ?? "",
  );
  const [currency, setCurrency] = useState(retainer.currency ?? "");
  const [contractReference, setContractReference] = useState(
    retainer.contractReference ?? "",
  );
  const [carryOver, setCarryOver] = useState<RetainerCarryOver>(
    retainer.carryOver,
  );
  const [effectiveTo, setEffectiveTo] = useState(retainer.effectiveTo ?? "");

  return (
    <ActionDialog
      confirmLabel="Save changes"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildUpdateRetainerPayload({
          allocatedHours,
          allocatedValue,
          currency,
          contractReference,
          carryOver,
          effectiveTo,
          commercial,
          original: retainer,
        });
        if (!built.ok) return built.message;
        await workRequest(
          "work-retainer-setup",
          `/projects/${encodeURIComponent(projectId)}/${encodeURIComponent(retainer.id)}`,
          { method: "PATCH", body: built.payload },
        );
        onDone();
        return null;
      }}
      title={`Edit retainer from ${calendarDateLabel(retainer.effectiveFrom, context)}`}
    >
      <TextField
        label="Hours per period"
        onChange={setAllocatedHours}
        value={allocatedHours}
      />
      <SelectField
        label="Carry over"
        onChange={(value) => setCarryOver(value as RetainerCarryOver)}
        options={CARRY_OPTIONS}
        required
        value={carryOver}
      />
      {commercial ? (
        <>
          <TextField
            label="Value per period"
            onChange={setAllocatedValue}
            value={allocatedValue}
          />
          <TextField
            label="Currency"
            maxLength={3}
            onChange={setCurrency}
            value={currency}
          />
          <TextField
            label="Contract reference"
            maxLength={120}
            onChange={setContractReference}
            value={contractReference}
          />
        </>
      ) : null}
      <DateField
        label="Effective to"
        min={retainer.effectiveFrom}
        onChange={setEffectiveTo}
        value={effectiveTo}
      />
    </ActionDialog>
  );
}

function DeleteRetainerDialog({
  onClose,
  onDone,
  projectId,
  retainer,
}: {
  onClose: () => void;
  onDone: () => void;
  projectId: string;
  retainer: Retainer;
}) {
  const context = useFormattingContext();
  return (
    <ActionDialog
      confirmLabel="Delete retainer"
      onClose={onClose}
      onSubmit={async () => {
        await workRequest(
          "work-retainer-setup",
          `/projects/${encodeURIComponent(projectId)}/${encodeURIComponent(retainer.id)}`,
          { method: "DELETE" },
        );
        onDone();
        return null;
      }}
      title="Delete retainer"
    >
      <p className="text-sm text-foreground">
        {`${calendarDateLabel(retainer.effectiveFrom, context)} to ${retainer.effectiveTo ? calendarDateLabel(retainer.effectiveTo, context) : "open"}`}
      </p>
    </ActionDialog>
  );
}
