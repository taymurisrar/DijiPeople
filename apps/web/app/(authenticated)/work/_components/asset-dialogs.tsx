"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  ASSET_CONDITION_LABELS,
  ASSET_CONDITIONS,
  ASSET_KIND_LABELS,
  ASSET_KINDS,
  ASSIGNEE_KIND_LABELS,
  ASSIGNEE_KINDS,
  ASSIGNMENT_END_LABELS,
  assigneeLabel,
  buildReturnPayload,
  buildTransferPayload,
  type AssetAssignment,
  MAINTENANCE_TYPE_LABELS,
  MAINTENANCE_TYPES,
  buildAssignPayload,
  buildCompleteMaintenancePayload,
  buildCreateAssetPayload,
  buildEditAssetPayload,
  buildPlanMaintenancePayload,
  buildReasonPayload,
  maintenanceStatusTone,
  type AssetMaintenance,
  type WorkAsset,
} from "../_lib/assets";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";
import { MomentField } from "./moment-field";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

export type NamedOption = { id: string; name: string };

export type AssetPending =
  | { kind: "create" }
  | {
      kind: "retire" | "assign" | "maintenance" | "return" | "transfer" | "history" | "edit";
      asset: WorkAsset;
    };

const CONDITION_OPTIONS = ASSET_CONDITIONS.map((value) => ({
  value,
  label: ASSET_CONDITION_LABELS[value],
}));

/**
 * Register, retire, assign and keep the maintenance history of an asset. The API
 * decides whether each is allowed; a refusal is shown as it arrives.
 */
export function AssetDialogs({
  canAssign,
  canEditCosts,
  canManage,
  locations,
  onClose,
  onDone,
  pending,
  people,
  teams,
}: {
  canAssign: boolean;
  canEditCosts: boolean;
  canManage: boolean;
  locations: NamedOption[];
  onClose: () => void;
  onDone: () => void;
  pending: AssetPending | null;
  people: PersonOption[];
  teams: NamedOption[];
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  switch (pending.kind) {
    case "create":
      return (
        <CreateDialog
          canEditCosts={canEditCosts}
          locations={locations}
          onClose={onClose}
          onDone={done}
        />
      );
    case "edit":
      return (
        <EditDialog
          asset={pending.asset}
          canEditCosts={canEditCosts}
          locations={locations}
          onClose={onClose}
          onDone={done}
        />
      );
    case "return":
      return <ReturnDialog asset={pending.asset} onClose={onClose} onDone={done} />;
    case "transfer":
      return (
        <TransferDialog
          asset={pending.asset}
          locations={locations}
          onClose={onClose}
          onDone={done}
          people={people}
          teams={teams}
        />
      );
    case "history":
      return <HistoryDialog asset={pending.asset} canAssign={canAssign} onClose={onClose} />;
    case "retire":
      return <RetireDialog asset={pending.asset} onClose={onClose} onDone={done} />;
    case "assign":
      return (
        <AssignDialog
          asset={pending.asset}
          locations={locations}
          onClose={onClose}
          onDone={done}
          people={people}
          teams={teams}
        />
      );
    case "maintenance":
      return (
        <MaintenanceDialog asset={pending.asset} canManage={canManage} onClose={onClose} />
      );
  }
}

function CreateDialog({
  canEditCosts,
  locations,
  onClose,
  onDone,
}: {
  canEditCosts: boolean;
  locations: NamedOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [locationId, setLocationId] = useState("");
  const [kind, setKind] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [condition, setCondition] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [warrantyExpiresOn, setWarrantyExpiresOn] = useState("");
  const [purchaseCost, setPurchaseCost] = useState("");
  const [currencyCode, setCurrencyCode] = useState("");
  const [supplier, setSupplier] = useState("");
  return (
    <ActionDialog
      confirmLabel="Register asset"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildCreateAssetPayload(
            {
              key,
              name,
              category,
              locationId,
              kind,
              serialNumber,
              condition,
              purchaseDate,
              warrantyExpiresOn,
              purchaseCost,
              currencyCode,
              supplier,
            },
            canEditCosts,
          ),
          (body) => workRequest("work-assets", "", { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Register asset"
    >
      <TextField label="Code" onChange={setKey} required value={key} />
      <TextField label="Name" onChange={setName} required value={name} />
      <SelectField
        label="Kind"
        onChange={setKind}
        options={[
          { value: "", label: "Not classified" },
          ...ASSET_KINDS.map((value) => ({ value, label: ASSET_KIND_LABELS[value] })),
        ]}
        value={kind}
      />
      <TextField label="Category" onChange={setCategory} value={category} />
      <TextField label="Serial number" onChange={setSerialNumber} value={serialNumber} />
      <SelectField
        label="Condition"
        onChange={setCondition}
        options={[{ value: "", label: "Not recorded" }, ...CONDITION_OPTIONS]}
        value={condition}
      />
      <SelectField
        label="Site"
        onChange={setLocationId}
        options={[
          { value: "", label: "No site" },
          ...locations.map((l) => ({ value: l.id, label: l.name })),
        ]}
        value={locationId}
      />
      <DateField label="Purchase date" onChange={setPurchaseDate} value={purchaseDate} />
      <DateField
        label="Warranty expires"
        onChange={setWarrantyExpiresOn}
        value={warrantyExpiresOn}
      />
      {canEditCosts ? (
        <>
          <TextField label="Purchase cost" onChange={setPurchaseCost} value={purchaseCost} />
          <TextField label="Currency code" onChange={setCurrencyCode} value={currencyCode} />
          <TextField label="Supplier" onChange={setSupplier} value={supplier} />
        </>
      ) : null}
    </ActionDialog>
  );
}

function EditDialog({
  asset,
  canEditCosts,
  locations,
  onClose,
  onDone,
}: {
  asset: WorkAsset;
  canEditCosts: boolean;
  locations: NamedOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(asset.name);
  const [category, setCategory] = useState(asset.category ?? "");
  const [locationId, setLocationId] = useState(asset.locationId ?? "");
  const [kind, setKind] = useState<string>(asset.kind ?? "");
  const [serialNumber, setSerialNumber] = useState(asset.serialNumber ?? "");
  const [condition, setCondition] = useState<string>(asset.condition ?? "");
  const [purchaseDate, setPurchaseDate] = useState((asset.purchaseDate ?? "").slice(0, 10));
  const [warrantyExpiresOn, setWarrantyExpiresOn] = useState((asset.warrantyExpiresOn ?? "").slice(0, 10));
  const [purchaseCost, setPurchaseCost] = useState(asset.purchaseCost ?? "");
  const [currencyCode, setCurrencyCode] = useState(asset.currencyCode ?? "");
  const [supplier, setSupplier] = useState(asset.supplier ?? "");
  return (
    <ActionDialog
      confirmLabel="Save"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildEditAssetPayload(
            asset,
            {
              name,
              category,
              locationId,
              kind,
              serialNumber,
              condition,
              purchaseDate,
              warrantyExpiresOn,
              purchaseCost: String(purchaseCost ?? ""),
              currencyCode,
              supplier,
            },
            canEditCosts,
          ),
          (body) => workRequest("work-assets", `/${asset.id}`, { method: "PATCH", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Edit: ${asset.name}`}
    >
      <TextField label="Name" onChange={setName} required value={name} />
      <SelectField
        label="Kind"
        onChange={setKind}
        options={[
          { value: "", label: "Not classified" },
          ...ASSET_KINDS.map((value) => ({ value, label: ASSET_KIND_LABELS[value] })),
        ]}
        value={kind}
      />
      <TextField label="Category" onChange={setCategory} value={category} />
      <TextField label="Serial number" onChange={setSerialNumber} value={serialNumber} />
      <SelectField
        label="Condition"
        onChange={setCondition}
        options={[{ value: "", label: "Not recorded" }, ...CONDITION_OPTIONS]}
        value={condition}
      />
      <SelectField
        label="Site"
        onChange={setLocationId}
        options={[
          { value: "", label: "No site" },
          ...locations.map((l) => ({ value: l.id, label: l.name })),
        ]}
        value={locationId}
      />
      <DateField label="Purchase date" onChange={setPurchaseDate} value={purchaseDate} />
      <DateField label="Warranty expires" onChange={setWarrantyExpiresOn} value={warrantyExpiresOn} />
      {canEditCosts ? (
        <>
          <TextField label="Purchase cost" onChange={setPurchaseCost} value={String(purchaseCost ?? "")} />
          <TextField label="Currency code" onChange={setCurrencyCode} value={currencyCode} />
          <TextField label="Supplier" onChange={setSupplier} value={supplier} />
        </>
      ) : null}
    </ActionDialog>
  );
}

function RetireDialog({
  asset,
  onClose,
  onDone,
}: {
  asset: WorkAsset;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Retire asset"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildReasonPayload(reason, "Say why it is being retired."),
          (body) =>
            workRequest("work-assets", `/${asset.id}/retire`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Retire asset: ${asset.name}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required rows={3} value={reason} />
    </ActionDialog>
  );
}

function AssignDialog({
  asset,
  locations,
  onClose,
  onDone,
  people,
  teams,
}: {
  asset: WorkAsset;
  locations: NamedOption[];
  onClose: () => void;
  onDone: () => void;
  people: PersonOption[];
  teams: NamedOption[];
}) {
  const [kind, setKind] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [condition, setCondition] = useState(asset.condition ?? "");
  const options =
    kind === "EMPLOYEE"
      ? personSelectOptions(people)
      : kind === "TEAM"
        ? teams.map((t) => ({ value: t.id, label: t.name }))
        : kind === "LOCATION"
          ? locations.map((l) => ({ value: l.id, label: l.name }))
          : [];
  return (
    <ActionDialog
      confirmLabel="Assign"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildAssignPayload({ assigneeKind: kind, assigneeId, startsAt, condition }),
          (body) =>
            workRequest("work-assets", `/${asset.id}/assignments`, {
              method: "POST",
              body,
            }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Assign asset: ${asset.name}`}
    >
      <SelectField
        label="Assign to"
        onChange={(value) => {
          setKind(value);
          setAssigneeId("");
        }}
        options={ASSIGNEE_KINDS.map((value) => ({
          value,
          label: ASSIGNEE_KIND_LABELS[value],
        }))}
        placeholder="Select a type"
        required
        value={kind}
      />
      <SelectField
        disabled={!kind}
        label="Assignee"
        onChange={setAssigneeId}
        options={options}
        placeholder="Select an assignee"
        required
        value={assigneeId}
      />
      <SelectField
        label="Condition handed over"
        onChange={setCondition}
        options={[{ value: "", label: "As recorded" }, ...CONDITION_OPTIONS]}
        value={condition}
      />
      <MomentField label="From" onChange={setStartsAt} value={startsAt} />
    </ActionDialog>
  );
}

function ReturnDialog({
  asset,
  onClose,
  onDone,
}: {
  asset: WorkAsset;
  onClose: () => void;
  onDone: () => void;
}) {
  const [condition, setCondition] = useState("");
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Record return"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildReturnPayload({
            condition,
            note,
            expectedAssignmentId: asset.currentAssignment?.id,
          }), (body) =>
          workRequest("work-assets", `/${asset.id}/return`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Return asset: ${asset.name}`}
    >
      <SelectField
        label="Condition returned"
        onChange={setCondition}
        options={CONDITION_OPTIONS}
        placeholder="Select a condition"
        required
        value={condition}
      />
      <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
    </ActionDialog>
  );
}

function TransferDialog({
  asset,
  locations,
  onClose,
  onDone,
  people,
  teams,
}: {
  asset: WorkAsset;
  locations: NamedOption[];
  onClose: () => void;
  onDone: () => void;
  people: PersonOption[];
  teams: NamedOption[];
}) {
  const [kind, setKind] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [condition, setCondition] = useState("");
  const [note, setNote] = useState("");
  const options =
    kind === "EMPLOYEE"
      ? personSelectOptions(people)
      : kind === "TEAM"
        ? teams.map((t) => ({ value: t.id, label: t.name }))
        : kind === "LOCATION"
          ? locations.map((l) => ({ value: l.id, label: l.name }))
          : [];
  return (
    <ActionDialog
      confirmLabel="Transfer"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildTransferPayload({
            assigneeKind: kind,
            assigneeId,
            condition,
            note,
            expectedAssignmentId: asset.currentAssignment?.id,
          }),
          (body) =>
            workRequest("work-assets", `/${asset.id}/transfer`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Transfer asset: ${asset.name}`}
    >
      <SelectField
        label="Transfer to"
        onChange={(value) => {
          setKind(value);
          setAssigneeId("");
        }}
        options={ASSIGNEE_KINDS.map((value) => ({
          value,
          label: ASSIGNEE_KIND_LABELS[value],
        }))}
        placeholder="Select a type"
        required
        value={kind}
      />
      <SelectField
        disabled={!kind}
        label="New holder"
        onChange={setAssigneeId}
        options={options}
        placeholder="Select a holder"
        required
        value={assigneeId}
      />
      <SelectField
        label="Condition leaving"
        onChange={setCondition}
        options={CONDITION_OPTIONS}
        placeholder="Select a condition"
        required
        value={condition}
      />
      <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
    </ActionDialog>
  );
}

/** The append-only holder history of one asset. */
function HistoryDialog({
  asset,
  canAssign,
  onClose,
}: {
  asset: WorkAsset;
  canAssign: boolean;
  onClose: () => void;
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<AssetAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<{ items: AssetAssignment[] }>(
        "work-assets",
        `/${asset.id}/assignments`,
      );
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [asset.id]);
  useEffect(() => {
    void load();
  }, [load]);
  void canAssign;
  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={`History: ${asset.name}`}
    >
      <div aria-busy={loading} className="grid gap-3">
        {error ? (
          <div className="grid gap-2" role="alert">
            <p className="text-sm text-danger">{error}</p>
            <div>
              <Button onClick={() => void load()} variant="secondary">
                Retry
              </Button>
            </div>
          </div>
        ) : null}
        {loading && !rows.length ? (
          <div
            aria-busy="true"
            aria-label="Loading history"
            className="h-20 animate-pulse rounded-xl bg-surface-strong"
            role="status"
          />
        ) : null}
        {!loading && !error && !rows.length ? (
          <EmptyState description="Who held this asset appears here." title="No history yet" />
        ) : null}
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li className="grid gap-1 rounded-xl border border-border p-3 text-sm" key={row.id}>
              <span className="font-medium">{assigneeLabel(row)}</span>
              <span>
                {`${formatDate(row.startsAt, formattingContext)} to ${
                  row.endsAt ? formatDate(row.endsAt, formattingContext) : "now"
                }`}
              </span>
              <div className="flex flex-wrap gap-2">
                {row.endReason ? (
                  <StatusPill tone="neutral">{ASSIGNMENT_END_LABELS[row.endReason]}</StatusPill>
                ) : (
                  <StatusPill tone="good">Current</StatusPill>
                )}
                {row.issuedCondition ? (
                  <span>{`Issued: ${ASSET_CONDITION_LABELS[row.issuedCondition]}`}</span>
                ) : null}
                {row.returnedCondition ? (
                  <span>{`Back: ${ASSET_CONDITION_LABELS[row.returnedCondition]}`}</span>
                ) : null}
              </div>
              {row.returnNote ? <span className="text-muted">{row.returnNote}</span> : null}
              {row.note ? <span className="text-muted">{row.note}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

type MaintenanceMode =
  | { kind: "list" }
  | { kind: "plan" }
  | { kind: "complete" | "void"; row: AssetMaintenance };

/** The maintenance history of one asset: plan, complete, or void. Nothing is deleted. */
function MaintenanceDialog({
  asset,
  canManage,
  onClose,
}: {
  asset: WorkAsset;
  canManage: boolean;
  onClose: () => void;
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<AssetMaintenance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<MaintenanceMode>({ kind: "list" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<{ items: AssetMaintenance[] }>(
        "work-assets",
        `/${asset.id}/maintenance`,
      );
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [asset.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = () => {
    setMode({ kind: "list" });
    void load();
  };

  if (mode.kind === "plan") {
    return <PlanDialog assetId={asset.id} onClose={() => setMode({ kind: "list" })} onDone={back} />;
  }
  if (mode.kind === "complete") {
    return (
      <CompleteDialog
        assetId={asset.id}
        onClose={() => setMode({ kind: "list" })}
        onDone={back}
        row={mode.row}
      />
    );
  }
  if (mode.kind === "void") {
    return (
      <VoidMaintenanceDialog
        assetId={asset.id}
        onClose={() => setMode({ kind: "list" })}
        onDone={back}
        row={mode.row}
      />
    );
  }

  return (
    <Dialog
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Close
          </Button>
          {canManage && asset.status === "ACTIVE" ? (
            <Button onClick={() => setMode({ kind: "plan" })}>Plan maintenance</Button>
          ) : null}
        </>
      }
      onClose={onClose}
      open
      title={`Maintenance: ${asset.name}`}
    >
      <div aria-busy={loading} className="grid gap-3">
        {error ? (
          <div className="grid gap-2" role="alert">
            <p className="text-sm text-danger">{error}</p>
            <div>
              <Button onClick={() => void load()} variant="secondary">
                Retry
              </Button>
            </div>
          </div>
        ) : null}
        {loading && !rows.length ? (
          <div
            aria-busy="true"
            aria-label="Loading maintenance"
            className="h-20 animate-pulse rounded-xl bg-surface-strong"
            role="status"
          />
        ) : null}
        {!loading && !error && !rows.length ? (
          <EmptyState description="Planned and performed maintenance appears here." title="No maintenance recorded" />
        ) : null}
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li className="grid gap-1 rounded-xl border border-border p-3 text-sm" key={row.id}>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone="neutral">{MAINTENANCE_TYPE_LABELS[row.type]}</StatusPill>
                <StatusPill tone={maintenanceStatusTone(row.status)}>
                  {row.status === "PLANNED" ? "Planned" : row.status === "COMPLETED" ? "Completed" : "Voided"}
                </StatusPill>
                <span>
                  {row.performedAt
                    ? formatDate(row.performedAt, formattingContext)
                    : row.plannedFor
                      ? formatDate(row.plannedFor, formattingContext)
                      : ""}
                </span>
              </div>
              {row.performedByName ? <span>{row.performedByName}</span> : null}
              {row.performedByHidden ? (
                <span className="text-muted">Performed by someone outside your reach</span>
              ) : null}
              {row.notes ? <span>{row.notes}</span> : null}
              {row.voidReason ? <span className="text-muted">{row.voidReason}</span> : null}
              {canManage && row.status !== "VOIDED" ? (
                <div className="flex flex-wrap gap-1.5">
                  {row.status === "PLANNED" ? (
                    <Button
                      aria-label={`Complete maintenance: ${MAINTENANCE_TYPE_LABELS[row.type]}`}
                      onClick={() => setMode({ kind: "complete", row })}
                      size="xs"
                      variant="primary"
                    >
                      Complete
                    </Button>
                  ) : null}
                  <Button
                    aria-label={`Void maintenance: ${MAINTENANCE_TYPE_LABELS[row.type]}`}
                    onClick={() => setMode({ kind: "void", row })}
                    size="xs"
                    variant="danger-soft"
                  >
                    Void
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

function PlanDialog({
  assetId,
  onClose,
  onDone,
}: {
  assetId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [type, setType] = useState("");
  const [plannedFor, setPlannedFor] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <ActionDialog
      confirmLabel="Plan maintenance"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildPlanMaintenancePayload({ type, plannedFor, notes }),
          (body) =>
            workRequest("work-assets", `/${assetId}/maintenance`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title="Plan maintenance"
    >
      <SelectField
        label="Kind"
        onChange={setType}
        options={MAINTENANCE_TYPES.map((value) => ({
          value,
          label: MAINTENANCE_TYPE_LABELS[value],
        }))}
        placeholder="Select a kind"
        required
        value={type}
      />
      <MomentField label="Planned for" onChange={setPlannedFor} required value={plannedFor} />
      <TextAreaField label="Notes" onChange={setNotes} rows={3} value={notes} />
    </ActionDialog>
  );
}

function CompleteDialog({
  assetId,
  onClose,
  onDone,
  row,
}: {
  assetId: string;
  onClose: () => void;
  onDone: () => void;
  row: AssetMaintenance;
}) {
  const [performedAt, setPerformedAt] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <ActionDialog
      confirmLabel="Complete"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildCompleteMaintenancePayload({ performedAt, notes }),
          (body) =>
            workRequest("work-assets", `/${assetId}/maintenance/${row.id}/complete`, {
              method: "POST",
              body,
            }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Complete maintenance: ${MAINTENANCE_TYPE_LABELS[row.type]}`}
    >
      <MomentField label="Performed" onChange={setPerformedAt} required value={performedAt} />
      <TextAreaField label="Notes" onChange={setNotes} rows={3} value={notes} />
    </ActionDialog>
  );
}

function VoidMaintenanceDialog({
  assetId,
  onClose,
  onDone,
  row,
}: {
  assetId: string;
  onClose: () => void;
  onDone: () => void;
  row: AssetMaintenance;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Void"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildReasonPayload(reason, "Say why it is being voided."),
          (body) =>
            workRequest("work-assets", `/${assetId}/maintenance/${row.id}/void`, {
              method: "POST",
              body,
            }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Void maintenance: ${MAINTENANCE_TYPE_LABELS[row.type]}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required rows={3} value={reason} />
    </ActionDialog>
  );
}
