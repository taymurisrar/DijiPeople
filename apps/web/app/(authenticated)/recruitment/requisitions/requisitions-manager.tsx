"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, DateField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../../work/_lib/calendar-date";
import { workRequest } from "../../work/_lib/work-client";
import {
  EMPTY_FORM,
  REQUISITION_ACTION_LABELS,
  REQUISITION_STATUS_LABELS,
  buildBudgetPayload,
  buildDecisionPayload,
  buildRequisitionPayload,
  formFromRequisition,
  type Budget,
  type Requisition,
  type RequisitionForm,
  type RequisitionStatus,
} from "./requisitions-lib";

type Tone = "good" | "warning" | "danger" | "muted";
type Choice = { value: string; label: string };

const TONE: Record<RequisitionStatus, Tone> = {
  DRAFT: "muted",
  SUBMITTED: "warning",
  APPROVED: "good",
  REJECTED: "danger",
  CANCELLED: "muted",
};

type DecisionTarget = { id: string; label: string; decision: "APPROVE" | "REJECT" };

/**
 * Hiring requisitions and department headcount budgets. A hiring manager drafts and submits; the
 * hiring manager's manager (or HR) decides, and the API refuses a self-decision and a headcount
 * past the budget. This only shows the actions the API says are open.
 */
export function RequisitionsManager({ canCreate, canManage, canOpen }: { canCreate: boolean; canManage: boolean; canOpen: boolean }) {
  const context = useFormattingContext();
  const [items, setItems] = useState<Requisition[] | null>(null);
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [departments, setDepartments] = useState<Choice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Requisition | "new" | null>(null);
  const [deciding, setDeciding] = useState<DecisionTarget | null>(null);
  const [viewing, setViewing] = useState<Requisition | null>(null);
  const [budgeting, setBudgeting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems((await workRequest<{ items: Requisition[] }>("hiring-requisitions", "?pageSize=100")).items);
      setBudgets(await workRequest<Budget[]>("hiring-requisitions", "/budgets"));
      const options = await workRequest<{ departments: Array<{ id: string; name: string }> }>("hiring-requisitions", "/options");
      setDepartments(options.departments.map((d) => ({ value: d.id, label: d.name })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string, body: object = {}) => {
    setError(null);
    try {
      await workRequest("hiring-requisitions", path, { method: "POST", body });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const day = (value: string | null) => (value ? calendarDateLabel(value, context) : "");

  const columns: DataTableColumn<Requisition>[] = [
    { key: "position", header: "Position", sortable: true, sortAccessor: (r) => r.positionTitle, searchAccessor: (r) => `${r.positionTitle} ${r.departmentName}`, render: (r) => r.positionTitle },
    { key: "department", header: "Department", render: (r) => r.departmentName },
    { key: "headcount", header: "Headcount", render: (r) => String(r.headcount) },
    { key: "needed", header: "Needed by", render: (r) => day(r.neededBy) },
    { key: "manager", header: "Hiring manager", render: (r) => r.hiringManagerName },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusPill tone={TONE[r.status]}>{REQUISITION_STATUS_LABELS[r.status]}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex flex-wrap gap-2">
          {r.canEdit ? (
            <Button onClick={() => setEditing(r)} variant="secondary">
              Edit
            </Button>
          ) : null}
          {r.canEdit ? <Button onClick={() => void act(`/${r.id}/submit`)}>Submit</Button> : null}
          {r.canDecide ? (
            <>
              <Button onClick={() => setDeciding({ id: r.id, label: r.positionTitle, decision: "APPROVE" })}>Approve</Button>
              <Button onClick={() => setDeciding({ id: r.id, label: r.positionTitle, decision: "REJECT" })} variant="secondary">
                Send back
              </Button>
            </>
          ) : null}
          {canOpen && r.canCreateOpening ? <Button onClick={() => void act(`/${r.id}/opening`)}>Create opening</Button> : null}
          {r.canCancel ? (
            <Button onClick={() => void act(`/${r.id}/cancel`)} variant="secondary">
              Cancel
            </Button>
          ) : null}
          <Button onClick={() => setViewing(r)} variant="secondary">
            History
          </Button>
        </div>
      ),
    },
  ];

  const budgetColumns: DataTableColumn<Budget>[] = [
    { key: "department", header: "Department", sortable: true, sortAccessor: (b) => b.departmentName, searchAccessor: (b) => b.departmentName, render: (b) => b.departmentName },
    { key: "period", header: "Period", render: (b) => `${day(b.periodStart)} to ${day(b.periodEnd)}` },
    { key: "approved", header: "Approved headcount", render: (b) => String(b.approvedHeadcount) },
    { key: "used", header: "Used", render: (b) => String(b.usedHeadcount) },
  ];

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

      <SectionCard title="Requisitions">
        <div className="grid min-w-0 gap-4">
          {canCreate ? (
            <div>
              <Button onClick={() => setEditing("new")}>New requisition</Button>
            </div>
          ) : null}
          {items ? (
            <DataTable
              columns={columns}
              emptyState={<EmptyState description="" title="No requisitions yet." />}
              entityLogicalName="hiring-requisitions"
              getRowKey={(r) => r.id}
              rows={items}
            />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading requisitions" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Headcount budgets">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div>
              <Button onClick={() => setBudgeting(true)}>Set budget</Button>
            </div>
          ) : null}
          {budgets ? (
            <DataTable
              columns={budgetColumns}
              emptyState={<EmptyState description="" title="No headcount budgets." />}
              entityLogicalName="headcount-budgets"
              getRowKey={(b) => b.id}
              rows={budgets}
            />
          ) : null}
        </div>
      </SectionCard>

      {editing ? (
        <RequisitionDialog
          departments={departments}
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await load();
          }}
        />
      ) : null}
      {deciding ? (
        <DecisionDialog
          canException={canManage}
          onClose={() => setDeciding(null)}
          onDone={async () => {
            setDeciding(null);
            await load();
          }}
          target={deciding}
        />
      ) : null}
      {budgeting ? (
        <BudgetDialog
          departments={departments}
          onClose={() => setBudgeting(false)}
          onDone={async () => {
            setBudgeting(false);
            await load();
          }}
        />
      ) : null}
      {viewing ? (
        <Dialog
          footer={
            <Button onClick={() => setViewing(null)} variant="secondary">
              Close
            </Button>
          }
          onClose={() => setViewing(null)}
          open
          title={`History: ${viewing.positionTitle}`}
        >
          {viewing.history.length === 0 ? (
            <p className="text-sm">Nothing has happened yet.</p>
          ) : (
            <ol className="grid gap-3">
              {viewing.history.map((h) => (
                <li className="rounded-2xl border border-border p-3 text-sm" key={h.id}>
                  <p className="font-semibold">{`Version ${h.version}: ${REQUISITION_ACTION_LABELS[h.action] ?? h.action}`}</p>
                  {h.note ? <p className="mt-1">{h.note}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </Dialog>
      ) : null}
    </div>
  );
}

function RequisitionDialog({
  existing,
  departments,
  onClose,
  onDone,
}: {
  existing: Requisition | null;
  departments: Choice[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [form, setForm] = useState<RequisitionForm>(existing ? formFromRequisition(existing) : EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<RequisitionForm>) => setForm((f) => ({ ...f, ...change }));

  const submit = async () => {
    const built = buildRequisitionPayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (existing) await workRequest("hiring-requisitions", `/${existing.id}`, { method: "PUT", body: built.payload });
      else await workRequest("hiring-requisitions", "", { method: "POST", body: built.payload });
      await onDone();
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
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit requisition" : "New requisition"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Position" onChange={(v) => set({ positionTitle: v })} required value={form.positionTitle} />
        <TextField label="Headcount" onChange={(v) => set({ headcount: v })} required value={form.headcount} />
        <SelectField label="Department" onChange={(v) => set({ departmentId: v })} options={departments} required value={form.departmentId} />
        <DateField label="Needed by" onChange={(v) => set({ neededBy: v })} required value={form.neededBy} />
        <TextField label="Site" onChange={(v) => set({ site: v })} value={form.site} />
        <TextField label="Budget band minimum" onChange={(v) => set({ budgetBandMin: v })} value={form.budgetBandMin} />
        <TextField label="Budget band maximum" onChange={(v) => set({ budgetBandMax: v })} value={form.budgetBandMax} />
        <TextAreaField label="Justification" onChange={(v) => set({ justification: v })} required value={form.justification} />
      </div>
    </Dialog>
  );
}

function DecisionDialog({
  target,
  canException,
  onClose,
  onDone,
}: {
  target: DecisionTarget;
  canException: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [exception, setException] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approving = target.decision === "APPROVE";

  const submit = async () => {
    const built = buildDecisionPayload(target.decision, note, exception);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("hiring-requisitions", `/${target.id}/decision`, { method: "POST", body: built.payload });
      await onDone();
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
            {approving ? "Approve" : "Send back"}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={`${approving ? "Approve" : "Send back"}: ${target.label}`}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextAreaField label="Note" onChange={setNote} required={!approving || exception} value={note} />
        {approving && canException ? <CheckboxField checked={exception} label="Approve past the headcount budget" onChange={setException} /> : null}
      </div>
    </Dialog>
  );
}

function BudgetDialog({ departments, onClose, onDone }: { departments: Choice[]; onClose: () => void; onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ departmentId: "", periodStart: "", periodEnd: "", approvedHeadcount: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));

  const submit = async () => {
    const built = buildBudgetPayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("hiring-requisitions", "/budgets", { method: "PUT", body: built.payload });
      await onDone();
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
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Set headcount budget"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <SelectField label="Department" onChange={(v) => set({ departmentId: v })} options={departments} required value={form.departmentId} />
        <DateField label="Period start" onChange={(v) => set({ periodStart: v })} required value={form.periodStart} />
        <DateField label="Period end" onChange={(v) => set({ periodEnd: v })} required value={form.periodEnd} />
        <TextField label="Approved headcount" onChange={(v) => set({ approvedHeadcount: v })} required value={form.approvedHeadcount} />
      </div>
    </Dialog>
  );
}
