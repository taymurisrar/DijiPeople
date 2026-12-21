"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  CheckboxField,
  DateField,
  MultiSelectField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../_lib/calendar-date";
import {
  ASSIGNMENT_STATUS_LABELS,
  buildAssignPayload,
  buildRulePayload,
  buildSubmitPayload,
  isOpenAssignment,
  type AssignmentList,
  type TrainingAssignment,
  type TrainingRule,
} from "../_lib/training-assignments";
import type { TrainingCourseList } from "../_lib/training";
import { QuizPanel } from "./training-quiz-panel";
import { workRequest } from "../_lib/work-client";

type Choice = { id: string; name: string };
export type AssignmentOptions = {
  people: Choice[];
  roles: Choice[];
  levels: Choice[];
};

type Pending =
  | { kind: "detail"; id: string }
  | { kind: "assign" }
  | { kind: "rule" }
  | { kind: "reject"; assignment: TrainingAssignment };

const asOptions = (list: readonly Choice[]) => list.map((c) => ({ value: c.id, label: c.name }));

const tone = (a: TrainingAssignment) =>
  a.overdue
    ? ("danger" as const)
    : a.status === "COMPLETED"
      ? ("good" as const)
      : a.status === "CANCELLED"
        ? ("muted" as const)
        : a.status === "SUBMITTED"
          ? ("info" as const)
          : ("neutral" as const);

function ActionDialog({
  children,
  confirmLabel,
  onClose,
  onSubmit,
  title,
}: {
  children: ReactNode;
  confirmLabel?: string;
  onClose: () => void;
  onSubmit?: () => Promise<string | null>;
  title: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!onSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const problem = await onSubmit();
      if (problem) setError(problem);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            {onSubmit ? "Cancel" : "Close"}
          </Button>
          {onSubmit ? (
            <Button loading={busy} onClick={() => void submit()}>
              {confirmLabel ?? "Save"}
            </Button>
          ) : null}
        </>
      }
      onClose={onClose}
      open
      title={title}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {children}
      </div>
    </Dialog>
  );
}

/**
 * Training assignments (WP-12.S4). Everyone sees and works their own assignments; a person
 * with training.assign also assigns, reviews completions and manages auto-assignment rules
 * inside their reach. The API decides every one of those, this only offers the controls.
 */
export function TrainingAssignmentsManager({
  canAssign,
  options,
}: {
  canAssign: boolean;
  options: AssignmentOptions;
}) {
  const context = useFormattingContext();
  const [mine, setMine] = useState<AssignmentList | null>(null);
  const [team, setTeam] = useState<AssignmentList | null>(null);
  const [rules, setRules] = useState<TrainingRule[] | null>(null);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine(await workRequest<AssignmentList>("training-assignments", "/mine?pageSize=100"));
      if (canAssign) {
        const q = new URLSearchParams({ pageSize: "100" });
        if (overdueOnly) q.set("overdue", "true");
        setTeam(await workRequest<AssignmentList>("training-assignments", `?${q.toString()}`));
        const r = await workRequest<{ items: TrainingRule[] }>("training-rules", "");
        setRules(r.items);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canAssign, overdueOnly]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (id: string, verb: string, body?: unknown) => {
    try {
      await workRequest("training-assignments", `/${id}/${verb}`, { method: "POST", body: body ?? {} });
      await load();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "The request failed.";
    }
  };

  const dueLabel = (a: TrainingAssignment) => (a.dueOn ? calendarDateLabel(a.dueOn, context) : "No due date");

  const myColumns: DataTableColumn<TrainingAssignment>[] = [
    {
      key: "title",
      header: "Course",
      sortable: true,
      sortAccessor: (a) => a.title,
      searchAccessor: (a) => a.title,
      render: (a) => (
        <button
          className="text-left font-medium text-accent underline"
          onClick={() => setPending({ kind: "detail", id: a.id })}
          type="button"
        >
          {a.title}
        </button>
      ),
    },
    { key: "due", header: "Due", sortable: true, sortAccessor: (a) => a.dueOn ?? "9999", render: dueLabel },
    {
      key: "status",
      header: "Status",
      render: (a) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <StatusPill tone={tone(a)}>{ASSIGNMENT_STATUS_LABELS[a.status]}</StatusPill>
          {a.overdue ? <StatusPill tone="danger">Overdue</StatusPill> : null}
          {a.isMandatory ? <StatusPill tone="warning">Mandatory</StatusPill> : null}
        </span>
      ),
    },
  ];

  const teamColumns: DataTableColumn<TrainingAssignment>[] = [
    {
      key: "employee",
      header: "Person",
      sortable: true,
      sortAccessor: (a) => a.employeeName,
      searchAccessor: (a) => `${a.employeeName} ${a.title}`,
      render: (a) => a.employeeName,
    },
    { key: "title", header: "Course", sortable: true, sortAccessor: (a) => a.title, render: (a) => a.title },
    { key: "due", header: "Due", sortable: true, sortAccessor: (a) => a.dueOn ?? "9999", render: dueLabel },
    {
      key: "status",
      header: "Status",
      render: (a) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <StatusPill tone={tone(a)}>{ASSIGNMENT_STATUS_LABELS[a.status]}</StatusPill>
          {a.overdue ? <StatusPill tone="danger">Overdue</StatusPill> : null}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <span className="flex flex-wrap gap-2">
          {a.status === "SUBMITTED" ? (
            <>
              <Button onClick={() => void act(a.id, "approve")} variant="secondary">
                Approve
              </Button>
              <Button onClick={() => setPending({ kind: "reject", assignment: a })} variant="secondary">
                Send back
              </Button>
            </>
          ) : null}
          {isOpenAssignment(a) || a.status === "SUBMITTED" ? (
            <Button onClick={() => void act(a.id, "cancel")} variant="secondary">
              Cancel
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  const ruleColumns: DataTableColumn<TrainingRule>[] = [
    { key: "name", header: "Rule", sortable: true, sortAccessor: (r) => r.name, render: (r) => r.name },
    { key: "course", header: "Course", render: (r) => r.courseKey },
    {
      key: "audience",
      header: "Audience",
      render: (r) =>
        [
          ...r.roleKeys,
          ...r.levelIds.map((id) => options.levels.find((l) => l.id === id)?.name ?? "Level"),
        ].join(", "),
    },
    { key: "days", header: "Days to finish", render: (r) => String(r.dueInDays) },
    { key: "count", header: "Assigned", render: (r) => String(r.assignmentCount) },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusPill tone={r.isActive ? "good" : "muted"}>{r.isActive ? "Active" : "Archived"}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <span className="flex flex-wrap gap-2">
          {r.isActive ? (
            <Button
              onClick={async () => {
                await workRequest("training-rules", `/${r.id}/apply`, { method: "POST", body: {} }).catch(() => null);
                await load();
              }}
              variant="secondary"
            >
              Apply now
            </Button>
          ) : null}
          <Button
            onClick={async () => {
              await workRequest("training-rules", `/${r.id}/${r.isActive ? "archive" : "restore"}`, {
                method: "POST",
                body: {},
              }).catch(() => null);
              await load();
            }}
            variant="secondary"
          >
            {r.isActive ? "Archive" : "Restore"}
          </Button>
        </span>
      ),
    },
  ];

  const loading = (label: string) => (
    <div aria-busy="true" aria-label={label} className="h-24 animate-pulse rounded-[24px] bg-surface-strong" role="status" />
  );

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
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

      <SectionCard title="My training">
        {!mine && !error ? loading("Loading my training") : null}
        {mine ? (
          <DataTable
            columns={myColumns}
            emptyState={<EmptyState description="" title="Nothing is assigned to you." />}
            getRowKey={(a) => a.id}
            rows={mine.items}
            entityLogicalName="training-mine"
          />
        ) : null}
      </SectionCard>

      {canAssign ? (
        <SectionCard title="Assigned to my people">
          <div className="grid min-w-0 gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <Button onClick={() => setPending({ kind: "assign" })}>Assign training</Button>
              <CheckboxField checked={overdueOnly} label="Overdue only" onChange={setOverdueOnly} />
            </div>
            {!team && !error ? loading("Loading assignments") : null}
            {team ? (
              <DataTable
                columns={teamColumns}
                emptyState={<EmptyState description="" title="No assignments." />}
                getRowKey={(a) => a.id}
                rows={team.items}
                entityLogicalName="training-team"
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {canAssign ? (
        <SectionCard title="Auto-assignment rules">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setPending({ kind: "rule" })}>New rule</Button>
            </div>
            {rules ? (
              <DataTable
                columns={ruleColumns}
                emptyState={<EmptyState description="" title="No rules." />}
                getRowKey={(r) => r.id}
                rows={rules}
                entityLogicalName="training-rules"
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {pending?.kind === "detail" ? (
        <DetailDialog
          act={act}
          context={context}
          id={pending.id}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === "assign" ? (
        <AssignDialog
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          options={options}
        />
      ) : null}
      {pending?.kind === "rule" ? (
        <RuleDialog
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          options={options}
        />
      ) : null}
      {pending?.kind === "reject" ? (
        <RejectDialog
          assignment={pending.assignment}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function DetailDialog({
  act,
  context,
  id,
  onClose,
}: {
  act: (id: string, verb: string, body?: unknown) => Promise<string | null>;
  context: ReturnType<typeof useFormattingContext>;
  id: string;
  onClose: () => void;
}) {
  const [item, setItem] = useState<TrainingAssignment | null>(null);
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const refresh = useCallback(async () => {
    setItem(await workRequest<TrainingAssignment>("training-assignments", `/${id}`));
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void refresh();
  }, [refresh]);

  if (!item) {
    return (
      <ActionDialog onClose={onClose} title="Training">
        <div aria-busy="true" aria-label="Loading training" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      </ActionDialog>
    );
  }
  const open = isOpenAssignment(item);
  const allDone = item.content.length > 0 && item.content.every((c) => c.done);
  const run = async (verb: string, body?: unknown) => {
    const problem = await act(item.id, verb, body);
    if (!problem) await refresh();
    return problem;
  };
  return (
    <ActionDialog
      confirmLabel="Submit"
      onClose={onClose}
      onSubmit={
        open
          ? async () => {
              const built = buildSubmitPayload({ evidenceNote: note, claimedMinutes: minutes }, item.countsAsWorkTime, allDone);
              if (!built.ok) return built.message;
              const problem = await run("submit", built.payload);
              if (!problem) onClose();
              return problem;
            }
          : undefined
      }
      title={item.title}
    >
      <p className="text-sm text-muted">
        {item.dueOn ? `Due ${calendarDateLabel(item.dueOn, context)}` : "No due date"}
        {" - "}
        {ASSIGNMENT_STATUS_LABELS[item.status]}
      </p>
      {item.rejectionReason ? (
        <p className="text-sm text-danger" role="status">
          Sent back: {item.rejectionReason}
        </p>
      ) : null}
      <ul className="grid gap-2">
        {item.content.map((c) => (
          <li className="flex flex-wrap items-center gap-3" key={c.id}>
            <span className="font-medium">
              {c.url ? (
                <a className="text-accent underline" href={c.url} rel="noreferrer noopener" target="_blank">
                  {c.title}
                </a>
              ) : (
                c.title
              )}
            </span>
            {c.done ? (
              <StatusPill tone="good">Done</StatusPill>
            ) : open ? (
              <Button onClick={() => void run("progress", { contentItemId: c.id })} variant="secondary">
                Mark done
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {open ? <QuizPanel assignmentId={item.id} onPassed={refresh} /> : null}
      {item.status === "ASSIGNED" ? (
        <div>
          <Button onClick={() => void run("start")} variant="secondary">
            Start
          </Button>
        </div>
      ) : null}
      {open ? (
        <>
          <TextAreaField label="Evidence" onChange={setNote} value={note} />
          {item.countsAsWorkTime ? (
            <TextField label="Minutes spent" onChange={setMinutes} value={minutes} />
          ) : null}
        </>
      ) : null}
    </ActionDialog>
  );
}

function AssignDialog({
  onClose,
  onDone,
  options,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
  options: AssignmentOptions;
}) {
  const [courses, setCourses] = useState<Choice[]>([]);
  const [courseId, setCourseId] = useState("");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [dueOn, setDueOn] = useState("");
  const [isMandatory, setMandatory] = useState(false);
  const [countsAsWorkTime, setWorkTime] = useState(false);
  useEffect(() => {
    void workRequest<TrainingCourseList>("training-courses", "?pageSize=100")
      .then((list) =>
        setCourses(
          list.courses
            .filter((c) => c.publishedVersion)
            .map((c) => ({ id: c.id, name: c.publishedVersion?.title ?? c.key })),
        ),
      )
      .catch(() => setCourses([]));
  }, []);
  return (
    <ActionDialog
      confirmLabel="Assign"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildAssignPayload({ courseId, employeeIds, dueOn, isMandatory, countsAsWorkTime });
        if (!built.ok) return built.message;
        const res = await workRequest<{ results: { skipped?: string }[] }>("training-assignments", "", {
          method: "POST",
          body: built.payload,
        });
        const skipped = res.results.filter((r) => r.skipped).length;
        if (skipped > 0 && skipped === res.results.length) {
          return "Everyone chosen already has this course open.";
        }
        await onDone();
        return null;
      }}
      title="Assign training"
    >
      <SelectField label="Course" onChange={setCourseId} options={asOptions(courses)} required value={courseId} />
      <MultiSelectField label="People" onChange={setEmployeeIds} options={asOptions(options.people)} required value={employeeIds} />
      <DateField label="Due date" onChange={setDueOn} value={dueOn} />
      <CheckboxField checked={isMandatory} label="Mandatory" onChange={setMandatory} />
      <CheckboxField checked={countsAsWorkTime} label="Counts as work time" onChange={setWorkTime} />
    </ActionDialog>
  );
}

function RuleDialog({
  onClose,
  onDone,
  options,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
  options: AssignmentOptions;
}) {
  const [courses, setCourses] = useState<Choice[]>([]);
  const [courseId, setCourseId] = useState("");
  const [name, setName] = useState("");
  const [roleKeys, setRoleKeys] = useState<string[]>([]);
  const [levelIds, setLevelIds] = useState<string[]>([]);
  const [onlyJoinersFrom, setJoiners] = useState("");
  const [dueInDays, setDays] = useState("30");
  const [isMandatory, setMandatory] = useState(true);
  const [countsAsWorkTime, setWorkTime] = useState(false);
  useEffect(() => {
    void workRequest<TrainingCourseList>("training-courses", "?pageSize=100")
      .then((list) =>
        setCourses(
          list.courses
            .filter((c) => c.publishedVersion)
            .map((c) => ({ id: c.id, name: c.publishedVersion?.title ?? c.key })),
        ),
      )
      .catch(() => setCourses([]));
  }, []);
  return (
    <ActionDialog
      confirmLabel="Create rule"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildRulePayload({
          courseId,
          name,
          roleKeys,
          levelIds,
          onlyJoinersFrom,
          dueInDays,
          isMandatory,
          countsAsWorkTime,
        });
        if (!built.ok) return built.message;
        await workRequest("training-rules", "", { method: "POST", body: built.payload });
        await onDone();
        return null;
      }}
      title="New auto-assignment rule"
    >
      <TextField label="Rule name" onChange={setName} required value={name} />
      <SelectField label="Course" onChange={setCourseId} options={asOptions(courses)} required value={courseId} />
      <MultiSelectField label="Roles" onChange={setRoleKeys} options={asOptions(options.roles)} value={roleKeys} />
      <MultiSelectField label="Levels" onChange={setLevelIds} options={asOptions(options.levels)} value={levelIds} />
      <DateField label="Only people hired on or after" onChange={setJoiners} value={onlyJoinersFrom} />
      <NumberField
        label="Days to finish"
        max={365}
        min={0}
        onChange={(v) => setDays(v === null ? "" : String(v))}
        value={dueInDays === "" ? null : Number(dueInDays)}
      />
      <CheckboxField checked={isMandatory} label="Mandatory" onChange={setMandatory} />
      <CheckboxField checked={countsAsWorkTime} label="Counts as work time" onChange={setWorkTime} />
    </ActionDialog>
  );
}

function RejectDialog({
  assignment,
  onClose,
  onDone,
}: {
  assignment: TrainingAssignment;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Send back"
      onClose={onClose}
      onSubmit={async () => {
        if (reason.trim().length < 3) return "Give a reason.";
        await workRequest("training-assignments", `/${assignment.id}/reject`, {
          method: "POST",
          body: { reason: reason.trim() },
        });
        await onDone();
        return null;
      }}
      title={`Send back ${assignment.title}`}
    >
      <TextAreaField label="Reason" onChange={setReason} required value={reason} />
    </ActionDialog>
  );
}
