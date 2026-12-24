"use client";

import { useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate, formatDateTime } from "@/lib/formatting-context";
import { formatMinutes } from "../_lib/project-work";
import {
  OVERLAP_DECISION_LABELS,
  SOURCE_KIND_LABELS,
  VERIFICATION_STATE_LABELS,
  overlapTone,
  percentLabel,
  unavailableReasonLabel,
  type SourceRow,
  type UtilizationSources,
} from "../_lib/utilization";
import { SummaryTile } from "./summary-tile";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * Every row behind one person's figures, so each number reconciles to source. The
 * overlap decision is stated in words on every row: a row that lost minutes to
 * another source says so, and evidence that is not recognised says that too.
 */
export function UtilizationSourcesDialog({
  employeeId,
  name,
  onClose,
  query,
}: {
  employeeId: string;
  name: string;
  onClose: () => void;
  query: string;
}) {
  const formattingContext = useFormattingContext();
  const [data, setData] = useState<UtilizationSources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // The caller remounts this dialog (key) for a different person or period, so
    // it always starts loading with no data and no error.
    let cancelled = false;
    workRequest<UtilizationSources>(
      "work-utilization",
      `/${encodeURIComponent(employeeId)}/sources?${query}`,
    )
      .then((response) => {
        if (!cancelled) setData(response);
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setError(e instanceof Error ? e.message : "The request failed.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId, query]);

  const columns: DataTableColumn<SourceRow>[] = [
    {
      key: "kind",
      header: "Source",
      sortable: true,
      sortAccessor: (row) => row.kind,
      searchAccessor: (row) => `${SOURCE_KIND_LABELS[row.kind]} ${row.label ?? ""}`,
      render: (row) => (
        <div>
          <p className="font-medium text-foreground">
            {SOURCE_KIND_LABELS[row.kind]}
          </p>
          {row.label ? <p className="text-xs text-muted">{row.label}</p> : null}
          {row.billable ? <StatusPill tone="info">Billable</StatusPill> : null}
        </div>
      ),
    },
    {
      key: "when",
      header: "When",
      sortable: true,
      sortAccessor: (row) => row.startsAt ?? row.date,
      render: (row) =>
        row.startsAt ? (
          <span>
            {formatDateTime(row.startsAt, formattingContext)}
            {row.endsAt ? ` to ${formatDateTime(row.endsAt, formattingContext)}` : " (open)"}
          </span>
        ) : (
          <span>{formatDate(row.date, formattingContext)}</span>
        ),
    },
    {
      key: "verification",
      header: "State",
      render: (row) => (
        <StatusPill tone="neutral">
          {VERIFICATION_STATE_LABELS[row.verification] ?? row.verification}
        </StatusPill>
      ),
    },
    {
      key: "minutes",
      header: "Minutes",
      sortable: true,
      sortAccessor: (row) => row.minutes,
      render: (row) => (
        <span data-testid="source-minutes">{formatMinutes(row.minutes)}</span>
      ),
    },
    {
      key: "counted",
      header: "Counted",
      sortable: true,
      sortAccessor: (row) => row.countedMinutes,
      render: (row) => (
        <span data-testid="source-counted">
          {formatMinutes(row.countedMinutes)}
        </span>
      ),
    },
    {
      key: "decision",
      header: "Overlap decision",
      render: (row) => (
        <StatusPill tone={overlapTone(row.overlapDecision)}>
          {OVERLAP_DECISION_LABELS[row.overlapDecision] ?? row.overlapDecision}
        </StatusPill>
      ),
    },
  ];

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      size="xl"
      title={`Sources for ${name}`}
    >
      <div className="grid min-w-0 gap-4">
        {loading ? (
          <div
            aria-busy="true"
            aria-label="Loading sources"
            className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
            role="status"
          />
        ) : null}
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryTile
                label="Recognised"
                value={formatMinutes(data.figures.recognisedMinutes)}
              />
              <SummaryTile
                label="Capacity"
                value={formatMinutes(data.figures.capacityMinutes)}
              />
              <SummaryTile
                label="Blocked"
                value={formatMinutes(data.figures.blockedMinutes)}
              />
              <SummaryTile
                label="Utilization"
                value={percentLabel(data.figures.utilizationPercent)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryTile
                label="Overtime"
                value={formatMinutes(data.figures.overtime.overtimeMinutes)}
              />
              <SummaryTile
                label="Overtime of capacity"
                value={
                  data.figures.overtime.overtimePercentOfCapacity === null
                    ? `Unavailable: ${unavailableReasonLabel(data.figures.overtime.unavailableReason) ?? "No denominator"}`
                    : percentLabel(data.figures.overtime.overtimePercentOfCapacity)
                }
              />
              <SummaryTile
                label="Billable"
                value={formatMinutes(data.figures.billable.billableMinutes)}
              />
              <SummaryTile
                label="Billable share"
                value={percentLabel(data.figures.billable.billablePercent)}
              />
            </div>
            {Object.entries(data.figures.overtime.byDay).length ? (
              <ul aria-label="Overtime by day" className="grid gap-1 text-sm">
                {Object.entries(data.figures.overtime.byDay).map(([day, o]) => (
                  <li key={day}>
                    {`${formatDate(day, formattingContext)}: ${formatMinutes(o.overtimeMinutes)} (${formatMinutes(o.recognisedMinutes)} recognised, ${formatMinutes(o.capacityMinutes)} capacity, ${o.kind === "OFF_SCHEDULE" ? "not a scheduled day" : "past the scheduled day"})`}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-sm text-foreground" role="status">
              {data.reconciles
                ? "Counted minutes add up to the recognised figure."
                : "Counted minutes do not add up to the recognised figure."}
            </p>
            <DataTable
              columns={columns}
              emptyState={
                <EmptyState
                  description="No time or evidence was recorded for this person in the period."
                  title="No sources"
                />
              }
              entityLogicalName="work-utilization-sources"
              getRowKey={(row) => `${row.kind}-${row.id}`}
              pagination={{ page: 1, pageSize: 10, total: data.rows.length }}
              rows={data.rows}
              searchPlaceholder="Search sources"
            />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
