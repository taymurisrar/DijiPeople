"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import {
  AUDIENCE_LABELS,
  CADENCE_LABELS,
  DIGEST_PAGE_SIZE,
  DIGEST_STATUSES,
  STATUS_LABELS,
  SUPPRESSION_LABELS,
  buildRunsQuery,
  statusTone,
  type DigestRun,
  type DigestStatus,
  type Page,
} from "../_lib/digests";
import { workRequest } from "../_lib/work-client";
import { RecordPager } from "./record-pager";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...DIGEST_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
];

/**
 * Runs of digests: the caller's own, the customer reports waiting on them to approve,
 * or (for someone who manages people) the status of other people's runs. A managed
 * row never opens: its content is its subscriber's.
 */
export function DigestRunsPanel({
  canWrite,
  initialPage,
  onOpen,
  refreshKey,
  scope,
}: {
  canWrite: boolean;
  initialPage?: Page<DigestRun>;
  onOpen?: (run: DigestRun) => void;
  refreshKey: number;
  scope: "own" | "approvals" | "managed";
}) {
  const formattingContext = useFormattingContext();
  const [status, setStatus] = useState<DigestStatus | "">("");
  const [rows, setRows] = useState<DigestRun[]>(initialPage?.items ?? []);
  const [total, setTotal] = useState(initialPage?.total ?? 0);
  const [skip, setSkip] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef(scope === "own" && initialPage !== undefined);

  const fetchPage = useCallback(
    async (nextStatus: DigestStatus | "", nextSkip: number) => {
      setLoading(true);
      setError(null);
      try {
        const page = await workRequest<Page<DigestRun>>(
          "work-digests",
          `/runs?${buildRunsQuery({ scope, status: nextStatus, skip: nextSkip })}`,
        );
        setRows(page.items);
        setTotal(page.total);
        setSkip(nextSkip);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The request failed.");
      } finally {
        setLoading(false);
      }
    },
    [scope],
  );

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void fetchPage(status, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchPage, refreshKey]);

  const retry = async (row: DigestRun) => {
    setBusyId(row.id);
    setError(null);
    try {
      await workRequest("work-digests", `/runs/${row.id}/retry`, {
        method: "POST",
      });
      await fetchPage(status, skip);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusyId(null);
    }
  };

  const columns: DataTableColumn<DigestRun>[] = [
    {
      key: "digest",
      header: "Digest",
      sortable: true,
      sortAccessor: (row) => row.periodStart,
      searchAccessor: (row) => `${AUDIENCE_LABELS[row.audience]} ${row.periodKey}`,
      render: (row) =>
        scope === "managed" || !onOpen ? (
          <span className="font-medium">{AUDIENCE_LABELS[row.audience]}</span>
        ) : (
          <button
            className="text-left font-medium text-accent underline"
            onClick={() => onOpen(row)}
            type="button"
          >
            {AUDIENCE_LABELS[row.audience]}
          </button>
        ),
    },
    ...(scope !== "own"
      ? [
          {
            key: "subscriber",
            header: "Subscriber",
            searchAccessor: (row: DigestRun) => row.subscriberName ?? "",
            render: (row: DigestRun) => row.subscriberName ?? "Unknown",
          } satisfies DataTableColumn<DigestRun>,
        ]
      : []),
    {
      key: "cadence",
      header: "Cadence",
      render: (row) => CADENCE_LABELS[row.cadence],
    },
    {
      key: "period",
      header: "Period",
      sortable: true,
      sortAccessor: (row) => row.periodStart,
      render: (row) => formatDateTime(row.periodStart, formattingContext),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="grid gap-1">
          <div>
            <StatusPill tone={statusTone(row.status)}>
              {STATUS_LABELS[row.status]}
            </StatusPill>
          </div>
          {row.status === "FAILED" && row.failureReason ? (
            <p className="text-xs text-danger">{row.failureReason}</p>
          ) : null}
          {row.status === "SUPPRESSED" && row.suppressionReason ? (
            <p className="text-xs text-muted">
              {SUPPRESSION_LABELS[row.suppressionReason] ?? row.suppressionReason}
            </p>
          ) : null}
        </div>
      ),
    },
    { key: "items", header: "Items", render: (row) => String(row.itemCount) },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          {scope !== "managed" && onOpen ? (
            <Button onClick={() => onOpen(row)} size="xs" variant="outline">
              Open
            </Button>
          ) : null}
          {scope === "own" && row.status === "FAILED" && canWrite ? (
            <Button
              loading={busyId === row.id}
              onClick={() => void retry(row)}
              size="xs"
              variant="outline"
            >
              Retry
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <section
      aria-label={
        scope === "own"
          ? "My digests"
          : scope === "approvals"
            ? "Approvals"
            : "Team digests"
      }
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      {scope !== "approvals" ? (
        <div className="flex flex-wrap items-end gap-4">
          <SelectField
            label="Status"
            onChange={(value) => {
              setStatus(value as DigestStatus | "");
              void fetchPage(value as DigestStatus | "", 0);
            }}
            options={STATUS_OPTIONS}
            value={status}
          />
        </div>
      ) : null}
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void fetchPage(status, skip)} variant="secondary">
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
                scope === "approvals"
                  ? "Customer reports waiting for approval appear here."
                  : "Digests appear here as they are generated."
              }
              title={scope === "approvals" ? "Nothing to approve" : "No digests"}
            />
          }
          entityLogicalName={`work-digest-runs-${scope}`}
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: DIGEST_PAGE_SIZE, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search digests"
        />
      </div>
      <RecordPager
        disabled={loading}
        label="Digests"
        onSkip={(next) => void fetchPage(status, next)}
        pageSize={DIGEST_PAGE_SIZE}
        shown={rows.length}
        skip={skip}
        total={total}
      />
    </section>
  );
}
