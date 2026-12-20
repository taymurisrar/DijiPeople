"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import { todayInputValue } from "../_lib/duties";
import {
  cellHeadline,
  conflictLabel,
  minutesLabel,
  overlayLabel,
  periodFor,
  sourceLabel,
  stepAnchor,
  type MyRoster,
  type RosterDay,
  type RosterMode,
} from "../_lib/roster";
import { workRequest } from "../_lib/work-client";
import { SwapRequestDialog } from "./swap-request-dialog";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * The viewer's own shifts for a week or a month, each with where it came from, and
 * a way to ask a colleague to swap one. Only days that carry a shift or an off
 * entry are listed; a day nothing is scheduled on is not a row.
 */
export function MyShiftsPanel({
  onChanged,
  refreshKey,
}: {
  onChanged: () => void;
  refreshKey: number;
}) {
  const formattingContext = useFormattingContext();
  const [mode, setMode] = useState<RosterMode>("week");
  const [anchor, setAnchor] = useState(todayInputValue());
  const [data, setData] = useState<MyRoster | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const [swapShifts, setSwapShifts] = useState<RosterDay[]>([]);

  const period = periodFor(anchor, mode);
  // Paging quickly sends several requests; only the newest one may fill the table,
  // or an older period answering late would show under the newer heading.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const range = periodFor(anchor, mode);
      const body = await workRequest<MyRoster>(
        "work-roster",
        `/mine?${new URLSearchParams(range).toString()}`,
      );
      if (mine === latest.current) setData(body);
    } catch (e) {
      if (mine === latest.current) {
        setError(e instanceof Error ? e.message : "The request failed.");
      }
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [anchor, mode]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  /** Swaps are asked of upcoming shifts, so the dialog lists the next month's, not just this period's. */
  const openSwap = async (date: string) => {
    setError(null);
    try {
      const from = todayInputValue();
      const upcoming = await workRequest<MyRoster>(
        "work-roster",
        `/mine?${new URLSearchParams({ from, to: periodFor(from, "month").to }).toString()}`,
      );
      const shifts = (upcoming.person?.days ?? []).filter(
        (d) => d.working && d.shiftId,
      );
      const merged = new Map(shifts.map((d) => [d.date, d]));
      for (const d of data?.person?.days ?? []) {
        if (d.working && d.shiftId) merged.set(d.date, d);
      }
      setSwapShifts([...merged.values()].sort((a, b) => a.date.localeCompare(b.date)));
      setSwapFor(date);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const rows = (data?.person?.days ?? []).filter(
    (d) => d.working || d.rosteredOff || d.overlay,
  );

  const columns: DataTableColumn<RosterDay>[] = [
    {
      key: "date",
      header: "Date",
      sortAccessor: (row) => row.date,
      sortable: true,
      render: (row) => formatDate(row.date, formattingContext),
    },
    {
      key: "shift",
      header: "Shift",
      render: (row) => cellHeadline(row) || "Not scheduled",
    },
    {
      key: "time",
      header: "Time",
      render: (row) =>
        row.startTime && row.endTime
          ? `${row.startTime}-${row.endTime}`
          : "-",
    },
    {
      key: "length",
      header: "Length",
      render: (row) => minutesLabel(row.minutes),
    },
    {
      key: "source",
      header: "Source",
      render: (row) => {
        const source = sourceLabel(row.source);
        return (
          <span className="flex flex-wrap gap-1">
            {source ? <StatusPill tone="info">{source}</StatusPill> : "Schedule"}
            {row.overlay ? (
              <StatusPill tone="muted">{overlayLabel(row.overlay)}</StatusPill>
            ) : null}
            {row.conflicts.map((c) => (
              <StatusPill key={c} tone="danger">
                {conflictLabel(c)}
              </StatusPill>
            ))}
          </span>
        );
      },
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        row.working && row.shiftId ? (
          <Button
            aria-label={`Request swap for ${row.date}`}
            onClick={() => void openSwap(row.date)}
            size="xs"
            variant="outline"
          >
            Request swap
          </Button>
        ) : null,
    },
  ];

  return (
    <section
      aria-label="My shifts"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <div className="flex flex-wrap items-end gap-4">
        <SegmentedControl
          label="Period"
          onChange={setMode}
          options={[
            { label: "Week", value: "week" as const },
            { label: "Month", value: "month" as const },
          ]}
          value={mode}
        />
        <div className="flex items-center gap-2">
          <Button
            onClick={() => setAnchor(stepAnchor(anchor, mode, -1))}
            size="sm"
            variant="secondary"
          >
            Previous
          </Button>
          <Button
            onClick={() => setAnchor(todayInputValue())}
            size="sm"
            variant="secondary"
          >
            Today
          </Button>
          <Button
            onClick={() => setAnchor(stepAnchor(anchor, mode, 1))}
            size="sm"
            variant="secondary"
          >
            Next
          </Button>
        </div>
        <p className="text-sm font-medium text-foreground" role="status">
          {`${formatDate(period.from, formattingContext)} - ${formatDate(period.to, formattingContext)}`}
        </p>
      </div>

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

      <div aria-busy={loading}>
        {loading && !data ? (
          <div className="h-40 animate-pulse rounded-[18px] bg-surface-strong" />
        ) : (
          <DataTable
            columns={columns}
            emptyState={
              <EmptyState
                description="No shifts in this period."
                title="Nothing scheduled"
              />
            }
            entityLogicalName="work-roster-my-shifts"
            getRowKey={(row) => row.date}
            pagination={{ page: 1, pageSize: 62, total: rows.length }}
            rows={rows}
            searchPlaceholder="Search shifts"
          />
        )}
      </div>

      {swapFor ? (
        <SwapRequestDialog
          initialDate={swapFor}
          myShifts={swapShifts}
          onClose={() => setSwapFor(null)}
          onDone={() => {
            setSwapFor(null);
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}
