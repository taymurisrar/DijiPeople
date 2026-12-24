"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import { defaultBlockerPeriod } from "../_lib/blockers";
import { validateWorkloadPeriod } from "../_lib/project-work";
import {
  GROUP_OPTIONS,
  OUTCOME_LABELS,
  STATUS_LABELS,
  buildMetricsQuery,
  buildReviewsQuery,
  outcomeTone,
  rateDetail,
  rateValue,
  type DefectCategory,
  type QualityMetrics,
  type QualityPlan,
  type QualityReview,
  type ReviewStatus,
  type ReviewsPage,
} from "../_lib/quality";
import { workRequest } from "../_lib/work-client";
import { QualityDialogs, type QualityPending } from "./quality-dialogs";
import { SummaryTile } from "./summary-tile";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...(Object.keys(STATUS_LABELS) as ReviewStatus[]).map((value) => ({
    value,
    label: STATUS_LABELS[value],
  })),
];

/**
 * Quality over the samples of finished work. Every rate stands on reviewed samples and
 * says so; with none it reads Unavailable and gives the reason. There is no overall
 * score. The API decides whose reviews are visible and who may review or draw.
 */
export function QualityManager({
  canManage,
  canReview,
  categories,
  initialReviews,
  plans,
}: {
  canManage: boolean;
  canReview: boolean;
  categories: DefectCategory[];
  initialReviews: ReviewsPage;
  plans: QualityPlan[];
}) {
  // The tenant context is passed explicitly: the module default is installed by an effect, so
  // the server would otherwise render a different date format than the browser (BUG-4789).
  const formattingContext = useFormattingContext();
  const [period, setPeriod] = useState(() => defaultBlockerPeriod());
  const [groupBy, setGroupBy] = useState("");
  const [metrics, setMetrics] = useState<QualityMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [rows, setRows] = useState<QualityReview[]>(initialReviews.items ?? []);
  const [total, setTotal] = useState(initialReviews.total ?? 0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<QualityPending | null>(null);

  const loadMetrics = useCallback(async (range: { from: string; to: string }, group: string) => {
    const problem = validateWorkloadPeriod(range);
    if (problem) {
      setMetricsError(problem);
      return;
    }
    setMetricsLoading(true);
    setMetricsError(null);
    try {
      setMetrics(
        await workRequest<QualityMetrics>("work-quality", `/metrics?${buildMetricsQuery(range, group)}`),
      );
    } catch (e) {
      setMetrics(null);
      setMetricsError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  const fetchReviews = useCallback(async (next: ReviewStatus | "", nextPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await workRequest<ReviewsPage>(
        "work-quality",
        `/reviews?${buildReviewsQuery({ status: next, page: nextPage })}`,
      );
      setRows((current) => (nextPage > 1 ? [...current, ...result.items] : result.items));
      setTotal(result.total);
      setPage(nextPage);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMetrics(defaultBlockerPeriod(), "");
  }, [loadMetrics]);

  const refresh = () => {
    void fetchReviews(status, 1);
    void loadMetrics(period, groupBy);
  };

  const columns: DataTableColumn<QualityReview>[] = [
    {
      key: "work",
      header: "Work",
      sortable: true,
      sortAccessor: (row) => row.workItem.title,
      searchAccessor: (row) => `${row.workItem.title} ${row.subjectName ?? ""} ${row.rubric.name}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.workItem.title}</span>
          <span className="text-xs text-muted">
            {`${row.rubric.name} v${row.rubric.version}${row.plan ? `, ${row.plan.name}` : ""}`}
          </span>
        </div>
      ),
    },
    {
      key: "person",
      header: "Person",
      render: (row) => row.subjectName ?? <span className="text-muted">Not shown</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill tone={row.status === "PENDING" ? "info" : "neutral"}>
            {STATUS_LABELS[row.status]}
          </StatusPill>
          {row.outcome ? (
            <StatusPill tone={outcomeTone(row.outcome)}>{OUTCOME_LABELS[row.outcome]}</StatusPill>
          ) : null}
        </div>
      ),
    },
    {
      key: "sampled",
      header: "Sampled",
      sortable: true,
      sortAccessor: (row) => row.createdAt,
      render: (row) => formatDate(row.createdAt, formattingContext),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        canReview && row.status === "PENDING" ? (
          <div className="flex flex-wrap gap-1.5">
            <Button
              aria-label={`Review: ${row.workItem.title}`}
              onClick={() => setPending({ kind: "review", review: row })}
              size="xs"
              variant="primary"
            >
              Review
            </Button>
            <Button
              aria-label={`Waive: ${row.workItem.title}`}
              onClick={() => setPending({ kind: "waive", review: row })}
              size="xs"
              variant="outline"
            >
              Waive
            </Button>
          </div>
        ) : null,
    },
  ];

  const f = metrics?.overall;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <section aria-label="Quality figures" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <DateField
            label="Period start"
            onChange={(from) => setPeriod((p) => ({ ...p, from }))}
            value={period.from}
          />
          <DateField
            label="Period end"
            onChange={(to) => setPeriod((p) => ({ ...p, to }))}
            value={period.to}
          />
          <SelectField
            label="Group"
            onChange={setGroupBy}
            options={GROUP_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            value={groupBy}
          />
          <Button
            loading={metricsLoading}
            onClick={() => void loadMetrics(period, groupBy)}
            variant="secondary"
          >
            Show figures
          </Button>
        </div>
        {metricsError ? (
          <p className="text-sm text-danger" role="alert">
            {metricsError}
          </p>
        ) : null}
        {metrics && f ? (
          <div aria-busy={metricsLoading} className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryTile detail={`${f.pending} waiting, ${f.waived} waived`} label="Samples" value={f.sampled} />
              <SummaryTile detail={rateDetail(f.acceptedRate)} label="Accepted" value={rateValue(f.acceptedRate)} />
              <SummaryTile detail={rateDetail(f.reworkRate)} label="Rework" value={rateValue(f.reworkRate)} />
              <SummaryTile detail={rateDetail(f.defectRate)} label="Defect" value={rateValue(f.defectRate)} />
            </div>
            <SummaryTile
              detail={rateDetail(f.reviewCoverage)}
              label="Reviewed so far"
              value={rateValue(f.reviewCoverage)}
            />
            {metrics.groups.length ? (
              <ul aria-label="Figures by group" className="grid gap-2">
                {metrics.groups.map((g) => (
                  <li
                    className="grid gap-1 rounded-xl border border-border p-3 text-sm sm:grid-cols-4"
                    key={g.key}
                  >
                    <span className="font-medium text-foreground">{g.label}</span>
                    <span>{`Accepted ${rateValue(g.acceptedRate)} (${rateDetail(g.acceptedRate)})`}</span>
                    <span>{`Rework ${rateValue(g.reworkRate)}`}</span>
                    <span>{`Defect ${rateValue(g.defectRate)}`}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {metrics.defectCategories.length ? (
              <ul aria-label="Findings by category" className="grid gap-2">
                {metrics.defectCategories.map((c) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"
                    key={c.key}
                  >
                    <span className="text-foreground">{c.name}</span>
                    <span>{`${c.count} (${rateValue(c.share)})`}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : metricsLoading ? (
          <div
            aria-busy="true"
            aria-label="Loading quality figures"
            className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
            role="status"
          />
        ) : null}
      </section>

      {canManage ? (
        <section aria-label="Sampling plans" className="grid gap-3">
          {plans.length ? (
            <ul className="grid gap-2">
              {plans.map((plan) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"
                  key={plan.id}
                >
                  <span className="text-foreground">{`${plan.name}: ${plan.ratePercent}% of finished work, ${plan.rubric.name}`}</span>
                  <Button
                    aria-label={`Draw sample: ${plan.name}`}
                    disabled={!plan.isActive}
                    onClick={() => setPending({ kind: "draw", plan })}
                    size="xs"
                    variant="secondary"
                  >
                    Draw sample
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState description="Sampling plans appear here." title="No sampling plans" />
          )}
        </section>
      ) : null}

      <section aria-label="Reviews" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <SelectField
            label="Status"
            onChange={(value) => {
              setStatus(value as ReviewStatus | "");
              void fetchReviews(value as ReviewStatus | "", 1);
            }}
            options={STATUS_OPTIONS}
            value={status}
          />
        </div>
        {error ? (
          <div className="grid gap-3" role="alert">
            <p className="text-sm text-danger">{error}</p>
            <div>
              <Button onClick={() => void fetchReviews(status, 1)} variant="secondary">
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
                description="Samples of work you reach appear here."
                title="No reviews to show"
              />
            }
            entityLogicalName="work-quality"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 25, total: rows.length }}
            rows={rows}
            searchPlaceholder="Search reviews"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted" role="status">
            {`Showing ${rows.length} of ${total} reviews`}
          </p>
          {rows.length < total ? (
            <Button loading={loading} onClick={() => void fetchReviews(status, page + 1)} variant="secondary">
              Load more reviews
            </Button>
          ) : null}
        </div>
      </section>

      <QualityDialogs
        categories={categories}
        onClose={() => setPending(null)}
        onDone={refresh}
        pending={pending}
        period={period}
      />
    </div>
  );
}
