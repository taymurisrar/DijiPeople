"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, DateField, SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  BLOCKER_CAUSE_LABELS,
  causeLabel,
  causeTone,
  defaultBlockerPeriod,
  formatBlockedDuration,
} from "../_lib/blockers";
import {
  DOWNTIME_NOTE,
  DOWNTIME_REVIEW_LABELS,
  DOWNTIME_REVIEW_STATUSES,
  DOWNTIME_STATUSES,
  buildDowntimeQuery,
  buildDowntimeSummaryQuery,
  downtimeStatusTone,
  isActiveEvent,
  isPendingReview,
  kindLabel,
  reviewLabel,
  reviewTone,
  type DowntimeEvent,
  type DowntimePage,
  type DowntimeReviewStatus,
  type DowntimeStatus,
  type DowntimeSummary,
} from "../_lib/downtime";
import type { PersonOption } from "../_lib/people";
import { validateWorkloadPeriod } from "../_lib/project-work";
import { workRequest } from "../_lib/work-client";
import {
  DowntimeDialogs,
  type AssetOption,
  type DowntimePending,
  type ScheduleOption,
} from "./downtime-dialogs";
import { SummaryTile } from "./summary-tile";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

type Filters = {
  status: DowntimeStatus | "";
  ongoing: boolean;
  reviewStatus: DowntimeReviewStatus | "";
};

const REVIEW_OPTIONS = [
  { value: "", label: "All reviews" },
  ...DOWNTIME_REVIEW_STATUSES.map((value) => ({
    value,
    label: DOWNTIME_REVIEW_LABELS[value],
  })),
];

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...DOWNTIME_STATUSES.map((value) => ({
    value,
    label: value === "ACTIVE" ? "Active" : "Voided",
  })),
];

/**
 * Equipment and asset outages across the people the viewer reaches. The API decides
 * what is in reach and whether each action is allowed. An outage is reported beside
 * effort and never subtracted from it, and a cause no reviewer has judged is shown
 * as not determined, never guessed.
 */
export function DowntimeManager({
  assets,
  canManage,
  canReport = false,
  initialPage,
  mineOnly = false,
  people,
  schedules,
}: {
  assets: AssetOption[];
  canManage: boolean;
  canReport?: boolean;
  initialPage: DowntimePage;
  /** Only the caller's own reports: no team list, no summary. */
  mineOnly?: boolean;
  people: PersonOption[];
  schedules: ScheduleOption[];
}) {
  const formattingContext = useFormattingContext();
  const [filters, setFilters] = useState<Filters>({
    status: mineOnly ? "" : "ACTIVE",
    ongoing: false,
    reviewStatus: "",
  });
  const [rows, setRows] = useState<DowntimeEvent[]>(initialPage.items ?? []);
  const [total, setTotal] = useState(initialPage.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<DowntimePending | null>(null);
  const [causeRefused, setCauseRefused] = useState<ReadonlySet<string>>(() => new Set());
  const [period, setPeriod] = useState(() => defaultBlockerPeriod());
  const [summary, setSummary] = useState<DowntimeSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const fetchPage = useCallback(async (next: Filters, skip: number) => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<DowntimePage>(
        "work-downtime",
        `${mineOnly ? "/mine" : ""}?${buildDowntimeQuery({ ...next, skip })}`,
      );
      setRows((current) => (skip ? [...current, ...page.items] : page.items));
      setTotal(page.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [mineOnly]);

  const loadSummary = useCallback(async (range: { from: string; to: string }) => {
    const problem = validateWorkloadPeriod(range);
    if (problem) {
      setSummaryError(problem);
      return;
    }
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      setSummary(
        await workRequest<DowntimeSummary>(
          "work-downtime",
          `/summary?${buildDowntimeSummaryQuery(range)}`,
        ),
      );
    } catch (e) {
      setSummary(null);
      setSummaryError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!mineOnly) void loadSummary(defaultBlockerPeriod());
  }, [loadSummary, mineOnly]);

  const change = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    void fetchPage(next, 0);
  };
  const refresh = () => {
    void fetchPage(filters, 0);
    if (!mineOnly) void loadSummary(period);
  };

  const columns: DataTableColumn<DowntimeEvent>[] = [
    {
      key: "asset",
      header: "Asset",
      sortable: true,
      sortAccessor: (row) => row.assetName,
      searchAccessor: (row) => `${row.assetName} ${row.assetCode ?? ""} ${row.reason}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.assetName}</span>
          {row.assetCode ? <span className="text-xs text-muted">{row.assetCode}</span> : null}
          <span className="text-sm text-foreground">{row.reason}</span>
        </div>
      ),
    },
    {
      key: "kind",
      header: "Kind and cause",
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill tone="neutral">{kindLabel(row.kind)}</StatusPill>
          <StatusPill tone={causeTone(row.cause)}>{causeLabel(row.cause)}</StatusPill>
          {row.status === "VOIDED" ? <StatusPill tone="muted">Voided</StatusPill> : null}
        </div>
      ),
    },
    {
      key: "review",
      header: "Review",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <StatusPill tone={reviewTone(row.reviewStatus)}>{reviewLabel(row.reviewStatus)}</StatusPill>
          {row.reviewNote ? <span className="text-muted">{row.reviewNote}</span> : null}
        </div>
      ),
    },
    {
      key: "when",
      header: "When",
      sortable: true,
      sortAccessor: (row) => row.startsAt,
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{`${formatDate(row.startsAt, formattingContext)}${row.endsAt ? ` to ${formatDate(row.endsAt, formattingContext)}` : ""}`}</span>
          <StatusPill tone={downtimeStatusTone(row)}>
            {row.ongoing ? "Ongoing" : formatBlockedDuration(row.durationMinutes)}
          </StatusPill>
        </div>
      ),
    },
    {
      key: "schedule",
      header: "Schedule",
      render: (row) => row.scheduleName ?? <span className="text-muted">No schedule</span>,
    },
    {
      key: "people",
      header: "People stopped",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{row.affected.map((a) => a.name).join(", ") || "None in your reach"}</span>
          {row.affectedHidden ? (
            <span className="text-xs text-muted">{`${row.affectedHidden} more outside your reach`}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        canManage && isPendingReview(row) ? (
          <div className="flex flex-wrap gap-1.5">
            <Button
              aria-label={`Confirm downtime report: ${row.assetName}`}
              disabled={loading}
              onClick={() => setPending({ kind: "confirm", event: row })}
              size="xs"
              variant="primary"
            >
              Confirm
            </Button>
            <Button
              aria-label={`Reject downtime report: ${row.assetName}`}
              disabled={loading}
              onClick={() => setPending({ kind: "reject", event: row })}
              size="xs"
              variant="outline"
            >
              Reject
            </Button>
            <Button
              aria-label={`Void outage: ${row.assetName}`}
              disabled={loading}
              onClick={() => setPending({ kind: "void", event: row })}
              size="xs"
              variant="danger-soft"
            >
              Void
            </Button>
          </div>
        ) : canManage && isActiveEvent(row) ? (
          <div className="flex flex-wrap gap-1.5">
            {row.ongoing ? (
              <Button
                aria-label={`Close outage: ${row.assetName}`}
                disabled={loading}
                onClick={() => setPending({ kind: "close", event: row })}
                size="xs"
                variant="primary"
              >
                Close
              </Button>
            ) : null}
            {causeRefused.has(row.id) ? null : (
              <Button
                aria-label={`Set outage cause: ${row.assetName}`}
                disabled={loading}
                onClick={() => setPending({ kind: "cause", event: row })}
                size="xs"
                variant="outline"
              >
                Set cause
              </Button>
            )}
            <Button
              aria-label={`Void outage: ${row.assetName}`}
              disabled={loading}
              onClick={() => setPending({ kind: "void", event: row })}
              size="xs"
              variant="danger-soft"
            >
              Void
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {mineOnly ? null : (
      <section aria-label="Outage summary" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <DateField
            label="Summary period start"
            onChange={(from) => setPeriod((p) => ({ ...p, from }))}
            value={period.from}
          />
          <DateField
            label="Summary period end"
            onChange={(to) => setPeriod((p) => ({ ...p, to }))}
            value={period.to}
          />
          <Button loading={summaryLoading} onClick={() => void loadSummary(period)} variant="secondary">
            Show summary
          </Button>
        </div>
        {summaryError ? (
          <p className="text-sm text-danger" role="alert">
            {summaryError}
          </p>
        ) : null}
        {summary ? (
          <div aria-busy={summaryLoading} className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <SummaryTile label="Outages in period" value={summary.events} />
              <SummaryTile label="Outage time" value={formatBlockedDuration(summary.totalMinutes)} />
            </div>
            {summary.truncated ? (
              <p className="text-sm text-muted" role="status">
                There are more outages than can be summarised exactly; figures cover the first part.
              </p>
            ) : null}
            <ul aria-label="Outage time by cause" className="grid gap-2">
              {summary.byCause.map((row) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"
                  key={row.cause}
                >
                  <StatusPill tone={causeTone(row.cause)}>
                    {BLOCKER_CAUSE_LABELS[row.cause] ?? row.cause}
                  </StatusPill>
                  <span className="text-foreground">
                    {`${formatBlockedDuration(row.minutes)}, ${row.events} outage${row.events === 1 ? "" : "s"}`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted">{DOWNTIME_NOTE}</p>
          </div>
        ) : summaryLoading ? (
          <div
            aria-busy="true"
            aria-label="Loading outage summary"
            className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
            role="status"
          />
        ) : null}
      </section>
      )}

      <section aria-label="Outages list" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end gap-4">
          {mineOnly ? null : (
            <>
              <SelectField
                label="Status"
                onChange={(value) => change({ status: value as DowntimeStatus | "" })}
                options={STATUS_OPTIONS}
                value={filters.status}
              />
              <CheckboxField
                checked={filters.ongoing}
                label="Ongoing"
                onChange={(ongoing) => change({ ongoing })}
              />
            </>
          )}
          <SelectField
            label="Review"
            onChange={(value) => change({ reviewStatus: value as DowntimeReviewStatus | "" })}
            options={REVIEW_OPTIONS}
            value={filters.reviewStatus}
          />
          {canReport ? (
            <Button onClick={() => setPending({ kind: "report" })} variant="secondary">
              Report downtime
            </Button>
          ) : null}
          {canManage ? (
            <Button onClick={() => setPending({ kind: "record" })} variant="primary">
              Record outage
            </Button>
          ) : null}
        </div>

        {error ? (
          <div className="grid gap-3" role="alert">
            <p className="text-sm text-danger">{error}</p>
            <div>
              <Button onClick={() => void fetchPage(filters, 0)} variant="secondary">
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
                description={
                  mineOnly
                    ? "Downtime you report appears here."
                    : "Outages recorded for people you reach appear here."
                }
                title="No outages to show"
              />
            }
            entityLogicalName="work-downtime"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 10, total: rows.length }}
            rows={rows}
            searchPlaceholder="Search outages"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted" role="status">
            {`Showing ${rows.length} of ${total} outages`}
          </p>
          {rows.length < total ? (
            <Button loading={loading} onClick={() => void fetchPage(filters, rows.length)} variant="secondary">
              Load more outages
            </Button>
          ) : null}
        </div>
      </section>

      <DowntimeDialogs
        assets={assets}
        onCauseRefused={(id) => setCauseRefused((current) => new Set(current).add(id))}
        onClose={() => setPending(null)}
        onDone={refresh}
        pending={pending}
        people={people}
        schedules={schedules}
      />
    </div>
  );
}
