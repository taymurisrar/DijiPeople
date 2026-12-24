"use client";

import { useState } from "react";
import {
  MultiSelectField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { BLOCKER_CAUSES, BLOCKER_CAUSE_LABELS } from "../_lib/blockers";
import {
  DOWNTIME_KINDS,
  DOWNTIME_KIND_LABELS,
  buildCloseDowntimePayload,
  buildDowntimeCausePayload,
  buildConfirmPayload,
  buildRecordDowntimePayload,
  buildRejectPayload,
  buildReportDowntimePayload,
  buildVoidPayload,
  type DowntimeEvent,
} from "../_lib/downtime";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import { WorkRequestError, workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";
import { MomentField } from "./moment-field";

export type DowntimePending =
  | { kind: "record" }
  | { kind: "report" }
  | { kind: "close" | "cause" | "void" | "confirm" | "reject"; event: DowntimeEvent };

export type ScheduleOption = { id: string; name: string };
export type AssetOption = { id: string; key: string; name: string };

const KIND_OPTIONS = DOWNTIME_KINDS.map((value) => ({
  value,
  label: DOWNTIME_KIND_LABELS[value],
}));
const CAUSE_OPTIONS = BLOCKER_CAUSES.map((value) => ({
  value,
  label: BLOCKER_CAUSE_LABELS[value],
}));

/**
 * Record, close, judge the cause of, or void an outage. The API decides whether each
 * is allowed and whose people may be named; a refusal is shown as it arrives.
 */
export function DowntimeDialogs({
  onCauseRefused,
  onClose,
  onDone,
  pending,
  assets,
  people,
  schedules,
}: {
  onCauseRefused?: (eventId: string) => void;
  onClose: () => void;
  onDone: () => void;
  pending: DowntimePending | null;
  assets: AssetOption[];
  people: PersonOption[];
  schedules: ScheduleOption[];
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  switch (pending.kind) {
    case "record":
      return (
        <RecordDialog
          assets={assets}
          onClose={onClose}
          onDone={done}
          people={people}
          schedules={schedules}
        />
      );
    case "report":
      return <ReportDialog onClose={onClose} onDone={done} />;
    case "confirm":
      return <ConfirmDialog event={pending.event} onClose={onClose} onDone={done} />;
    case "reject":
      return <RejectDialog event={pending.event} onClose={onClose} onDone={done} />;
    case "close":
      return <CloseDialog event={pending.event} onClose={onClose} onDone={done} />;
    case "cause":
      return (
        <CauseDialog
          event={pending.event}
          onCauseRefused={onCauseRefused}
          onClose={onClose}
          onDone={done}
        />
      );
    case "void":
      return <VoidDialog event={pending.event} onClose={onClose} onDone={done} />;
  }
}

function RecordDialog({
  assets,
  onClose,
  onDone,
  people,
  schedules,
}: {
  assets: AssetOption[];
  onClose: () => void;
  onDone: () => void;
  people: PersonOption[];
  schedules: ScheduleOption[];
}) {
  const [assetId, setAssetId] = useState("");
  const [assetName, setAssetName] = useState("");
  const [assetCode, setAssetCode] = useState("");
  const [kind, setKind] = useState("");
  const [reason, setReason] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [scheduleId, setScheduleId] = useState("");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);

  return (
    <ActionDialog
      confirmLabel="Record outage"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildRecordDowntimePayload({
            assetId,
            assetName,
            assetCode,
            kind,
            reason,
            startsAt,
            endsAt,
            scheduleId,
            employeeIds,
          }),
          (body) => workRequest("work-downtime", "", { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Record outage"
    >
      {assets.length ? (
        <SelectField
          label="Register asset"
          onChange={setAssetId}
          options={[
            { value: "", label: "Not in the register" },
            ...assets.map((a) => ({ value: a.id, label: `${a.name} (${a.key})` })),
          ]}
          value={assetId}
        />
      ) : null}
      {assetId ? null : (
        <>
          <TextField label="Asset" onChange={setAssetName} required value={assetName} />
          <TextField label="Asset code" onChange={setAssetCode} value={assetCode} />
        </>
      )}
      <SelectField
        label="Kind"
        onChange={setKind}
        options={KIND_OPTIONS}
        placeholder="Select a kind"
        required
        value={kind}
      />
      <TextAreaField label="What happened" onChange={setReason} required rows={3} value={reason} />
      <MomentField label="Started" onChange={setStartsAt} required value={startsAt} />
      <MomentField label="Ended" onChange={setEndsAt} value={endsAt} />
      <SelectField
        label="Schedule"
        onChange={setScheduleId}
        options={[
          { value: "", label: "No schedule" },
          ...schedules.map((s) => ({ value: s.id, label: s.name })),
        ]}
        value={scheduleId}
      />
      <MultiSelectField
        label="People stopped"
        onChange={setEmployeeIds}
        options={personSelectOptions(people)}
        required
        value={employeeIds}
      />
    </ActionDialog>
  );
}

/** An employee reports their own outage. No people to choose: it names the reporter. */
function ReportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [assetName, setAssetName] = useState("");
  const [assetCode, setAssetCode] = useState("");
  const [kind, setKind] = useState("");
  const [reason, setReason] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  return (
    <ActionDialog
      confirmLabel="Report downtime"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildReportDowntimePayload({ assetName, assetCode, kind, reason, startsAt, endsAt }),
          (body) => workRequest("work-downtime", "/report", { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Report downtime"
    >
      <TextField label="Asset" onChange={setAssetName} required value={assetName} />
      <TextField label="Asset code" onChange={setAssetCode} value={assetCode} />
      <SelectField
        label="Kind"
        onChange={setKind}
        options={KIND_OPTIONS}
        placeholder="Select a kind"
        required
        value={kind}
      />
      <TextAreaField label="What happened" onChange={setReason} required rows={3} value={reason} />
      <MomentField label="Started" onChange={setStartsAt} required value={startsAt} />
      <MomentField label="Ended" onChange={setEndsAt} required value={endsAt} />
    </ActionDialog>
  );
}

function ConfirmDialog({
  event,
  onClose,
  onDone,
}: {
  event: DowntimeEvent;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Confirm report"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildConfirmPayload(note), (body) =>
          workRequest("work-downtime", `/${event.id}/confirm`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Confirm downtime report: ${event.assetName}`}
    >
      <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
    </ActionDialog>
  );
}

function RejectDialog({
  event,
  onClose,
  onDone,
}: {
  event: DowntimeEvent;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Reject report"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildRejectPayload(note), (body) =>
          workRequest("work-downtime", `/${event.id}/reject`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Reject downtime report: ${event.assetName}`}
    >
      <TextAreaField label="Note" onChange={setNote} required rows={3} value={note} />
    </ActionDialog>
  );
}

function CloseDialog({
  event,
  onClose,
  onDone,
}: {
  event: DowntimeEvent;
  onClose: () => void;
  onDone: () => void;
}) {
  const [endsAt, setEndsAt] = useState("");
  return (
    <ActionDialog
      confirmLabel="Close outage"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildCloseDowntimePayload(endsAt, event.startsAt),
          (body) =>
            workRequest("work-downtime", `/${event.id}`, { method: "PATCH", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Close outage: ${event.assetName}`}
    >
      <MomentField label="Ended" onChange={setEndsAt} required value={endsAt} />
    </ActionDialog>
  );
}

function CauseDialog({
  event,
  onCauseRefused,
  onClose,
  onDone,
}: {
  event: DowntimeEvent;
  onCauseRefused?: (eventId: string) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const [cause, setCause] = useState<string>(event.cause);
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Save cause"
      onClose={onClose}
      onSubmit={async () => {
        try {
          const problem = await send(
            buildDowntimeCausePayload({ cause, note }),
            (body) =>
              workRequest("work-downtime", `/${event.id}/cause`, {
                method: "POST",
                body,
              }),
          );
          if (!problem) onDone();
          return problem;
        } catch (e) {
          // A reviewer's judgement: the API refuses someone the outage stopped.
          if (e instanceof WorkRequestError && e.status === 403) {
            onCauseRefused?.(event.id);
          }
          throw e;
        }
      }}
      title={`Set outage cause: ${event.assetName}`}
    >
      <SelectField label="Cause" onChange={setCause} options={CAUSE_OPTIONS} required value={cause} />
      <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
    </ActionDialog>
  );
}

function VoidDialog({
  event,
  onClose,
  onDone,
}: {
  event: DowntimeEvent;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Void outage"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildVoidPayload(reason), (body) =>
          workRequest("work-downtime", `/${event.id}/void`, {
            method: "POST",
            body,
          }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Void outage: ${event.assetName}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required rows={3} value={reason} />
    </ActionDialog>
  );
}
