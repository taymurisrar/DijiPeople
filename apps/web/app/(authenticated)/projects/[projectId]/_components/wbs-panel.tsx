"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import { ProgressBar } from "../../../work/_components/summary-tile";
import { formatMinutes } from "../../../work/_lib/project-work";
import { lifecycleRequest, projectLifecycleUrl } from "../../_lib/lifecycle-client";
import {
  WBS_STATUS_LABELS,
  blockedByLabel,
  phaseProgressLabel,
  phaseTitle,
  treeKeyAction,
  visibleRows,
  wbsStatusTone,
  type TreeKey,
  type WbsResponse,
  type WbsRow,
} from "../../_lib/project-lifecycle";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

const TREE_KEYS: readonly string[] = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
];

/**
 * The project's work breakdown: phases, their tasks and subtasks, with status,
 * owner, estimate, what blocks what and how far each phase has come. Work the
 * viewer may not see is only counted. It is a keyboard-operable tree: Up and
 * Down move, Right opens, Left closes, Home and End jump.
 */
export function WbsPanel({
  projectId,
  refreshKey,
}: {
  projectId: string;
  refreshKey: number;
}) {
  const formattingContext = useFormattingContext();
  const [wbs, setWbs] = useState<WbsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      setWbs(
        await lifecycleRequest<WbsResponse>(projectLifecycleUrl(projectId, "wbs")),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const rows: WbsRow[] = wbs ? visibleRows(wbs.phases, collapsed) : [];
  const currentKey =
    activeKey && rows.some((row) => row.key === activeKey)
      ? activeKey
      : (rows[0]?.key ?? null);

  const toggle = (key: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const focusRow = (key: string) => {
    setActiveKey(key);
    requestAnimationFrame(() => {
      treeRef.current
        ?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)
        ?.focus();
    });
  };

  const onKeyDown = (event: React.KeyboardEvent, key: string) => {
    if (!TREE_KEYS.includes(event.key)) {
      if (event.key === "Enter" || event.key === " ") {
        const row = rows.find((r) => r.key === key);
        if (row?.expandable) {
          event.preventDefault();
          toggle(key);
        }
      }
      return;
    }
    event.preventDefault();
    const action = treeKeyAction(rows, key, event.key as TreeKey);
    if (action.toggle) toggle(action.toggle);
    if (action.focus) focusRow(action.focus);
  };

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading work breakdown"
        className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
        role="status"
      />
    );
  }
  if (error) {
    return (
      <div className="grid gap-3" role="alert">
        <p className="text-sm text-danger">{error}</p>
        <div>
          <Button
            onClick={() => {
              setLoading(true);
              void load();
            }}
            variant="secondary"
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }
  if (!wbs || (wbs.phases.length === 0 && wbs.hiddenItems === 0)) {
    return (
      <EmptyState
        description="Create a project from a template or add tasks to see the breakdown."
        title="No work breakdown yet"
      />
    );
  }

  return (
    <div className="grid gap-3">
      {wbs.hiddenItems > 0 ? (
        <p className="text-sm text-muted" role="status">
          {`${wbs.hiddenItems} more item${wbs.hiddenItems === 1 ? "" : "s"} you cannot see`}
        </p>
      ) : null}
      <div aria-label="Work breakdown" className="grid gap-2" ref={treeRef} role="tree">
        {rows.map((row) => {
          const isCurrent = row.key === currentKey;
          const common = {
            "aria-expanded": row.expandable ? row.expanded : undefined,
            "aria-level": row.depth,
            "data-row-key": row.key,
            onClick: () => setActiveKey(row.key),
            onKeyDown: (event: React.KeyboardEvent) => onKeyDown(event, row.key),
            role: "treeitem" as const,
            tabIndex: isCurrent ? 0 : -1,
            style: { marginLeft: `${(row.depth - 1) * 1.5}rem` },
          };
          const chevron = row.expandable ? (
            <button
              aria-label={`${row.expanded ? "Collapse" : "Expand"} ${
                row.phase ? phaseTitle(row.phase) : (row.node?.title ?? "")
              }`}
              className="rounded p-1 text-muted hover:bg-surface-strong"
              onClick={(event) => {
                event.stopPropagation();
                toggle(row.key);
              }}
              tabIndex={-1}
              type="button"
            >
              {row.expanded ? (
                <ChevronDown aria-hidden="true" className="h-4 w-4" />
              ) : (
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              )}
            </button>
          ) : (
            <span aria-hidden="true" className="inline-block w-6" />
          );

          if (row.kind === "phase" && row.phase) {
            const phase = row.phase;
            return (
              <div
                {...common}
                className="grid gap-2 rounded-2xl border border-border bg-white p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                key={row.key}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {chevron}
                  <h3 className="text-sm font-semibold text-foreground">
                    {phaseTitle(phase)}
                  </h3>
                  {phase.status ? (
                    <StatusPill tone={wbsStatusTone(phase.status)}>
                      {WBS_STATUS_LABELS[phase.status] ?? phase.status}
                    </StatusPill>
                  ) : null}
                  {phase.dueAt ? (
                    <span className="text-xs text-muted">{`Due ${formatDate(phase.dueAt, formattingContext)}`}</span>
                  ) : null}
                  {phase.hiddenItems > 0 ? (
                    <span className="text-xs text-muted">{`${phase.hiddenItems} hidden`}</span>
                  ) : null}
                </div>
                <ProgressBar
                  label={`Progress of ${phaseTitle(phase)}`}
                  percent={phase.progress.percent}
                />
                <p className="text-xs text-muted">
                  {phaseProgressLabel(phase.progress)}
                  {phase.progress.estimateMinutes
                    ? `, estimated ${formatMinutes(phase.progress.estimateMinutes)}`
                    : ""}
                </p>
              </div>
            );
          }
          const node = row.node;
          if (!node) return null;
          const blocked = blockedByLabel(node);
          return (
            <div
              {...common}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              key={row.key}
            >
              {chevron}
              <span className="text-sm font-medium text-foreground">{node.title}</span>
              <StatusPill tone={wbsStatusTone(node.status)}>
                {WBS_STATUS_LABELS[node.status] ?? node.status}
              </StatusPill>
              <span className="text-xs text-muted">{node.ownerName ?? "Unassigned"}</span>
              {node.estimateMinutes ? (
                <span className="text-xs text-muted">{formatMinutes(node.estimateMinutes)}</span>
              ) : null}
              {blocked ? <StatusPill tone="warning">{blocked}</StatusPill> : null}
            </div>
          );
        })}
      </div>
      {wbs.truncated ? (
        <p className="text-sm text-muted" role="status">
          This project has more work than can be listed; the breakdown shows the first part.
        </p>
      ) : null}
    </div>
  );
}
