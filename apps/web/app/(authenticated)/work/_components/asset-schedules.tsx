"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  DateField,
  NumberField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { tenantToday } from "@/app/components/filters/period";
import { formatDate } from "@/lib/formatting-context";
import {
  MAINTENANCE_TYPE_LABELS,
  MAINTENANCE_TYPE_OPTIONS,
  buildScheduleEditPayload,
  buildSchedulePayload,
  type MaintenanceSchedule,
  type MaintenanceSchedulePage,
  type MaintenanceType,
} from "../_lib/asset-care";
import type { AssetPage } from "../_lib/assets";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

type Pending =
  | { kind: "create" }
  | { kind: "edit"; schedule: MaintenanceSchedule };

/**
 * Recurring maintenance plans for the equipment register. Planning turns a due date into an
 * ordinary planned maintenance record and tells the asset's keepers once; a plan is switched
 * off, never deleted.
 */
export function AssetSchedules({ initial }: { initial: MaintenanceSchedulePage }) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<MaintenanceSchedule[]>(initial.items ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [ran, setRan] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<MaintenanceSchedulePage>("work-asset-schedules", "?take=100");
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const toggle = async (schedule: MaintenanceSchedule) => {
    setLoading(true);
    setError(null);
    try {
      await workRequest("work-asset-schedules", `/${schedule.id}`, {
        method: "PATCH",
        body: { expectedVersion: schedule.version, isActive: !schedule.isActive },
      });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      setLoading(false);
    }
  };

  const runNow = async () => {
    setLoading(true);
    setError(null);
    setRan(null);
    try {
      const result = await workRequest<{ planned: number }>("work-asset-schedules", "/run", {
        method: "POST",
        body: {},
      });
      setRan(result.planned === 1 ? "1 maintenance planned." : `${result.planned} maintenance planned.`);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      setLoading(false);
    }
  };

  const columns: DataTableColumn<MaintenanceSchedule>[] = [
    {
      key: "plan",
      header: "Plan",
      sortable: true,
      sortAccessor: (row) => row.title,
      searchAccessor: (row) => `${row.title} ${row.asset.key} ${row.asset.name}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.title}</span>
          <span className="text-xs text-muted">{`${row.asset.name} (${row.asset.key})`}</span>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (row) => MAINTENANCE_TYPE_LABELS[row.type],
    },
    {
      key: "every",
      header: "Repeats",
      render: (row) => `Every ${row.intervalDays} days`,
    },
    {
      key: "next",
      header: "Next due",
      sortable: true,
      sortAccessor: (row) => row.nextDueOn,
      render: (row) => formatDate(row.nextDueOn, formattingContext),
    },
    {
      key: "state",
      header: "Status",
      render: (row) => (
        <StatusPill tone={row.isActive ? "good" : "muted"}>{row.isActive ? "Active" : "Switched off"}</StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <Button
            aria-label={`Edit: ${row.title}`}
            onClick={() => setPending({ kind: "edit", schedule: row })}
            size="xs"
            variant="outline"
          >
            Edit
          </Button>
          <Button
            aria-label={`${row.isActive ? "Switch off" : "Switch on"}: ${row.title}`}
            disabled={loading}
            onClick={() => void toggle(row)}
            size="xs"
            variant="outline"
          >
            {row.isActive ? "Switch off" : "Switch on"}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setPending({ kind: "create" })} variant="primary">
          New plan
        </Button>
        <Button disabled={loading} onClick={() => void runNow()} variant="secondary">
          Plan due maintenance
        </Button>
        {ran ? (
          <p className="text-sm text-muted" role="status">
            {ran}
          </p>
        ) : null}
      </div>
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
              description="Add a plan to have maintenance planned and its keepers reminded."
              title="No maintenance plans"
            />
          }
          entityLogicalName="asset-schedules"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search plans"
        />
      </div>
      {pending?.kind === "create" ? (
        <PlanDialog
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await reload();
          }}
        />
      ) : null}
      {pending?.kind === "edit" ? (
        <EditDialog
          schedule={pending.schedule}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await reload();
          }}
        />
      ) : null}
    </div>
  );
}

function PlanDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const today = tenantToday({ timezone: useFormattingContext()?.timezone });
  const [assets, setAssets] = useState<Array<{ value: string; label: string }> | null>(null);
  const [assetId, setAssetId] = useState("");
  const [type, setType] = useState<MaintenanceType>("PREVENTIVE");
  const [title, setTitle] = useState("");
  const [interval, setIntervalDays] = useState<number | null>(30);
  const [firstDueOn, setFirstDueOn] = useState("");
  const [lead, setLead] = useState<number | null>(7);

  // Loaded once when the dialog opens; the API still checks the chosen asset.
  useEffect(() => {
    let live = true;
    workRequest<AssetPage>("work-assets", "?status=ACTIVE&take=100").then(
      (page) => {
        if (live) setAssets(page.items.map((a) => ({ value: a.id, label: `${a.name} (${a.key})` })));
      },
      () => {
        if (live) setAssets([]);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <ActionDialog
      confirmLabel="Add plan"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildSchedulePayload({
            assetId,
            type,
            title,
            intervalDays: interval,
            firstDueOn,
            leadDays: lead,
            today,
          }),
          (body) => workRequest("work-asset-schedules", "", { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title="New maintenance plan"
    >
      <SelectField
        label="Asset"
        onChange={setAssetId}
        options={[{ value: "", label: "Choose an asset" }, ...(assets ?? [])]}
        value={assetId}
      />
      <SelectField
        label="Type"
        onChange={(v) => setType(v as MaintenanceType)}
        options={MAINTENANCE_TYPE_OPTIONS}
        value={type}
      />
      <TextField label="Plan name" onChange={setTitle} required value={title} />
      <NumberField label="Repeat every (days)" min={1} max={3650} onChange={setIntervalDays} required value={interval} />
      <DateField label="First due" min={today} onChange={setFirstDueOn} required value={firstDueOn} />
      <NumberField label="Plan ahead (days)" min={0} max={90} onChange={setLead} value={lead} />
    </ActionDialog>
  );
}

function EditDialog({
  schedule,
  onClose,
  onDone,
}: {
  schedule: MaintenanceSchedule;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [title, setTitle] = useState(schedule.title);
  const [interval, setIntervalDays] = useState<number | null>(schedule.intervalDays);
  const [lead, setLead] = useState<number | null>(schedule.leadDays);
  return (
    <ActionDialog
      confirmLabel="Save"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildScheduleEditPayload(schedule, { title, intervalDays: interval, leadDays: lead }),
          (body) =>
            workRequest("work-asset-schedules", `/${schedule.id}`, { method: "PATCH", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={`Edit: ${schedule.title}`}
    >
      <TextField label="Plan name" onChange={setTitle} required value={title} />
      <NumberField label="Repeat every (days)" min={1} max={3650} onChange={setIntervalDays} required value={interval} />
      <NumberField label="Plan ahead (days)" min={0} max={90} onChange={setLead} value={lead} />
    </ActionDialog>
  );
}
