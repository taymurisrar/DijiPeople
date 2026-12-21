"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  CheckboxField,
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../_lib/calendar-date";
import {
  CERTIFICATE_STATE_LABELS,
  buildCertificatePayload,
  buildTypePayload,
  type Certificate,
  type CertificateList,
  type CertificateState,
  type CertificateType,
} from "../_lib/certifications";
import { workRequest } from "../_lib/work-client";

type Pending =
  | { kind: "add" }
  | { kind: "renew"; certificate: Certificate }
  | { kind: "revoke"; certificate: Certificate }
  | { kind: "type" };

const tone = (s: CertificateState) =>
  s === "VALID"
    ? ("good" as const)
    : s === "EXPIRING"
      ? ("warning" as const)
      : s === "EXPIRED" || s === "REVOKED"
        ? ("danger" as const)
        : s === "SUPERSEDED"
          ? ("muted" as const)
          : ("info" as const);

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
 * Certificates (WP-12.S6). Everyone records and renews their own; a certification manager also
 * sees the people in reach, verifies and revokes, and defines the types. The API decides every
 * one of those, this only offers the controls.
 */
export function CertificationsManager({
  canManage,
  canSubmit,
}: {
  canManage: boolean;
  canSubmit: boolean;
}) {
  const context = useFormattingContext();
  const [mine, setMine] = useState<CertificateList | null>(null);
  const [all, setAll] = useState<CertificateList | null>(null);
  const [types, setTypes] = useState<CertificateType[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine(await workRequest<CertificateList>("certifications", "?mine=true&pageSize=100"));
      const t = await workRequest<{ items: CertificateType[] }>(
        "certification-types",
        canManage ? "?includeArchived=true" : "",
      );
      setTypes(t.items);
      if (canManage) {
        const q = new URLSearchParams({ pageSize: "100" });
        if (filter) q.set("state", filter);
        setAll(await workRequest<CertificateList>("certifications", `?${q.toString()}`));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage, filter]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (id: string, verb: string, body?: unknown) => {
    try {
      await workRequest("certifications", `/${id}/${verb}`, { method: "POST", body: body ?? {} });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const day = (value: string | null) => (value ? calendarDateLabel(value, context) : "No expiry");

  const common: DataTableColumn<Certificate>[] = [
    { key: "type", header: "Certificate", sortable: true, sortAccessor: (c) => c.typeName, searchAccessor: (c) => `${c.typeName} ${c.employeeName}`, render: (c) => c.typeName },
    { key: "number", header: "Number", render: (c) => c.number ?? c.numberMasked ?? "" },
    { key: "expires", header: "Expires", sortable: true, sortAccessor: (c) => c.expiresOn ?? "9999", render: (c) => day(c.expiresOn) },
    {
      key: "state",
      header: "Status",
      render: (c) => <StatusPill tone={tone(c.state)}>{CERTIFICATE_STATE_LABELS[c.state]}</StatusPill>,
    },
  ];

  const myColumns: DataTableColumn<Certificate>[] = [
    ...common,
    {
      key: "actions",
      header: "Actions",
      render: (c) =>
        canSubmit && !c.renewedById && (c.state === "VALID" || c.state === "EXPIRING" || c.state === "EXPIRED") ? (
          <Button onClick={() => setPending({ kind: "renew", certificate: c })} variant="secondary">
            Renew
          </Button>
        ) : null,
    },
  ];

  const allColumns: DataTableColumn<Certificate>[] = [
    { key: "person", header: "Person", sortable: true, sortAccessor: (c) => c.employeeName, render: (c) => c.employeeName },
    ...common,
    {
      key: "actions",
      header: "Actions",
      render: (c) => (
        <span className="flex flex-wrap gap-2">
          {c.state === "PENDING" ? (
            <Button onClick={() => void act(c.id, "verify")} variant="secondary">
              Verify
            </Button>
          ) : null}
          {c.state !== "REVOKED" && c.state !== "SUPERSEDED" ? (
            <Button onClick={() => setPending({ kind: "revoke", certificate: c })} variant="secondary">
              Revoke
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  const typeColumns: DataTableColumn<CertificateType>[] = [
    { key: "name", header: "Type", sortable: true, sortAccessor: (t) => t.name, render: (t) => t.name },
    { key: "validity", header: "Validity", render: (t) => (t.validityMonths ? `${t.validityMonths} months` : "Set per certificate") },
    { key: "offsets", header: "Reminders (days before)", render: (t) => t.reminderOffsetsDays.join(", ") },
    { key: "count", header: "Certificates", render: (t) => String(t.certificateCount) },
    { key: "status", header: "Status", render: (t) => <StatusPill tone={t.isArchived ? "muted" : "good"}>{t.isArchived ? "Archived" : "Active"}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (t) => (
        <Button
          onClick={async () => {
            await workRequest("certification-types", `/${t.id}/${t.isArchived ? "restore" : "archive"}`, { method: "POST", body: {} }).catch(() => null);
            await load();
          }}
          variant="secondary"
        >
          {t.isArchived ? "Restore" : "Archive"}
        </Button>
      ),
    },
  ];

  const loading = (label: string) => (
    <div aria-busy="true" aria-label={label} className="h-24 animate-pulse rounded-[24px] bg-surface-strong" role="status" />
  );
  const empty = (title: string) => <EmptyState description="" title={title} />;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <SectionCard title="My certificates">
        <div className="grid min-w-0 gap-4">
          {canSubmit ? (
            <div>
              <Button onClick={() => setPending({ kind: "add" })}>Add certificate</Button>
            </div>
          ) : null}
          {!mine && !error ? loading("Loading my certificates") : null}
          {mine ? (
            <DataTable columns={myColumns} emptyState={empty("No certificates")} entityLogicalName="certificates-mine" getRowKey={(c) => c.id} rows={mine.items} />
          ) : null}
        </div>
      </SectionCard>

      {canManage ? (
        <SectionCard title="Certificates in my reach">
          <div className="grid min-w-0 gap-4">
            <SelectField
              label="Status filter"
              onChange={setFilter}
              options={[
                { value: "", label: "All" },
                ...(Object.keys(CERTIFICATE_STATE_LABELS) as CertificateState[]).map((s) => ({
                  value: s,
                  label: CERTIFICATE_STATE_LABELS[s],
                })),
              ]}
              value={filter}
            />
            {all ? (
              <DataTable columns={allColumns} emptyState={empty("No certificates")} entityLogicalName="certificates-all" getRowKey={(c) => c.id} rows={all.items} />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {canManage ? (
        <SectionCard title="Certificate types">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setPending({ kind: "type" })}>New type</Button>
            </div>
            <DataTable columns={typeColumns} emptyState={empty("No types")} entityLogicalName="certificate-types" getRowKey={(t) => t.id} rows={types} />
          </div>
        </SectionCard>
      ) : null}

      {pending?.kind === "add" || pending?.kind === "renew" ? (
        <CertificateDialog
          certificate={pending.kind === "renew" ? pending.certificate : null}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          types={types.filter((t) => !t.isArchived)}
        />
      ) : null}
      {pending?.kind === "revoke" ? (
        <RevokeDialog
          certificate={pending.certificate}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
        />
      ) : null}
      {pending?.kind === "type" ? (
        <TypeDialog
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function CertificateDialog({
  certificate,
  onClose,
  onDone,
  types,
}: {
  certificate: Certificate | null;
  onClose: () => void;
  onDone: () => Promise<void>;
  types: CertificateType[];
}) {
  const [typeId, setTypeId] = useState("");
  const [issuer, setIssuer] = useState("");
  const [number, setNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  return (
    <ActionDialog
      confirmLabel={certificate ? "Submit renewal" : "Submit certificate"}
      onClose={onClose}
      onSubmit={async () => {
        const built = buildCertificatePayload({ typeId, issuer, number, issuedOn, expiresOn }, !certificate);
        if (!built.ok) return built.message;
        await workRequest("certifications", certificate ? `/${certificate.id}/renew` : "", {
          method: "POST",
          body: built.payload,
        });
        await onDone();
        return null;
      }}
      title={certificate ? `Renew ${certificate.typeName}` : "Add certificate"}
    >
      {certificate ? null : (
        <SelectField
          label="Certificate type"
          onChange={setTypeId}
          options={types.map((t) => ({ value: t.id, label: t.name }))}
          required
          value={typeId}
        />
      )}
      <TextField label="Issuer" onChange={setIssuer} value={issuer} />
      <TextField label="Certificate number" onChange={setNumber} value={number} />
      <DateField label="Issued on" onChange={setIssuedOn} required value={issuedOn} />
      <DateField label="Expires on" onChange={setExpiresOn} value={expiresOn} />
    </ActionDialog>
  );
}

function RevokeDialog({
  certificate,
  onClose,
  onDone,
}: {
  certificate: Certificate;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Revoke"
      onClose={onClose}
      onSubmit={async () => {
        if (reason.trim().length < 3) return "Give a reason.";
        await workRequest("certifications", `/${certificate.id}/revoke`, {
          method: "POST",
          body: { reason: reason.trim() },
        });
        await onDone();
        return null;
      }}
      title={`Revoke ${certificate.typeName}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required value={reason} />
    </ActionDialog>
  );
}

function TypeDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [validityMonths, setValidity] = useState("");
  const [offsets, setOffsets] = useState("");
  const [requiresEvidence, setEvidence] = useState(false);
  return (
    <ActionDialog
      confirmLabel="Create type"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildTypePayload({ name, validityMonths, offsets, requiresEvidence });
        if (!built.ok) return built.message;
        await workRequest("certification-types", "", { method: "POST", body: built.payload });
        await onDone();
        return null;
      }}
      title="New certificate type"
    >
      <TextField label="Type name" onChange={setName} required value={name} />
      <TextField label="Validity in months" onChange={setValidity} value={validityMonths} />
      <TextField label="Reminder days before expiry" onChange={setOffsets} value={offsets} />
      <CheckboxField checked={requiresEvidence} label="Requires a document" onChange={setEvidence} />
    </ActionDialog>
  );
}
