"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import { todayInputValue, type TeamOption } from "../_lib/duties";
import {
  buildOpenShiftBody,
  minutesLabel,
  openShiftLabel,
  openShiftTone,
  shiftOptionLabel,
  type OpenShift,
  type ShiftOption,
} from "../_lib/roster";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * The open shifts board: shifts nobody holds yet. Anyone in the shift's team claims
 * one; of two people claiming at once exactly one wins and the other is told so by
 * the API's own message. A manager opens a shift for a team or withdraws one.
 */
export function OpenShiftsPanel({
  canManage,
  onChanged,
  refreshKey,
  shifts,
  teams,
}: {
  canManage: boolean;
  onChanged: () => void;
  refreshKey: number;
  shifts: ShiftOption[];
  teams: TeamOption[];
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<OpenShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await workRequest<{ items: OpenShift[] }>(
        "work-open-shifts",
        "?status=OPEN",
      );
      setRows(body.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const act = async (row: OpenShift, action: "claim" | "cancel") => {
    setBusy(true);
    setActionError(null);
    try {
      await workRequest("work-open-shifts", `/${row.id}/${action}`, {
        method: "POST",
      });
      onChanged();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
      await load();
    }
  };

  const columns: DataTableColumn<OpenShift>[] = [
    {
      key: "date",
      header: "Date",
      sortable: true,
      sortAccessor: (row) => row.forDate,
      render: (row) => formatDate(row.forDate, formattingContext),
    },
    {
      key: "shift",
      header: "Shift",
      searchAccessor: (row) => `${row.shiftCode} ${row.shiftName}`,
      render: (row) =>
        `${row.shiftCode ?? "Shift"} ${row.startTime ?? ""}-${row.endTime ?? ""} (${minutesLabel(row.minutes)})`,
    },
    {
      key: "team",
      header: "Team",
      render: (row) => row.teamName ?? "Anyone",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusPill tone={openShiftTone(row.status)}>
          {openShiftLabel(row.status)}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <span className="flex gap-2">
          <Button
            aria-label={`Claim ${row.shiftCode ?? "shift"} on ${row.forDate}`}
            disabled={busy}
            onClick={() => void act(row, "claim")}
            size="xs"
          >
            Claim
          </Button>
          {canManage ? (
            <Button
              aria-label={`Withdraw ${row.shiftCode ?? "shift"} on ${row.forDate}`}
              disabled={busy}
              onClick={() => void act(row, "cancel")}
              size="xs"
              variant="outline"
            >
              Withdraw
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <section
      aria-label="Open shifts"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      {canManage ? (
        <div>
          <Button onClick={() => setCreating(true)}>Open a shift</Button>
        </div>
      ) : null}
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
      {actionError ? (
        <p className="text-sm text-danger" role="alert">
          {actionError}
        </p>
      ) : null}
      <div aria-busy={loading}>
        {loading && rows.length === 0 ? (
          <div className="h-32 animate-pulse rounded-[18px] bg-surface-strong" />
        ) : (
          <DataTable
            columns={columns}
            emptyState={
              <EmptyState
                description="No open shifts."
                title="Nothing to claim"
              />
            }
            entityLogicalName="work-open-shifts"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 200, total: rows.length }}
            rows={rows}
            searchPlaceholder="Search open shifts"
          />
        )}
      </div>
      {creating ? (
        <OpenShiftDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            onChanged();
            void load();
          }}
          shifts={shifts}
          teams={teams}
        />
      ) : null}
    </section>
  );
}

function OpenShiftDialog({
  onClose,
  onDone,
  shifts,
  teams,
}: {
  onClose: () => void;
  onDone: () => void;
  shifts: ShiftOption[];
  teams: TeamOption[];
}) {
  const [forDate, setForDate] = useState(todayInputValue());
  const [shiftTemplateId, setShiftTemplateId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const built = buildOpenShiftBody({ forDate, shiftTemplateId, teamId });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("work-open-shifts", "", {
        method: "POST",
        body: built.body,
      });
      onDone();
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
            Open shift
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Open a shift"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <DateField label="Date" onChange={setForDate} required value={forDate} />
        <SelectField
          label="Shift"
          onChange={setShiftTemplateId}
          options={shifts.map((s) => ({ value: s.id, label: shiftOptionLabel(s) }))}
          required
          value={shiftTemplateId}
        />
        <SelectField
          label="Team"
          onChange={setTeamId}
          options={[
            { value: "", label: "Anyone" },
            ...teams.map((t) => ({ value: t.id, label: t.name })),
          ]}
          value={teamId}
        />
      </div>
    </Dialog>
  );
}
