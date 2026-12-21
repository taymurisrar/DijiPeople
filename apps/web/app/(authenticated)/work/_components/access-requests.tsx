"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  ACCESS_SCOPE_OPTIONS,
  ACCESS_STATUS_LABELS,
  ATTEMPT_STATUS_LABELS,
  accessStatusTone,
  attemptTone,
  buildDispatchPayload,
  canSendToProvider,
  buildNotePayload,
  buildReasonPayload,
  buildReferencePayload,
  buildRequestPayload,
  nextStepLabel,
  type AccessRequest,
  type AccessRequestDetail,
  type AccessRequestPage,
  type AccessResource,
  type AccessScope,
  type ProvisioningAttempt,
} from "../_lib/access";
import type { PersonOption } from "../_lib/people";
import { personSelectOptions } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

type Pending =
  | { kind: "create" }
  | { kind: "history"; request: AccessRequest }
  | { kind: "provider"; request: AccessRequest }
  | {
      kind: "reject" | "cancel" | "confirm" | "failure" | "revoke" | "confirm-revoked";
      request: AccessRequest;
    };

/**
 * Access requests: ask for access, and take the steps that are yours (decide, provision,
 * confirm, revoke). Which buttons are drawn comes from the API's `can` flags; the API still
 * refuses a step the caller may not take.
 */
export function AccessRequests({
  catalogue,
  canRequest,
  initialPage,
  people,
}: {
  catalogue: AccessResource[];
  canRequest: boolean;
  initialPage: AccessRequestPage;
  people: PersonOption[];
}) {
  const formattingContext = useFormattingContext();
  const [scope, setScope] = useState<AccessScope>("");
  const [rows, setRows] = useState<AccessRequest[]>(initialPage.items ?? []);
  const [total, setTotal] = useState(initialPage.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const reload = useCallback(async (next: AccessScope) => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<AccessRequestPage>(
        "access-requests",
        `?take=100${next ? `&scope=${next}` : ""}`,
      );
      setRows(page.items);
      setTotal(page.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const act = async (request: AccessRequest, name: string, body: unknown = {}) => {
    setLoading(true);
    setError(null);
    try {
      await workRequest("access-requests", `/${request.id}/${name}`, { method: "POST", body });
      await reload(scope);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      setLoading(false);
    }
  };

  const columns: DataTableColumn<AccessRequest>[] = [
    {
      key: "resource",
      header: "Access",
      sortable: true,
      sortAccessor: (row) => row.resource.name,
      searchAccessor: (row) => `${row.resource.name} ${row.resource.key} ${row.employeeName ?? ""}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.resource.name}</span>
          <span className="text-xs text-muted">{row.resource.key}</span>
        </div>
      ),
    },
    {
      key: "person",
      header: "For",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{row.employeeName ?? "A person outside your reach"}</span>
          <span className="text-xs text-muted">
            {row.requestedByName ? `Asked by ${row.requestedByName}` : ""}
          </span>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="grid gap-1">
          <StatusPill tone={accessStatusTone(row.status)}>{ACCESS_STATUS_LABELS[row.status]}</StatusPill>
          {row.failureReason ? (
            <StatusPill tone="danger">{`Provisioning failed: ${row.failureReason}`}</StatusPill>
          ) : null}
          {nextStepLabel(row.status) ? (
            <span className="text-xs text-muted">{nextStepLabel(row.status)}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "asked",
      header: "Asked",
      render: (row) => formatDate(row.createdAt, formattingContext),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <Button
            aria-label={`History: ${row.resource.name}`}
            onClick={() => setPending({ kind: "history", request: row })}
            size="xs"
            variant="outline"
          >
            History
          </Button>
          {row.can.approve ? (
            <Button
              aria-label={`Approve: ${row.resource.name}`}
              disabled={loading}
              onClick={() => void act(row, "approve")}
              size="xs"
              variant="primary"
            >
              Approve
            </Button>
          ) : null}
          {row.can.reject ? (
            <Button
              aria-label={`Reject: ${row.resource.name}`}
              disabled={loading}
              onClick={() => setPending({ kind: "reject", request: row })}
              size="xs"
              variant="danger-soft"
            >
              Reject
            </Button>
          ) : null}
          {row.can.startProvisioning ? (
            <Button
              aria-label={`Start provisioning: ${row.resource.name}`}
              disabled={loading}
              onClick={() => void act(row, "start-provisioning")}
              size="xs"
              variant="primary"
            >
              Start provisioning
            </Button>
          ) : null}
          {canSendToProvider(row) ? (
            <Button
              aria-label={`Send to provider: ${row.resource.name}`}
              disabled={loading}
              onClick={() => setPending({ kind: "provider", request: row })}
              size="xs"
              variant="primary"
            >
              Send to provider
            </Button>
          ) : null}
          {row.can.confirmProvisioned ? (
            <>
              <Button
                aria-label={`Confirm provisioned: ${row.resource.name}`}
                disabled={loading}
                onClick={() => setPending({ kind: "confirm", request: row })}
                size="xs"
                variant="primary"
              >
                Confirm provisioned
              </Button>
              <Button
                aria-label={`Report failure: ${row.resource.name}`}
                disabled={loading}
                onClick={() => setPending({ kind: "failure", request: row })}
                size="xs"
                variant="outline"
              >
                Report failure
              </Button>
            </>
          ) : null}
          {row.can.requestRevoke ? (
            <Button
              aria-label={`Remove access: ${row.resource.name}`}
              disabled={loading}
              onClick={() => setPending({ kind: "revoke", request: row })}
              size="xs"
              variant="outline"
            >
              Remove access
            </Button>
          ) : null}
          {row.can.confirmRevoked ? (
            <Button
              aria-label={`Confirm removed: ${row.resource.name}`}
              disabled={loading}
              onClick={() => setPending({ kind: "confirm-revoked", request: row })}
              size="xs"
              variant="primary"
            >
              Confirm removed
            </Button>
          ) : null}
          {row.can.cancel ? (
            <Button
              aria-label={`Cancel request: ${row.resource.name}`}
              disabled={loading}
              onClick={() => setPending({ kind: "cancel", request: row })}
              size="xs"
              variant="outline"
            >
              Cancel request
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const close = () => setPending(null);
  const done = async () => {
    setPending(null);
    await reload(scope);
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <SelectField
          label="Show"
          onChange={(value) => {
            const next = value as AccessScope;
            setScope(next);
            void reload(next);
          }}
          options={ACCESS_SCOPE_OPTIONS}
          value={scope}
        />
        {canRequest ? (
          <Button onClick={() => setPending({ kind: "create" })} variant="primary">
            Request access
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void reload(scope)} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <div aria-busy={loading}>
        <DataTable
          columns={columns}
          emptyState={
            <EmptyState
              description="Requests you make, and requests waiting for you, appear here."
              title="No access requests"
            />
          }
          entityLogicalName="access-requests"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search access requests"
        />
      </div>
      <p className="text-sm text-muted" role="status">
        {`Showing ${rows.length} of ${total} requests`}
      </p>

      {pending?.kind === "create" ? (
        <CreateDialog catalogue={catalogue} onClose={close} onDone={done} people={people} />
      ) : null}
      {pending?.kind === "history" ? (
        <HistoryDialog onClose={close} request={pending.request} />
      ) : null}
      {pending?.kind === "provider" ? (
        <ProviderDialog onClose={close} onDone={done} request={pending.request} />
      ) : null}
      {pending && (pending.kind === "reject" || pending.kind === "cancel") ? (
        <NoteDialog
          confirmLabel={pending.kind === "reject" ? "Reject request" : "Cancel request"}
          label={pending.kind === "reject" ? "Reason" : "Note"}
          onClose={close}
          onSubmit={(body) =>
            workRequest("access-requests", `/${pending.request.id}/${pending.kind}`, {
              method: "POST",
              body,
            })
          }
          onDone={done}
          required={pending.kind === "reject"}
          title={`${pending.kind === "reject" ? "Reject" : "Cancel"}: ${pending.request.resource.name}`}
        />
      ) : null}
      {pending && (pending.kind === "confirm" || pending.kind === "confirm-revoked") ? (
        <ReferenceDialog
          confirmLabel={pending.kind === "confirm" ? "Confirm provisioned" : "Confirm removed"}
          onClose={close}
          onDone={done}
          path={`/${pending.request.id}/${
            pending.kind === "confirm" ? "confirm-provisioned" : "confirm-revoked"
          }`}
          title={`${pending.kind === "confirm" ? "Confirm provisioned" : "Confirm removed"}: ${pending.request.resource.name}`}
        />
      ) : null}
      {pending && (pending.kind === "failure" || pending.kind === "revoke") ? (
        <ReasonDialog
          confirmLabel={pending.kind === "failure" ? "Report failure" : "Remove access"}
          onClose={close}
          onDone={done}
          path={`/${pending.request.id}/${
            pending.kind === "failure" ? "report-failure" : "request-revoke"
          }`}
          title={`${pending.kind === "failure" ? "Report failure" : "Remove access"}: ${pending.request.resource.name}`}
        />
      ) : null}
    </div>
  );
}

function CreateDialog({
  catalogue,
  onClose,
  onDone,
  people,
}: {
  catalogue: AccessResource[];
  onClose: () => void;
  onDone: () => Promise<void>;
  people: PersonOption[];
}) {
  const [resourceId, setResourceId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [justification, setJustification] = useState("");
  return (
    <ActionDialog
      confirmLabel="Send request"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildRequestPayload({ resourceId, employeeId, justification }),
          (body) => workRequest("access-requests", "", { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title="Request access"
    >
      <SelectField
        label="Access to"
        onChange={setResourceId}
        options={[
          { value: "", label: "Choose a resource" },
          ...catalogue.map((r) => ({ value: r.id, label: r.name })),
        ]}
        value={resourceId}
      />
      {people.length > 1 ? (
        <SelectField
          label="For"
          onChange={setEmployeeId}
          options={[{ value: "", label: "Me" }, ...personSelectOptions(people)]}
          value={employeeId}
        />
      ) : null}
      <TextAreaField
        label="Why you need it"
        onChange={setJustification}
        required
        rows={4}
        value={justification}
      />
    </ActionDialog>
  );
}

function NoteDialog({
  confirmLabel,
  label,
  onClose,
  onDone,
  onSubmit,
  required,
  title,
}: {
  confirmLabel: string;
  label: string;
  onClose: () => void;
  onDone: () => Promise<void>;
  onSubmit: (body: unknown) => Promise<unknown>;
  required: boolean;
  title: string;
}) {
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel={confirmLabel}
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildNotePayload(note, required), onSubmit);
        if (!problem) await onDone();
        return problem;
      }}
      title={title}
    >
      <TextAreaField label={label} onChange={setNote} required={required} rows={3} value={note} />
    </ActionDialog>
  );
}

function ReferenceDialog({
  confirmLabel,
  onClose,
  onDone,
  path,
  title,
}: {
  confirmLabel: string;
  onClose: () => void;
  onDone: () => Promise<void>;
  path: string;
  title: string;
}) {
  const [reference, setReference] = useState("");
  return (
    <ActionDialog
      confirmLabel={confirmLabel}
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildReferencePayload(reference), (body) =>
          workRequest("access-requests", path, { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={title}
    >
      <TextField label="Ticket or change reference" onChange={setReference} value={reference} />
    </ActionDialog>
  );
}

function ReasonDialog({
  confirmLabel,
  onClose,
  onDone,
  path,
  title,
}: {
  confirmLabel: string;
  onClose: () => void;
  onDone: () => Promise<void>;
  path: string;
  title: string;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel={confirmLabel}
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildReasonPayload(reason), (body) =>
          workRequest("access-requests", path, { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={title}
    >
      <TextAreaField label="Reason" onChange={setReason} required rows={3} value={reason} />
    </ActionDialog>
  );
}

/** What was sent to the provider so far, and sending again. An unanswered try is never shown as success. */
function ProviderDialog({
  onClose,
  onDone,
  request,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
  request: AccessRequest;
}) {
  const formattingContext = useFormattingContext();
  const [attempts, setAttempts] = useState<ProvisioningAttempt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    workRequest<{ items: ProvisioningAttempt[] }>(
      "access-provisioning",
      `/attempts?requestId=${encodeURIComponent(request.id)}`,
    )
      .then((page) => live && setAttempts(page.items))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [request.id]);
  return (
    <ActionDialog
      confirmLabel="Send to provider"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildDispatchPayload(request), (body) =>
          workRequest("access-provisioning", "/attempts", { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={`Send to provider: ${request.resource.name}`}
    >
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      {attempts ? (
        <ol aria-label="Attempts" className="grid gap-3">
          {attempts.map((attempt) => (
            <li className="grid gap-0.5 text-sm" key={attempt.id}>
              <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {`Attempt ${attempt.attemptNo}`}
                <StatusPill tone={attemptTone(attempt.status)}>{ATTEMPT_STATUS_LABELS[attempt.status]}</StatusPill>
              </span>
              <span className="text-xs text-muted">{formatDate(attempt.createdAt, formattingContext)}</span>
              {attempt.failureReason ? <span>{attempt.failureReason}</span> : null}
              {attempt.externalReference ? <span>{attempt.externalReference}</span> : null}
            </li>
          ))}
        </ol>
      ) : error ? null : (
        <p className="text-sm text-muted" role="status">Loading attempts</p>
      )}
    </ActionDialog>
  );
}

function HistoryDialog({ onClose, request }: { onClose: () => void; request: AccessRequest }) {
  const formattingContext = useFormattingContext();
  const [detail, setDetail] = useState<AccessRequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    workRequest<AccessRequestDetail>("access-requests", `/${request.id}`)
      .then((d) => live && setDetail(d))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [request.id]);
  return (
    <ActionDialog confirmLabel="Done" onClose={onClose} onSubmit={async () => { onClose(); return null; }} title={`History: ${request.resource.name}`}>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      {detail ? (
        <ol className="grid gap-3">
          <li className="text-sm text-muted">{`Reason: ${detail.justification}`}</li>
          {detail.events.map((event, index) => (
            <li className="grid gap-0.5 text-sm" key={`${event.createdAt}-${index}`}>
              <span className="font-medium text-foreground">
                {`${ACCESS_STATUS_LABELS[event.toStatus]}${event.actorName ? ` by ${event.actorName}` : ""}`}
              </span>
              <span className="text-xs text-muted">{formatDate(event.createdAt, formattingContext)}</span>
              {event.note ? <span>{event.note}</span> : null}
            </li>
          ))}
        </ol>
      ) : error ? null : (
        <p className="text-sm text-muted" role="status">Loading history</p>
      )}
    </ActionDialog>
  );
}
