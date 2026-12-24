"use client";

import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  DateField,
  SelectField,
  TextAreaField,
} from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  CLEARANCE_ITEM_LABELS,
  CLEARANCE_KIND_LABELS,
  CLEARANCE_KIND_OPTIONS,
  buildOpenPayload,
  buildWaivePayload,
  clearanceItemTone,
  clearanceSummary,
  type ClearanceCase,
  type ClearanceItem,
  type ClearanceKind,
  type ClearancePage,
  type PendingSeparation,
} from "../_lib/clearance";
import type { PersonOption } from "../_lib/people";
import { personSelectOptions } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

type Pending =
  | { kind: "open"; employeeId: string }
  | { kind: "case"; id: string }
  | { kind: "waive"; caseId: string; item: ClearanceItem };

/**
 * Clearance for leavers and movers: what each still holds or can reach, and what is left to
 * return or revoke. Returning equipment and revoking access happen where they always did
 * (the asset register, access requests); an item clears itself when that is done. The API
 * decides who may waive or finish.
 */
export function ClearanceManager({
  canManage,
  initialCases,
  initialPending,
  people,
}: {
  canManage: boolean;
  initialCases: ClearancePage;
  initialPending: PendingSeparation[];
  people: PersonOption[];
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<ClearanceCase[]>(initialCases.items ?? []);
  const [waiting, setWaiting] = useState<PendingSeparation[]>(initialPending);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [page, list] = await Promise.all([
        workRequest<ClearancePage>("clearance", "?take=100"),
        canManage
          ? workRequest<{ items: PendingSeparation[] }>("clearance", "/pending")
          : Promise.resolve({ items: [] as PendingSeparation[] }),
      ]);
      setRows(page.items);
      setWaiting(list.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  const done = async () => {
    setPending(null);
    await reload();
  };

  const columns: DataTableColumn<ClearanceCase>[] = [
    {
      key: "person",
      header: "Person",
      sortable: true,
      sortAccessor: (row) => row.employeeName ?? "",
      searchAccessor: (row) => row.employeeName ?? "",
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.employeeName ?? "A person outside your reach"}</span>
          <span className="text-xs text-muted">
            {`${CLEARANCE_KIND_LABELS[row.kind]} ${formatDate(row.effectiveOn, formattingContext)}`}
          </span>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusPill tone={row.status === "COMPLETE" ? "good" : row.ready ? "info" : "warning"}>
          {clearanceSummary(row)}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <Button
          aria-label={`Checklist: ${row.employeeName ?? "person"}`}
          onClick={() => setPending({ kind: "case", id: row.id })}
          size="xs"
          variant="outline"
        >
          Checklist
        </Button>
      ),
    },
  ];

  const selected =
    pending?.kind === "case" || pending?.kind === "waive"
      ? rows.find((r) => r.id === (pending.kind === "case" ? pending.id : pending.caseId))
      : undefined;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {canManage ? (
        <div className="flex flex-wrap items-start gap-3">
          <Button onClick={() => setPending({ kind: "open", employeeId: "" })} variant="primary">
            Open clearance
          </Button>
          {waiting.length > 0 ? (
            <ul aria-label="Leavers without clearance" className="grid gap-2">
              {waiting.map((p) => (
                <li className="flex flex-wrap items-center gap-2 text-sm" key={p.employeeId}>
                  <span>
                    {p.terminationDate
                      ? `${p.name} left on ${formatDate(p.terminationDate, formattingContext)}`
                      : p.name}
                  </span>
                  <Button
                    aria-label={`Open clearance: ${p.name}`}
                    onClick={() => setPending({ kind: "open", employeeId: p.employeeId })}
                    size="xs"
                    variant="outline"
                  >
                    Open clearance
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void reload()} variant="secondary">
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
              description="Open a clearance when someone leaves or moves."
              title="No clearance cases"
            />
          }
          entityLogicalName="clearance"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search clearance"
        />
      </div>

      {pending?.kind === "open" ? (
        <OpenDialog
          employeeId={pending.employeeId}
          onClose={() => setPending(null)}
          onDone={done}
          people={people}
        />
      ) : null}
      {pending?.kind === "case" && selected ? (
        <CaseDialog
          clearance={selected}
          onClose={() => setPending(null)}
          onComplete={done}
          onWaive={(item) => setPending({ kind: "waive", caseId: selected.id, item })}
        />
      ) : null}
      {pending?.kind === "waive" ? (
        <WaiveDialog
          caseId={pending.caseId}
          item={pending.item}
          onClose={() => setPending({ kind: "case", id: pending.caseId })}
          onDone={done}
        />
      ) : null}
    </div>
  );
}

function OpenDialog({
  employeeId: initial,
  onClose,
  onDone,
  people,
}: {
  employeeId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
  people: PersonOption[];
}) {
  const [employeeId, setEmployeeId] = useState(initial);
  const [kind, setKind] = useState<ClearanceKind>("TERMINATION");
  const [effectiveOn, setEffectiveOn] = useState("");
  return (
    <ActionDialog
      confirmLabel="Open clearance"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildOpenPayload({ employeeId, kind, effectiveOn }), (body) =>
          workRequest("clearance", "/open", { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title="Open clearance"
    >
      <SelectField
        label="Person"
        onChange={setEmployeeId}
        options={[{ value: "", label: "Choose a person" }, ...personSelectOptions(people)]}
        value={employeeId}
      />
      <SelectField
        label="Reason"
        onChange={(v) => setKind(v as ClearanceKind)}
        options={CLEARANCE_KIND_OPTIONS}
        value={kind}
      />
      <DateField label="Effective on" onChange={setEffectiveOn} required value={effectiveOn} />
    </ActionDialog>
  );
}

function CaseDialog({
  clearance,
  onClose,
  onComplete,
  onWaive,
}: {
  clearance: ClearanceCase;
  onClose: () => void;
  onComplete: () => Promise<void>;
  onWaive: (item: ClearanceItem) => void;
}) {
  const finishable =
    clearance.can.complete && clearance.ready && clearance.status === "OPEN";
  return (
    <ActionDialog
      confirmLabel={finishable ? "Finish clearance" : "Close"}
      onClose={onClose}
      onSubmit={async () => {
        if (!finishable) {
          onClose();
          return null;
        }
        await workRequest("clearance", `/${clearance.id}/complete`, { method: "POST", body: {} });
        await onComplete();
        return null;
      }}
      title={`Checklist: ${clearance.employeeName ?? "person"}`}
    >
      <p className="text-sm text-muted" role="status">
        {clearanceSummary(clearance)}
      </p>
      {clearance.items.length === 0 ? (
        <p className="text-sm text-muted">Nothing is held and no access is open.</p>
      ) : (
        <ul className="grid gap-3">
          {clearance.items.map((item) => (
            <li className="flex flex-wrap items-center justify-between gap-2" key={item.id}>
              <div className="grid gap-0.5">
                <span className="text-sm font-medium text-foreground">{item.label}</span>
                <span className="text-xs text-muted">{item.kind === "ASSET" ? "Equipment" : "Access"}</span>
                {item.waiver ? (
                  <span className="text-xs text-muted">{`Waived: ${item.waiver.reason}`}</span>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <StatusPill tone={clearanceItemTone(item.state)}>{CLEARANCE_ITEM_LABELS[item.state]}</StatusPill>
                {item.state === "OPEN" && clearance.can.waive ? (
                  <Button
                    aria-label={`Waive: ${item.label}`}
                    onClick={() => onWaive(item)}
                    size="xs"
                    variant="outline"
                  >
                    Waive
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </ActionDialog>
  );
}

function WaiveDialog({
  caseId,
  item,
  onClose,
  onDone,
}: {
  caseId: string;
  item: ClearanceItem;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Waive item"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildWaivePayload(reason), (body) =>
          workRequest("clearance", `/${caseId}/items/${item.id}/waive`, { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={`Waive: ${item.label}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required rows={3} value={reason} />
    </ActionDialog>
  );
}
