"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { TextAreaField } from "@/app/components/ui/form-control";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  swapStatusLabel,
  swapTone,
  type ShiftSwap,
} from "../_lib/roster";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

type View = "incoming" | "mine" | "approvals";

type Decision = { swap: ShiftSwap; decision: "approve" | "reject" };

/**
 * Shift swaps from three sides: asked of me (accept or decline), asked by me
 * (cancel while pending), and, for someone who may decide, waiting for approval.
 * Deciding takes an optional note and is a dialog, never a browser confirm. An
 * approval the world no longer allows comes back as the API's reason and the
 * request shows as rejected.
 */
export function SwapsPanel({
  canManage,
  onChanged,
  refreshKey,
}: {
  canManage: boolean;
  onChanged: () => void;
  refreshKey: number;
}) {
  const formattingContext = useFormattingContext();
  const [view, setView] = useState<View>("incoming");
  const [rows, setRows] = useState<ShiftSwap[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await workRequest<{ items: ShiftSwap[] }>(
        "work-shift-swaps",
        `?view=${view}`,
      );
      setRows(body.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [view]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const act = async (
    swap: ShiftSwap,
    action: "respond" | "cancel" | "decide",
    body?: object,
  ) => {
    setBusy(true);
    setActionError(null);
    try {
      await workRequest("work-shift-swaps", `/${swap.id}/${action}`, {
        method: "POST",
        body,
      });
      setDecision(null);
      setNote("");
      onChanged();
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "The request failed.");
      // A refused approval still settles the request; show what it became.
      setDecision(null);
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const columns: DataTableColumn<ShiftSwap>[] = [
    {
      key: "who",
      header: view === "incoming" ? "From" : "With",
      searchAccessor: (row) => `${row.requesterName} ${row.counterpartName}`,
      render: (row) =>
        view === "incoming"
          ? (row.requesterName ?? "Colleague")
          : view === "mine"
            ? (row.counterpartName ?? "Colleague")
            : `${row.requesterName ?? "?"} and ${row.counterpartName ?? "?"}`,
    },
    {
      key: "dates",
      header: "Shifts",
      render: (row) =>
        row.requesterDate === row.counterpartDate
          ? formatDate(row.requesterDate, formattingContext)
          : `${formatDate(row.requesterDate, formattingContext)} for ${formatDate(row.counterpartDate, formattingContext)}`,
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => row.reason ?? "",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span className="grid gap-1">
          <StatusPill tone={swapTone(row.status)}>
            {swapStatusLabel(row.status)}
          </StatusPill>
          {row.decisionNote ? (
            <span className="text-xs text-muted">{row.decisionNote}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => {
        if (view === "incoming" && row.status === "PENDING_COUNTERPART") {
          return (
            <span className="flex gap-2">
              <Button
                disabled={busy}
                onClick={() => void act(row, "respond", { response: "accept" })}
                size="xs"
              >
                Accept
              </Button>
              <Button
                disabled={busy}
                onClick={() => void act(row, "respond", { response: "decline" })}
                size="xs"
                variant="outline"
              >
                Decline
              </Button>
            </span>
          );
        }
        if (
          view === "mine" &&
          (row.status === "PENDING_COUNTERPART" ||
            row.status === "PENDING_APPROVAL")
        ) {
          return (
            <Button
              disabled={busy}
              onClick={() => void act(row, "cancel")}
              size="xs"
              variant="outline"
            >
              Cancel request
            </Button>
          );
        }
        if (view === "approvals" && row.status === "PENDING_APPROVAL") {
          return (
            <span className="flex gap-2">
              <Button
                onClick={() => setDecision({ swap: row, decision: "approve" })}
                size="xs"
              >
                Approve
              </Button>
              <Button
                onClick={() => setDecision({ swap: row, decision: "reject" })}
                size="xs"
                variant="outline"
              >
                Reject
              </Button>
            </span>
          );
        }
        return null;
      },
    },
  ];

  return (
    <section
      aria-label="Shift swaps"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="Swaps"
          onChange={setView}
          options={[
            { label: "Asked of me", value: "incoming" as const },
            { label: "My requests", value: "mine" as const },
            ...(canManage
              ? [{ label: "To approve", value: "approvals" as const }]
              : []),
          ]}
          value={view}
        />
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
                description="No swap requests here."
                title="No swaps"
              />
            }
            entityLogicalName={`work-shift-swaps-${view}`}
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 100, total: rows.length }}
            rows={rows}
            searchPlaceholder="Search swaps"
          />
        )}
      </div>

      {decision ? (
        <Dialog
          busy={busy}
          footer={
            <>
              <Button onClick={() => setDecision(null)} variant="secondary">
                Cancel
              </Button>
              <Button
                loading={busy}
                onClick={() =>
                  void act(decision.swap, "decide", {
                    decision: decision.decision,
                    ...(note.trim() ? { note: note.trim() } : {}),
                  })
                }
              >
                {decision.decision === "approve" ? "Approve swap" : "Reject swap"}
              </Button>
            </>
          }
          onClose={() => setDecision(null)}
          open
          title={`${decision.decision === "approve" ? "Approve" : "Reject"}: ${decision.swap.requesterName ?? ""} and ${decision.swap.counterpartName ?? ""}`}
        >
          <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
        </Dialog>
      ) : null}
    </section>
  );
}
