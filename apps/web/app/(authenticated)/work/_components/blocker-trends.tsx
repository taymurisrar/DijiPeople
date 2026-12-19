"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField } from "@/app/components/ui/form-control";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  TREND_BUCKETS,
  TREND_BUCKET_LABELS,
  bucketLabel,
  buildTrendsQuery,
  causeClassLabel,
  causeClassTone,
  defaultTrendPeriod,
  orderedTrendCauses,
  resolutionLabel,
  trendsAreEmpty,
  validateTrendPeriod,
  type BlockerTrends,
  type TrendBreakdownRow,
  type TrendBucketKind,
  type TrendBucketRow,
} from "../_lib/blocker-accountability";
import {
  causeLabel,
  causeTone,
  categoryLabel,
  formatBlockedDuration,
  type BlockerCause,
} from "../_lib/blockers";
import { workRequest } from "../_lib/work-client";
import { SummaryTile } from "./summary-tile";

const BUCKET_OPTIONS = TREND_BUCKETS.map((value) => ({
  value,
  label: TREND_BUCKET_LABELS[value],
}));

function TrendTable<T>({
  columns,
  label,
  rows,
  getRowKey,
}: {
  columns: DataTableColumn<T>[];
  label: string;
  rows: T[];
  getRowKey: (row: T) => string;
}) {
  return (
    <section aria-label={label} className="grid min-w-0 gap-2">
      <h3 className="text-sm font-semibold text-foreground">{label}</h3>
      <DataTable
        columns={columns}
        enableSearch={false}
        getRowKey={getRowKey}
        pagination={{ page: 1, pageSize: 50, total: rows.length }}
        rows={rows}
      />
    </section>
  );
}

const countColumns = <T extends TrendBreakdownRow>(
  nameHeader: string,
  name: (row: T) => ReactNode,
): DataTableColumn<T>[] => [
  { key: "name", header: nameHeader, render: name },
  { key: "count", header: "Blockers raised", render: (row) => row.count },
  {
    key: "blocked",
    header: "Blocked time",
    render: (row) => formatBlockedDuration(row.blockedMinutes),
  },
];

/**
 * Accountability trends over the blockers the viewer can already see. The cause of a
 * delay is whatever a reviewer recorded: "Cause not determined" is a row of its own
 * and is never folded into another, and nothing here names a person. Blocked time is
 * shown beside the counts, never netted against effort.
 */
export function BlockerTrendsPanel({
  onDrill,
}: {
  onDrill: (ids: string[]) => void;
}) {
  const [period, setPeriod] = useState(() => defaultTrendPeriod());
  const [bucket, setBucket] = useState<TrendBucketKind>("WEEK");
  const [trends, setTrends] = useState<BlockerTrends | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (range: { from: string; to: string }, kind: TrendBucketKind) => {
      const problem = validateTrendPeriod(range);
      if (problem) {
        setError(problem);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        setTrends(
          await workRequest<BlockerTrends>(
            "work-blockers",
            `/trends?${buildTrendsQuery({ ...range, bucket: kind })}`,
          ),
        );
      } catch (e) {
        setTrends(null);
        setError(e instanceof Error ? e.message : "The request failed.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(defaultTrendPeriod(), "WEEK");
  }, [load]);

  const t = trends?.totals;
  const empty = trends ? trendsAreEmpty(trends) : false;

  const bucketColumns: DataTableColumn<TrendBucketRow>[] = [
    { key: "bucket", header: "Week or month starting", render: (row) => bucketLabel(row) },
    { key: "raised", header: "Raised", render: (row) => row.raised },
    { key: "resolved", header: "Resolved", render: (row) => row.resolved },
    { key: "cancelled", header: "Cancelled", render: (row) => row.cancelled },
    { key: "escalated", header: "Escalated", render: (row) => row.escalated },
    {
      key: "mean",
      header: "Mean resolution",
      render: (row) =>
        row.meanResolutionMinutes === null
          ? "Unavailable"
          : formatBlockedDuration(row.meanResolutionMinutes),
    },
    {
      key: "median",
      header: "Median resolution",
      render: (row) =>
        row.medianResolutionMinutes === null
          ? "Unavailable"
          : formatBlockedDuration(row.medianResolutionMinutes),
    },
    {
      key: "blocked",
      header: "Blocked time",
      render: (row) => formatBlockedDuration(row.blockedMinutes),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <DateField
          label="Trends period start"
          onChange={(from) => setPeriod((p) => ({ ...p, from }))}
          value={period.from}
        />
        <DateField
          label="Trends period end"
          onChange={(to) => setPeriod((p) => ({ ...p, to }))}
          value={period.to}
        />
        <SegmentedControl
          label="Group by"
          onChange={setBucket}
          options={BUCKET_OPTIONS}
          value={bucket}
        />
        <Button
          loading={loading}
          onClick={() => void load(period, bucket)}
          variant="secondary"
        >
          Show trends
        </Button>
      </div>

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load(period, bucket)} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {loading && !trends ? (
        <div
          aria-busy="true"
          aria-label="Loading trends"
          className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
          role="status"
        />
      ) : null}

      {trends && t && empty ? (
        <EmptyState
          description="No blockers were raised, resolved or open in this period."
          title="Unavailable"
        />
      ) : null}

      {trends && t && !empty ? (
        <div aria-busy={loading} className="grid min-w-0 gap-6">
          {trends.truncated ? (
            <p className="text-sm text-muted" role="status">
              There are more blockers than can be reported exactly; figures cover the first part.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryTile label="Raised in period" value={t.raised} />
            <SummaryTile label="Resolved in period" value={t.resolved} />
            <SummaryTile label="Still open" value={t.open} />
            <SummaryTile label="Cancelled" value={t.cancelled} />
            <SummaryTile label="Escalated" value={t.escalated} />
            <SummaryTile
              label="Mean resolution time"
              value={resolutionLabel(t.meanResolutionMinutes)}
            />
            <SummaryTile
              label="Median resolution time"
              value={resolutionLabel(t.medianResolutionMinutes)}
            />
            <SummaryTile
              label="Blocked time (beside effort)"
              value={formatBlockedDuration(t.blockedMinutes)}
            />
          </div>

          <TrendTable
            columns={bucketColumns}
            getRowKey={(row) => row.start}
            label="Blockers by period"
            rows={trends.buckets}
          />

          <TrendTable
            columns={countColumns<TrendBreakdownRow<BlockerCause>>("Cause", (row) => (
              <StatusPill tone={causeTone(row.key)}>{causeLabel(row.key)}</StatusPill>
            ))}
            getRowKey={(row) => row.key}
            label="Blockers by cause"
            rows={orderedTrendCauses(t.byCause)}
          />

          <TrendTable
            columns={countColumns<TrendBreakdownRow>("Who could act", (row) => (
              <StatusPill tone={causeClassTone(row.key)}>
                {causeClassLabel(row.key)}
              </StatusPill>
            ))}
            getRowKey={(row) => row.key}
            label="Controllable, external or management, and not determined"
            rows={t.byCauseClass}
          />

          <TrendTable
            columns={countColumns<TrendBreakdownRow>("Category", (row) =>
              categoryLabel(row.key),
            )}
            getRowKey={(row) => row.key}
            label="Blockers by category"
            rows={t.byCategory}
          />

          <section aria-label="Repeat blockers" className="grid gap-3">
            <h3 className="text-sm font-semibold text-foreground">Repeat blockers</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <SummaryTile label="Repeat blockers" value={trends.repeat.count} />
              <SummaryTile label="Same work item" value={trends.repeat.sameWorkItem} />
              <SummaryTile
                label="Same category, same team"
                value={trends.repeat.sameCategorySameTeam}
              />
            </div>
            <div>
              <Button
                disabled={trends.repeat.ids.length === 0}
                onClick={() => onDrill(trends.repeat.ids)}
                variant="outline"
              >
                Show repeat blockers
              </Button>
            </div>
            {trends.repeat.idsTruncated ? (
              <p className="text-sm text-muted" role="status">
                {`Showing the first ${trends.repeat.ids.length} of ${trends.repeat.count} repeat blockers.`}
              </p>
            ) : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}
