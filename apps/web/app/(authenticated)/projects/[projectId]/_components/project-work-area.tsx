"use client";

import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { SectionCard } from "@/app/components/ui/section-card";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { SummaryTile } from "../../../work/_components/summary-tile";
import { WorkItemsTable } from "../../../work/_components/work-items-table";
import {
  buildBlockersQuery,
  openBlockerCounts,
  type BlockerPage,
} from "../../../work/_lib/blockers";
import type { PersonOption } from "../../../work/_lib/people";
import {
  buildCreateMilestonePayload,
  buildProjectItemsQuery,
  buildProjectTaskPayload,
  formatMinutes,
  percentDoneLabel,
  type ProjectProgress,
} from "../../../work/_lib/project-work";
import { workRequest } from "../../../work/_lib/work-client";
import {
  allowedTransitions,
  buildTransitionPayload,
  type WorkItem,
  type WorkItemPage,
  type WorkItemStatus,
} from "../../../work/_lib/work-items";
import { isProjectClosed } from "../../_lib/project-lifecycle";
import { lifecycleRequest, projectLifecycleUrl } from "../../_lib/lifecycle-client";
import { ApplyTemplateDialog } from "./apply-template-dialog";
import { ClosureDialog } from "./closure-dialog";
import { MilestonesPanel } from "./milestones-panel";
import { WorkBoard } from "./work-board";
import { WorkItemDetailDialog } from "./work-item-detail-dialog";
import { WbsPanel } from "./wbs-panel";
import { WorkloadPanel } from "./workload-panel";

type View = "board" | "list" | "milestones" | "workload" | "wbs";

const VIEW_OPTIONS: { label: string; value: View }[] = [
  { label: "Board", value: "board" },
  { label: "List", value: "list" },
  { label: "Milestones", value: "milestones" },
  { label: "Breakdown", value: "wbs" },
  { label: "Workload", value: "workload" },
];

const EMPTY_QUEUES: ReadonlyMap<string, string> = new Map();

/**
 * The Work area of a project: progress at a glance, then the project's tasks as
 * a board or a list, its milestones, and who is committed to what. It extends the
 * project record rather than standing beside it. The work items API decides what
 * the viewer may see and change, and its refusal is shown as it arrives.
 */
export function ProjectWorkArea({
  canManage,
  canWrite: canWriteWork,
  people,
  projectId,
  projectStatus,
}: {
  /** Holds the project manage permissions: templates and closure. */
  canManage: boolean;
  canWrite: boolean;
  people: PersonOption[];
  projectId: string;
  projectStatus: string;
}) {
  // A closed project takes no new work and its work is read-only until reopened.
  const [status, setStatus] = useState(projectStatus);
  const closed = isProjectClosed(status);
  const canWrite = canWriteWork && !closed;
  const [dialog, setDialog] = useState<"template" | "close" | "reopen" | null>(
    null,
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [progress, setProgress] = useState<ProjectProgress | null>(null);
  const [view, setView] = useState<View>("board");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<"task" | "milestone" | null>(null);
  /** Null when the blockers could not be read; the rest of the Work area still works. */
  const [blockerStats, setBlockerStats] = useState<{
    open: number;
    overdue: number;
    counts: Record<string, number>;
  } | null>(null);

  const loadBlockers = useCallback(async () => {
    try {
      const [open, overdue] = await Promise.all([
        workRequest<BlockerPage>(
          "work-blockers",
          `?${buildBlockersQuery({ status: "OPEN", projectId })}`,
        ),
        workRequest<BlockerPage>(
          "work-blockers",
          `?${buildBlockersQuery({ status: "OPEN", overdue: true, projectId, take: 1 })}`,
        ),
      ]);
      setBlockerStats({
        open: open.total,
        overdue: overdue.total,
        counts: openBlockerCounts(open.items),
      });
    } catch {
      setBlockerStats(null);
    }
  }, [projectId]);

  const load = useCallback(async () => {
    void loadBlockers();
    try {
      const [page, summary] = await Promise.all([
        workRequest<WorkItemPage>(
          "work-items",
          `?${buildProjectItemsQuery({ projectId })}`,
        ),
        workRequest<ProjectProgress>(
          "work-items",
          `/progress?projectId=${encodeURIComponent(projectId)}`,
        ),
      ]);
      setItems(page.items);
      setProgress(summary);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [loadBlockers, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const move = async (item: WorkItem, to: WorkItemStatus) => {
    setBusyId(item.id);
    setActionError(null);
    try {
      await workRequest("work-items", `/${item.id}/transition`, {
        method: "POST",
        body: buildTransitionPayload(to),
      });
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusyId(null);
    }
  };

  const milestones = progress?.milestones ?? [];

  return (
    <SectionCard title="Project work">
      <div className="grid gap-6">
        {loadError ? (
          <div className="grid gap-3" role="alert">
            <p className="text-sm text-danger">{loadError}</p>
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
        ) : null}

        {loading ? (
          <div
            aria-busy="true"
            aria-label="Loading project work"
            className="h-40 animate-pulse rounded-[24px] bg-surface-strong"
            role="status"
          />
        ) : progress ? (
          <>
            <section
              aria-label="Project progress"
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <SummaryTile
                detail={`${progress.tasks.done} of ${progress.tasks.counted} tasks done`}
                label="Progress"
                value={percentDoneLabel(progress.percentDone)}
              />
              <SummaryTile label="Overdue tasks" value={progress.overdue} />
              <SummaryTile
                detail={`Estimated ${formatMinutes(progress.effort.estimateMinutes)}, ${progress.effort.contributors} contributors`}
                label="Actual effort"
                value={formatMinutes(progress.effort.actualMinutes)}
              />
              <SummaryTile
                label="Approved timesheet hours"
                value={progress.approvedTimesheetHours}
              />
            </section>
            {blockerStats ? (
              <section
                aria-label="Project blockers"
                className="flex flex-wrap items-center gap-3 rounded-[20px] border border-border bg-surface p-4"
              >
                <h3 className="text-sm font-semibold text-foreground">Blockers</h3>
                <span className="text-sm text-foreground">
                  {`${blockerStats.open} open`}
                </span>
                <span className="text-sm text-foreground">
                  {`${blockerStats.overdue} overdue`}
                </span>
                <Button
                  href={`/work/blockers?projectId=${encodeURIComponent(projectId)}`}
                  size="xs"
                  variant="outline"
                >
                  View blockers
                </Button>
              </section>
            ) : null}
            {progress.truncated ? (
              <p className="text-sm text-muted" role="status">
                This project has more work than can be summarised exactly; figures cover the first part.
              </p>
            ) : null}

            <div className="flex flex-wrap items-end justify-between gap-4">
              <SegmentedControl
                label="Work view"
                onChange={setView}
                options={VIEW_OPTIONS}
                value={view}
              />
              <div className="flex flex-wrap gap-2">
                {closed ? <StatusPill tone="muted">Closed</StatusPill> : null}
                {canManage && !closed ? (
                  <>
                    <Button onClick={() => setDialog("template")} variant="secondary">
                      Create from template
                    </Button>
                    <Button onClick={() => setDialog("close")} variant="secondary">
                      Close project
                    </Button>
                  </>
                ) : null}
                {canManage && closed ? (
                  <Button onClick={() => setDialog("reopen")} variant="secondary">
                    Reopen project
                  </Button>
                ) : null}
              </div>
              {canWrite ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setCreating("task")}
                  >
                    New task
                  </Button>
                  <Button
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setCreating("milestone")}
                    variant="secondary"
                  >
                    New milestone
                  </Button>
                </div>
              ) : null}
            </div>

            {actionError ? (
              <p className="text-sm text-danger" role="alert">
                {actionError}
              </p>
            ) : null}

            {view === "board" ? (
              items.length === 0 ? (
                <EmptyState
                  action={
                    canWrite ? (
                      <Button onClick={() => setCreating("task")}>New task</Button>
                    ) : undefined
                  }
                  description="Tasks added to this project appear on the board."
                  title="No tasks in this project"
                />
              ) : (
                <WorkBoard
                  blockerCounts={blockerStats?.counts}
                  busyId={busyId}
                  canWrite={canWrite}
                  items={items}
                  onMove={(item, to) => void move(item, to)}
                  onOpen={(item) => setOpenId(item.id)}
                />
              )
            ) : null}

            {view === "list" ? (
              <WorkItemsTable
                emptyState={
                  <EmptyState
                    description="Tasks added to this project appear here."
                    title="No tasks in this project"
                  />
                }
                entityLogicalName="project-work-items"
                extraColumns={[
                  {
                    key: "owner",
                    header: "Owner",
                    sortable: true,
                    sortAccessor: (row) => row.ownerName ?? "",
                    searchAccessor: (row) => row.ownerName ?? "",
                    render: (row) =>
                      row.ownerName ?? <span className="text-muted">Unassigned</span>,
                  },
                  {
                    key: "open",
                    header: "Details",
                    render: (row) => (
                      <Button
                        aria-label={`Open ${row.title}`}
                        onClick={() => setOpenId(row.id)}
                        size="xs"
                        variant="outline"
                      >
                        Open
                      </Button>
                    ),
                  },
                ]}
                queueNames={EMPTY_QUEUES}
                renderActions={(row) =>
                  canWrite
                    ? allowedTransitions(row.status).map((action) => (
                        <Button
                          aria-label={`${action.label}: ${row.title}`}
                          disabled={busyId !== null}
                          key={action.to}
                          loading={busyId === row.id}
                          onClick={() => void move(row, action.to)}
                          size="xs"
                          variant={action.variant}
                        >
                          {action.label}
                        </Button>
                      ))
                    : null
                }
                rows={items}
              />
            ) : null}

            {view === "milestones" ? (
              <MilestonesPanel
                canWrite={canWrite}
                milestones={milestones}
                onCreate={() => setCreating("milestone")}
              />
            ) : null}

            {view === "workload" ? <WorkloadPanel projectId={projectId} /> : null}

            {view === "wbs" ? (
              <WbsPanel projectId={projectId} refreshKey={refreshKey} />
            ) : null}
          </>
        ) : null}
      </div>

      {dialog === "template" ? (
        <ApplyTemplateDialog
          onApplied={() => {
            setDialog(null);
            setView("wbs");
            setRefreshKey((k) => k + 1);
            void load();
          }}
          onClose={() => setDialog(null)}
          people={people}
          projectId={projectId}
        />
      ) : null}

      {dialog === "close" ? (
        <ClosureDialog
          onClose={() => setDialog(null)}
          onClosed={() => {
            setDialog(null);
            setStatus("CLOSED");
            setRefreshKey((k) => k + 1);
            void load();
          }}
          people={people}
          projectId={projectId}
        />
      ) : null}

      {dialog === "reopen" ? (
        <ReopenDialog
          onClose={() => setDialog(null)}
          onReopened={() => {
            setDialog(null);
            setStatus("ACTIVE");
            setRefreshKey((k) => k + 1);
            void load();
          }}
          projectId={projectId}
        />
      ) : null}

      {creating ? (
        <CreateWorkDialog
          kind={creating}
          milestones={milestones}
          onClose={() => setCreating(null)}
          onCreated={() => {
            setCreating(null);
            void load();
          }}
          projectId={projectId}
        />
      ) : null}

      {openId ? (
        <WorkItemDetailDialog
          canWrite={canWrite}
          itemId={openId}
          items={items}
          milestones={milestones}
          onChanged={() => void load()}
          onClose={() => setOpenId(null)}
          people={people}
          projectId={projectId}
        />
      ) : null}
    </SectionCard>
  );
}

/** A task or a milestone for this project, created through the work items API. */
function CreateWorkDialog({
  kind,
  milestones,
  onClose,
  onCreated,
  projectId,
}: {
  kind: "task" | "milestone";
  milestones: { id: string; title: string }[];
  onClose: () => void;
  onCreated: () => void;
  projectId: string;
}) {
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = kind === "task" ? "task" : "milestone";

  const create = async () => {
    if (!title.trim()) {
      setError(`Enter a title for the ${label}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await workRequest("work-items", "", {
        method: "POST",
        body:
          kind === "milestone"
            ? buildCreateMilestonePayload({ title, projectId, dueDate })
            : buildProjectTaskPayload({ title, projectId, milestoneId }),
      });
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      busy={saving}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void create()}>
            {kind === "task" ? "Create task" : "Create milestone"}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={kind === "task" ? "New project task" : "New milestone"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField
          label="Title"
          maxLength={200}
          onChange={setTitle}
          required
          value={title}
        />
        {kind === "milestone" ? (
          <DateField label="Due date" onChange={setDueDate} value={dueDate} />
        ) : (
          <SelectField
            label="Milestone"
            onChange={setMilestoneId}
            options={[
              { value: "", label: "No milestone" },
              ...milestones.map((m) => ({ value: m.id, label: m.title })),
            ]}
            value={milestoneId}
          />
        )}
      </div>
    </Dialog>
  );
}

/** Reopening a closed project, with an optional reason that goes to the audit trail. */
function ReopenDialog({
  onClose,
  onReopened,
  projectId,
}: {
  onClose: () => void;
  onReopened: () => void;
  projectId: string;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reopen = async () => {
    setSaving(true);
    setError(null);
    try {
      await lifecycleRequest(projectLifecycleUrl(projectId, "closure/reopen"), {
        method: "POST",
        body: reason.trim() ? { reason: reason.trim() } : {},
      });
      onReopened();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      busy={saving}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void reopen()}>
            Reopen project
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Reopen project"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextAreaField label="Reason" onChange={setReason} value={reason} />
      </div>
    </Dialog>
  );
}
