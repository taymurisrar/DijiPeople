"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  ACTION_KIND_LABELS,
  ACTION_KINDS,
  ACTION_STATUS_LABELS,
  INCIDENT_KIND_LABELS,
  INCIDENT_KINDS,
  INCIDENT_SEVERITIES,
  ROOT_CAUSE_CLASSES,
  ROOT_CAUSE_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
  actionStatusTone,
  actionSteps,
  buildActionPayload,
  buildAssignPayload,
  buildCloseIncidentPayload,
  buildFeedbackPayload,
  buildInvestigationPayload,
  buildNotePayload,
  buildReportPayload,
  incidentStatusTone,
  reporterLabel,
  severityTone,
  type Incident,
  type IncidentAction,
} from "../_lib/incidents";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";
import { MomentField } from "./moment-field";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

export type NamedOption = { id: string; name: string };

export type Caps = {
  report: boolean;
  read: boolean;
  investigate: boolean;
  manage: boolean;
};

/** A one-note API call: a reason or an evidence note posted to a path. */
export type NoteStep = {
  kind: "note";
  title: string;
  confirmLabel: string;
  label: string;
  field: "reason" | "note";
  path: string;
  prompt: string;
  returnTo?: string;
};

export type Pending =
  | { kind: "report" }
  | { kind: "feedback" }
  | { kind: "detail"; id: string }
  | NoteStep
  | { kind: "assign" | "investigate" | "addAction" | "close"; incident: Incident };

export function IncidentDialogs({
  assets,
  caps,
  onClose,
  onDone,
  open,
  pending,
  people,
}: {
  assets: NamedOption[];
  caps: Caps;
  onClose: () => void;
  onDone: () => void;
  open: (next: Pending) => void;
  pending: Pending | null;
  people: PersonOption[];
}) {
  if (!pending) return null;
  const done = (returnTo?: string) => {
    onDone();
    if (returnTo) open({ kind: "detail", id: returnTo });
    else onClose();
  };
  switch (pending.kind) {
    case "report":
      return <ReportDialog assets={assets} onClose={onClose} onDone={() => done()} />;
    case "feedback":
      return <FeedbackDialog onClose={onClose} onDone={() => done()} />;
    case "detail":
      return (
        <DetailDialog
          caps={caps}
          id={pending.id}
          onClose={onClose}
          open={open}
        />
      );
    case "note":
      return <NoteDialog onClose={onClose} onDone={done} step={pending} />;
    case "assign":
      return (
        <AssignDialog
          incident={pending.incident}
          onClose={onClose}
          onDone={() => done(pending.incident.id)}
          people={people}
        />
      );
    case "investigate":
      return (
        <InvestigateDialog
          incident={pending.incident}
          onClose={onClose}
          onDone={() => done(pending.incident.id)}
        />
      );
    case "addAction":
      return (
        <AddActionDialog
          incident={pending.incident}
          onClose={onClose}
          onDone={() => done(pending.incident.id)}
          people={people}
        />
      );
    case "close":
      return (
        <CloseDialog
          incident={pending.incident}
          onClose={onClose}
          onDone={() => done(pending.incident.id)}
        />
      );
  }
}

function ReportDialog({
  assets,
  onClose,
  onDone,
}: {
  assets: NamedOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [kind, setKind] = useState("INCIDENT");
  const [severity, setSeverity] = useState("MEDIUM");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [assetId, setAssetId] = useState("");
  const [anonymous, setAnonymous] = useState("no");
  return (
    <ActionDialog
      confirmLabel="Submit report"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildReportPayload({
            kind,
            severity,
            title,
            description,
            occurredAt,
            assetId,
            anonymous: anonymous === "yes",
          }),
          (body) => workRequest("work-incidents", "", { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Report an incident or hazard"
    >
      <SelectField
        label="Kind"
        onChange={setKind}
        options={INCIDENT_KINDS.map((v) => ({ value: v, label: INCIDENT_KIND_LABELS[v] }))}
        value={kind}
      />
      <SelectField
        label="Severity"
        onChange={setSeverity}
        options={INCIDENT_SEVERITIES.map((v) => ({ value: v, label: SEVERITY_LABELS[v] }))}
        value={severity}
      />
      <TextField label="Title" onChange={setTitle} required value={title} />
      <TextAreaField label="What happened" onChange={setDescription} required value={description} />
      <MomentField label="When" onChange={setOccurredAt} required value={occurredAt} />
      <SelectField
        label="Asset"
        onChange={setAssetId}
        options={[{ value: "", label: "No asset" }, ...assets.map((a) => ({ value: a.id, label: a.name }))]}
        value={assetId}
      />
      <SelectField
        label="Report anonymously"
        onChange={setAnonymous}
        options={[
          { value: "no", label: "No" },
          { value: "yes", label: "Yes" },
        ]}
        value={anonymous}
      />
    </ActionDialog>
  );
}

function FeedbackDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [rating, setRating] = useState("5");
  const [category, setCategory] = useState("");
  const [comment, setComment] = useState("");
  const [anonymous, setAnonymous] = useState("no");
  return (
    <ActionDialog
      confirmLabel="Record feedback"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildFeedbackPayload({ rating, category, comment, anonymous: anonymous === "yes" }),
          (body) => workRequest("work-incidents", "/feedback", { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Record service feedback"
    >
      <SelectField
        label="Rating"
        onChange={setRating}
        options={["5", "4", "3", "2", "1"].map((v) => ({ value: v, label: v }))}
        value={rating}
      />
      <TextField label="Category" onChange={setCategory} value={category} />
      <TextAreaField label="Comment" onChange={setComment} required value={comment} />
      <SelectField
        label="Record anonymously"
        onChange={setAnonymous}
        options={[
          { value: "no", label: "No" },
          { value: "yes", label: "Yes" },
        ]}
        value={anonymous}
      />
    </ActionDialog>
  );
}

function NoteDialog({
  onClose,
  onDone,
  step,
}: {
  onClose: () => void;
  onDone: (returnTo?: string) => void;
  step: NoteStep;
}) {
  const [text, setText] = useState("");
  return (
    <ActionDialog
      confirmLabel={step.confirmLabel}
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildNotePayload(step.field, text, step.prompt),
          (body) => workRequest("work-incidents", step.path, { method: "POST", body }),
        );
        if (!problem) onDone(step.returnTo);
        return problem;
      }}
      title={step.title}
    >
      <TextAreaField label={step.label} onChange={setText} required value={text} />
    </ActionDialog>
  );
}

function AssignDialog({
  incident,
  onClose,
  onDone,
  people,
}: {
  incident: Incident;
  onClose: () => void;
  onDone: () => void;
  people: PersonOption[];
}) {
  const [employeeId, setEmployeeId] = useState("");
  return (
    <ActionDialog
      confirmLabel="Assign"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildAssignPayload(employeeId), (body) =>
          workRequest("work-incidents", `/${incident.id}/investigator`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Assign investigator"
    >
      <SelectField
        label="Investigator"
        onChange={setEmployeeId}
        options={[{ value: "", label: "Choose a person" }, ...personSelectOptions(people)]}
        value={employeeId}
      />
    </ActionDialog>
  );
}

function InvestigateDialog({
  incident,
  onClose,
  onDone,
}: {
  incident: Incident;
  onClose: () => void;
  onDone: () => void;
}) {
  const [findings, setFindings] = useState(incident.findings ?? "");
  const [rootCause, setRootCause] = useState(incident.rootCause ?? "");
  const [rootCauseClass, setRootCauseClass] = useState(incident.rootCauseClass ?? "");
  return (
    <ActionDialog
      confirmLabel="Save findings"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildInvestigationPayload({ findings, rootCause, rootCauseClass }),
          (body) =>
            workRequest("work-incidents", `/${incident.id}/investigation`, {
              method: "PATCH",
              body: { ...(body as object), version: incident.version },
            }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Investigation"
    >
      <TextAreaField label="Findings" onChange={setFindings} value={findings} />
      <TextAreaField label="Root cause" onChange={setRootCause} value={rootCause} />
      <SelectField
        label="Who could control the cause"
        onChange={setRootCauseClass}
        options={[
          { value: "", label: "Not judged" },
          ...ROOT_CAUSE_CLASSES.map((v) => ({ value: v, label: ROOT_CAUSE_LABELS[v] })),
        ]}
        value={rootCauseClass}
      />
    </ActionDialog>
  );
}

function AddActionDialog({
  incident,
  onClose,
  onDone,
  people,
}: {
  incident: Incident;
  onClose: () => void;
  onDone: () => void;
  people: PersonOption[];
}) {
  const [kind, setKind] = useState("CORRECTIVE");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [ownerEmployeeId, setOwner] = useState("");
  const [dueDate, setDueDate] = useState("");
  return (
    <ActionDialog
      confirmLabel="Raise action"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildActionPayload({ kind, title, description, ownerEmployeeId, dueDate }),
          (body) =>
            workRequest("work-incidents", `/${incident.id}/actions`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Raise a corrective or preventive action"
    >
      <SelectField
        label="Kind"
        onChange={setKind}
        options={ACTION_KINDS.map((v) => ({ value: v, label: ACTION_KIND_LABELS[v] }))}
        value={kind}
      />
      <TextField label="Action" onChange={setTitle} required value={title} />
      <TextAreaField label="Detail" onChange={setDescription} value={description} />
      <SelectField
        label="Owner"
        onChange={setOwner}
        options={[{ value: "", label: "Choose a person" }, ...personSelectOptions(people)]}
        value={ownerEmployeeId}
      />
      <DateField label="Due" onChange={setDueDate} required value={dueDate} />
    </ActionDialog>
  );
}

function CloseDialog({
  incident,
  onClose,
  onDone,
}: {
  incident: Incident;
  onClose: () => void;
  onDone: () => void;
}) {
  const [closureNote, setClosureNote] = useState("");
  const [justification, setJustification] = useState("");
  return (
    <ActionDialog
      confirmLabel="Close incident"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildCloseIncidentPayload({ closureNote, noActionJustification: justification }),
          (body) =>
            workRequest("work-incidents", `/${incident.id}/close`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Close incident"
    >
      <TextAreaField label="How it was resolved" onChange={setClosureNote} required value={closureNote} />
      {incident.actionCount === 0 ? (
        <TextAreaField label="Why no action was needed" onChange={setJustification} value={justification} />
      ) : null}
    </ActionDialog>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="whitespace-pre-wrap text-sm text-foreground">{value || "None"}</dd>
    </div>
  );
}

/** One incident in full, with the steps the caller's rights and its state allow. */
function DetailDialog({
  caps,
  id,
  onClose,
  open,
}: {
  caps: Caps;
  id: string;
  onClose: () => void;
  open: (next: Pending) => void;
}) {
  const formattingContext = useFormattingContext();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await workRequest<Incident>(
        "work-incidents",
        caps.read ? `/${id}` : `/mine/${id}`,
      );
      setIncident(loaded);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [caps.read, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const note = (
    path: string,
    title: string,
    label: string,
    field: "reason" | "note",
    prompt: string,
  ): NoteStep => ({
    kind: "note",
    title,
    confirmLabel: title,
    label,
    field,
    path,
    prompt,
    returnTo: id,
  });

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={incident?.title ?? "Incident"}
    >
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : !incident ? (
        <p className="text-sm text-muted" role="status">
          Loading
        </p>
      ) : (
        <div className="grid gap-5">
          <div className="flex flex-wrap gap-2">
            <StatusPill tone={severityTone(incident.severity)}>
              {SEVERITY_LABELS[incident.severity]}
            </StatusPill>
            <StatusPill tone={incidentStatusTone(incident.status)}>
              {STATUS_LABELS[incident.status]}
            </StatusPill>
            <StatusPill tone="neutral">{INCIDENT_KIND_LABELS[incident.kind]}</StatusPill>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Field label="Reported by" value={reporterLabel(incident)} />
            <Field label="Happened" value={formatDate(incident.occurredAt, formattingContext)} />
            <Field label="Investigator" value={incident.investigator?.name ?? (incident.hasInvestigator ? "Assigned" : null)} />
            <Field label="Cause" value={incident.rootCauseClass ? ROOT_CAUSE_LABELS[incident.rootCauseClass] : null} />
          </dl>
          <Field label="What happened" value={incident.description} />
          {incident.investigationRestricted ? null : (
            <>
              <Field label="Findings" value={incident.findings} />
              <Field label="Root cause" value={incident.rootCause} />
            </>
          )}
          {incident.voidReason ? (
            <Field
              label={incident.voidedByReporter ? "Withdrawn" : "Voided"}
              value={incident.voidReason}
            />
          ) : null}
          {incident.closureNote ? <Field label="Closure" value={incident.closureNote} /> : null}

          {incident.actions?.length ? (
            <section aria-label="Actions" className="grid gap-3">
              <h3 className="text-sm font-semibold text-foreground">Actions</h3>
              <ul className="grid gap-3">
                {incident.actions.map((action: IncidentAction) => (
                  <li className="grid gap-2 rounded-xl border border-border p-3" key={action.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{action.title}</span>
                      <StatusPill tone={actionStatusTone(action)}>
                        {action.overdue ? "Overdue" : ACTION_STATUS_LABELS[action.status]}
                      </StatusPill>
                    </div>
                    <p className="text-xs text-muted">
                      {`${ACTION_KIND_LABELS[action.kind]}, due ${formatDate(action.dueDate, formattingContext)}${action.owner?.name ? `, owner ${action.owner.name}` : ""}`}
                    </p>
                    {action.completionNote ? <Field label="Completed" value={action.completionNote} /> : null}
                    {action.verificationNote ? <Field label="Verified" value={action.verificationNote} /> : null}
                    {action.closureNote ? <Field label="Evidence" value={action.closureNote} /> : null}
                    <div className="flex flex-wrap gap-1.5">
                      {actionSteps(action, { canManage: caps.manage }).map((step) => {
                        const base = `/${incident.id}/actions/${action.id}/${step}`;
                        const labels = {
                          verify: ["Verify", "Verification note", "note", "Say what you checked."],
                          close: ["Close action", "Evidence", "note", "Record the evidence."],
                          cancel: ["Cancel action", "Reason", "reason", "Say why it is cancelled."],
                          reopen: ["Reopen action", "Reason", "reason", "Say why it is reopened."],
                        } as const;
                        const [title, label, field, prompt] = labels[step];
                        return (
                          <Button
                            aria-label={`${title}: ${action.title}`}
                            key={step}
                            onClick={() => open(note(base, title, label, field, prompt))}
                            size="xs"
                            variant="outline"
                          >
                            {title}
                          </Button>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {caps.manage && (incident.status === "REPORTED" || incident.status === "INVESTIGATING") ? (
              <Button onClick={() => open({ kind: "assign", incident })} variant="secondary">
                {incident.hasInvestigator ? "Reassign investigator" : "Assign investigator"}
              </Button>
            ) : null}
            {caps.investigate && incident.status === "INVESTIGATING" ? (
              <>
                <Button onClick={() => open({ kind: "investigate", incident })} variant="secondary">
                  Record findings
                </Button>
                <Button onClick={() => open({ kind: "addAction", incident })} variant="secondary">
                  Raise action
                </Button>
              </>
            ) : null}
            {caps.manage && incident.status === "INVESTIGATING" ? (
              <Button onClick={() => open({ kind: "close", incident })} variant="primary">
                Close incident
              </Button>
            ) : null}
            {caps.manage && incident.status === "CLOSED" ? (
              <Button
                onClick={() =>
                  open(note(`/${incident.id}/reopen`, "Reopen incident", "Reason", "reason", "Say why it is reopened."))
                }
                variant="secondary"
              >
                Reopen incident
              </Button>
            ) : null}
            {caps.manage && incident.status === "REPORTED" && (incident.severity === "LOW" || incident.severity === "MEDIUM") ? (
              <Button
                onClick={() =>
                  open(note(`/${incident.id}/void`, "Void report", "Reason", "reason", "Say why it is voided."))
                }
                variant="danger-soft"
              >
                Void report
              </Button>
            ) : null}
            {incident.isOwnReport && incident.status === "REPORTED" ? (
              <Button
                onClick={() =>
                  open(
                    note(`/mine/${incident.id}/withdraw`, "Withdraw report", "Reason", "reason", "Say why you are withdrawing it."),
                  )
                }
                variant="danger-soft"
              >
                Withdraw report
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </Dialog>
  );
}
