"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  CADENCE_LABELS,
  CHANNEL_LABELS,
  DIGEST_PAGE_SIZE,
  WEEKDAY_OPTIONS,
  minutesToTime,
  subscriptionTitle,
  type DigestRun,
  type Page,
  type Subscription,
} from "../_lib/digests";
import { workRequest } from "../_lib/work-client";
import { RecordPager } from "./record-pager";

function scheduleText(s: Subscription): string {
  const days = s.sendWeekdays.length
    ? s.sendWeekdays
        .map((d) => WEEKDAY_OPTIONS[d - 1]?.label.slice(0, 3) ?? String(d))
        .join(", ")
    : "Any day";
  return `${days} at ${minutesToTime(s.sendMinutes)} ${s.timezone}`;
}

/**
 * The subscriptions list. `own` is the caller's own: create, edit, generate now,
 * switch off or on, delete. `managed` is the people the caller may write for: the
 * only thing they can do to someone else's subscription is switch it off.
 */
export function DigestSubscriptionsPanel({
  canWrite,
  initialPage,
  mode,
  onEdit,
  onGenerated,
  onNew,
  refreshKey,
}: {
  canWrite: boolean;
  initialPage?: Page<Subscription>;
  mode: "own" | "managed";
  onEdit?: (subscription: Subscription) => void;
  onGenerated?: (run: DigestRun) => void;
  onNew?: () => void;
  refreshKey: number;
}) {
  const [rows, setRows] = useState<Subscription[]>(initialPage?.items ?? []);
  const [total, setTotal] = useState(initialPage?.total ?? 0);
  const [skip, setSkip] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef(mode === "own" && initialPage !== undefined);

  const fetchPage = useCallback(
    async (nextSkip: number) => {
      setLoading(true);
      setError(null);
      try {
        const page = await workRequest<Page<Subscription>>(
          "work-digests",
          `/subscriptions?scope=${mode}&take=${DIGEST_PAGE_SIZE}&skip=${nextSkip}`,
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
    [mode],
  );

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void fetchPage(0);
  }, [fetchPage, refreshKey]);

  const act = async (
    row: Subscription,
    run: () => Promise<unknown>,
    after?: () => void,
  ) => {
    setBusyId(row.id);
    setError(null);
    try {
      await run();
      await fetchPage(skip);
      after?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusyId(null);
    }
  };

  const columns: DataTableColumn<Subscription>[] = [
    {
      key: "digest",
      header: "Digest",
      sortable: true,
      sortAccessor: (row) => subscriptionTitle(row),
      searchAccessor: (row) => subscriptionTitle(row),
      render: (row) => <span className="font-medium">{subscriptionTitle(row)}</span>,
    },
    ...(mode === "managed"
      ? [
          {
            key: "subscriber",
            header: "Subscriber",
            searchAccessor: (row: Subscription) => row.subscriberName ?? "",
            render: (row: Subscription) => row.subscriberName ?? "Unknown",
          } satisfies DataTableColumn<Subscription>,
        ]
      : []),
    {
      key: "cadence",
      header: "Cadence",
      render: (row) => CADENCE_LABELS[row.cadence],
    },
    {
      key: "channel",
      header: "Channel",
      render: (row) => CHANNEL_LABELS[row.channel],
    },
    { key: "schedule", header: "Schedule", render: (row) => scheduleText(row) },
    {
      key: "state",
      header: "State",
      render: (row) => (
        <StatusPill tone={row.isActive ? "good" : "muted"}>
          {row.isActive ? "Active" : "Off"}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          {mode === "own" ? (
            <>
              <Button
                disabled={!row.isActive || !canWrite}
                loading={busyId === row.id}
                onClick={() =>
                  void act(row, async () => {
                    const made = await workRequest<{ run: DigestRun }>(
                      "work-digests",
                      `/generate-now?subscriptionId=${row.id}`,
                      { method: "POST" },
                    );
                    onGenerated?.(made.run);
                  })
                }
                size="xs"
                variant="outline"
              >
                Generate now
              </Button>
              <Button
                disabled={!canWrite}
                onClick={() => onEdit?.(row)}
                size="xs"
                variant="outline"
              >
                Edit
              </Button>
              <Button
                disabled={!canWrite}
                onClick={() =>
                  void act(row, () =>
                    workRequest("work-digests", `/subscriptions/${row.id}`, {
                      method: "PATCH",
                      body: { isActive: !row.isActive },
                    }),
                  )
                }
                size="xs"
                variant="outline"
              >
                {row.isActive ? "Switch off" : "Switch on"}
              </Button>
              <Button
                disabled={!canWrite}
                onClick={() =>
                  void act(row, () =>
                    workRequest("work-digests", `/subscriptions/${row.id}`, {
                      method: "DELETE",
                    }),
                  )
                }
                size="xs"
                variant="outline"
              >
                Delete
              </Button>
            </>
          ) : (
            <Button
              disabled={!row.isActive}
              loading={busyId === row.id}
              onClick={() =>
                void act(row, () =>
                  workRequest(
                    "work-digests",
                    `/subscriptions/${row.id}/disable`,
                    { method: "POST" },
                  ),
                )
              }
              size="xs"
              variant="outline"
            >
              Switch off
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <section
      aria-label={mode === "own" ? "My subscriptions" : "Team subscriptions"}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      {mode === "own" && canWrite ? (
        <div>
          <Button onClick={onNew}>New subscription</Button>
        </div>
      ) : null}
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void fetchPage(skip)} variant="secondary">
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
                mode === "own"
                  ? "Subscribe to get a digest on a schedule."
                  : "Nobody in your reach has a subscription."
              }
              title="No subscriptions"
            />
          }
          entityLogicalName={`work-digest-subscriptions-${mode}`}
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: DIGEST_PAGE_SIZE, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search subscriptions"
        />
      </div>
      <RecordPager
        disabled={loading}
        label="Subscriptions"
        onSkip={(next) => void fetchPage(next)}
        pageSize={DIGEST_PAGE_SIZE}
        shown={rows.length}
        skip={skip}
        total={total}
      />
    </section>
  );
}
