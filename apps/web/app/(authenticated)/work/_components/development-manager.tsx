"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../_lib/calendar-date";
import type { CertificateType } from "../_lib/certifications";
import {
  APPLICATION_STATUS_LABELS,
  NO_LINK,
  PLAN_STATUS_LABELS,
  buildOpportunityPayload,
  buildPlanPayload,
  buildReviewPayload,
  stepFromItem,
  type Application,
  type Opportunity,
  type Plan,
  type PlanStatus,
  type StepForm,
} from "../_lib/development";
import type { TrainingCourseList } from "../_lib/training";
import { workRequest } from "../_lib/work-client";

type Choice = { value: string; label: string };
type Tone = "good" | "warning" | "danger" | "muted";

const PLAN_TONE: Record<PlanStatus, Tone> = {
  DRAFT: "muted",
  SUBMITTED: "warning",
  APPROVED: "good",
  REJECTED: "danger",
  ARCHIVED: "muted",
};

type ReviewTarget = { kind: "plan" | "application"; id: string; decision: "APPROVE" | "REJECT"; label: string };

/**
 * Development plans and internal opportunities. A person drafts and submits their own plan and
 * applies for opportunities; their manager (or HR) decides. The API enforces who may decide and
 * refuses a self-decision, this only shows the actions the API says are open.
 */
export function DevelopmentManager({ canManage, canSubmit }: { canManage: boolean; canSubmit: boolean }) {
  const context = useFormattingContext();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [toReview, setToReview] = useState<Plan[]>([]);
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(null);
  const [mine, setMine] = useState<Application[]>([]);
  const [appsToReview, setAppsToReview] = useState<Application[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [reviewing, setReviewing] = useState<ReviewTarget | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setPlans((await workRequest<{ items: Plan[] }>("development", "/plans?mine=true&pageSize=100")).items);
      const submitted = await workRequest<{ items: Plan[] }>("development", "/plans?status=SUBMITTED&pageSize=100");
      setToReview(submitted.items.filter((p) => p.canReview));
      setOpportunities((await workRequest<{ items: Opportunity[] }>("development", "/opportunities")).items);
      setMine((await workRequest<{ items: Application[] }>("development", "/applications?mine=true")).items);
      const open = await workRequest<{ items: Application[] }>("development", "/applications?status=APPLIED");
      setAppsToReview(open.items.filter((a) => a.canReview));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string, body: object = {}) => {
    setError(null);
    try {
      await workRequest("development", path, { method: "POST", body });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const day = (value: string | null) => (value ? calendarDateLabel(value, context) : "No date");

  const planColumns: DataTableColumn<Plan>[] = [
    { key: "title", header: "Plan", sortable: true, sortAccessor: (p) => p.title, searchAccessor: (p) => p.title, render: (p) => p.title },
    { key: "steps", header: "Steps", render: (p) => String(p.items.length) },
    {
      key: "status",
      header: "Status",
      render: (p) => <StatusPill tone={PLAN_TONE[p.status]}>{PLAN_STATUS_LABELS[p.status]}</StatusPill>,
    },
    { key: "note", header: "Reviewer note", render: (p) => p.reviewNote ?? "" },
    {
      key: "actions",
      header: "Actions",
      render: (p) => (
        <div className="flex flex-wrap gap-2">
          {p.canEdit ? (
            <Button onClick={() => setEditing(p)} variant="secondary">
              Edit
            </Button>
          ) : null}
          {p.canEdit && p.items.length > 0 ? (
            <Button onClick={() => void act(`/plans/${p.id}/submit`)}>Submit</Button>
          ) : null}
          {p.status !== "ARCHIVED" ? (
            <Button onClick={() => void act(`/plans/${p.id}/archive`)} variant="secondary">
              Archive
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const reviewColumns: DataTableColumn<Plan>[] = [
    { key: "who", header: "Person", sortable: true, sortAccessor: (p) => p.employeeName, searchAccessor: (p) => `${p.employeeName} ${p.title}`, render: (p) => p.employeeName },
    { key: "title", header: "Plan", render: (p) => p.title },
    {
      key: "steps",
      header: "Steps",
      render: (p) => (
        <ul className="grid gap-1 text-sm">
          {p.items.map((i) => (
            <li key={i.id}>{i.title}</li>
          ))}
        </ul>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (p) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setReviewing({ kind: "plan", id: p.id, decision: "APPROVE", label: p.title })}>Approve</Button>
          <Button onClick={() => setReviewing({ kind: "plan", id: p.id, decision: "REJECT", label: p.title })} variant="secondary">
            Send back
          </Button>
        </div>
      ),
    },
  ];

  const appFor = (opportunityId: string) => mine.find((a) => a.opportunityId === opportunityId);

  const opportunityColumns: DataTableColumn<Opportunity>[] = [
    { key: "title", header: "Opportunity", sortable: true, sortAccessor: (o) => o.title, searchAccessor: (o) => `${o.title} ${o.queueName ?? ""}`, render: (o) => o.title },
    { key: "queue", header: "Queue", render: (o) => o.queueName ?? "" },
    { key: "closes", header: "Closes", render: (o) => (o.closesOn ? day(o.closesOn) : "") },
    {
      key: "status",
      header: "Status",
      render: (o) => <StatusPill tone={o.status === "OPEN" ? "good" : "muted"}>{o.status === "OPEN" ? "Open" : "Closed"}</StatusPill>,
    },
    {
      key: "mine",
      header: "My application",
      render: (o) => (o.myApplicationStatus ? APPLICATION_STATUS_LABELS[o.myApplicationStatus] : ""),
    },
    ...(canManage ? [{ key: "count", header: "Applicants", render: (o: Opportunity) => String(o.applicationCount) }] : []),
    {
      key: "actions",
      header: "Actions",
      render: (o) => {
        const mineApp = appFor(o.id);
        const applied = mineApp?.status === "APPLIED";
        return (
          <div className="flex flex-wrap gap-2">
            {canSubmit && o.status === "OPEN" && !applied && mineApp?.status !== "APPROVED" && mineApp?.status !== "DECLINED" ? (
              <Button onClick={() => void act(`/opportunities/${o.id}/apply`)}>Apply</Button>
            ) : null}
            {applied && mineApp ? (
              <Button onClick={() => void act(`/applications/${mineApp.id}/withdraw`)} variant="secondary">
                Withdraw
              </Button>
            ) : null}
            {canManage ? (
              <Button onClick={() => void act(`/opportunities/${o.id}/${o.status === "OPEN" ? "close" : "reopen"}`)} variant="secondary">
                {o.status === "OPEN" ? "Close" : "Reopen"}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  const appColumns: DataTableColumn<Application>[] = [
    { key: "who", header: "Applicant", sortable: true, sortAccessor: (a) => a.employeeName, searchAccessor: (a) => `${a.employeeName} ${a.opportunityTitle}`, render: (a) => a.employeeName },
    { key: "opp", header: "Opportunity", render: (a) => a.opportunityTitle },
    { key: "note", header: "Note", render: (a) => a.note ?? "" },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setReviewing({ kind: "application", id: a.id, decision: "APPROVE", label: a.opportunityTitle })}>Approve</Button>
          <Button onClick={() => setReviewing({ kind: "application", id: a.id, decision: "REJECT", label: a.opportunityTitle })} variant="secondary">
            Decline
          </Button>
        </div>
      ),
    },
  ];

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

      <SectionCard title="My plans">
        <div className="grid min-w-0 gap-4">
          {canSubmit ? (
            <div>
              <Button onClick={() => setEditing("new")}>New plan</Button>
            </div>
          ) : null}
          {plans ? (
            <DataTable
              columns={planColumns}
              emptyState={<EmptyState description="" title="No plans yet." />}
              entityLogicalName="development-plans"
              getRowKey={(p) => p.id}
              rows={plans}
            />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading plans" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      {toReview.length > 0 ? (
        <SectionCard title="Plans to review">
          <div aria-label="Plans to review" role="region">
            <DataTable columns={reviewColumns} entityLogicalName="development-plans-review" getRowKey={(p) => p.id} rows={toReview} />
          </div>
        </SectionCard>
      ) : null}

      <SectionCard title="Opportunities">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div>
              <Button onClick={() => setPublishing(true)}>Add opportunity</Button>
            </div>
          ) : null}
          {opportunities ? (
            <DataTable
              columns={opportunityColumns}
              emptyState={<EmptyState description="" title="No opportunities." />}
              entityLogicalName="internal-opportunities"
              getRowKey={(o) => o.id}
              rows={opportunities}
            />
          ) : null}
        </div>
      </SectionCard>

      {appsToReview.length > 0 ? (
        <SectionCard title="Applications to review">
          <div aria-label="Applications to review" role="region">
            <DataTable columns={appColumns} entityLogicalName="opportunity-applications" getRowKey={(a) => a.id} rows={appsToReview} />
          </div>
        </SectionCard>
      ) : null}

      {editing ? (
        <PlanDialog
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await load();
          }}
        />
      ) : null}
      {publishing ? (
        <OpportunityDialog
          onClose={() => setPublishing(false)}
          onDone={async () => {
            setPublishing(false);
            await load();
          }}
        />
      ) : null}
      {reviewing ? (
        <ReviewDialog
          onClose={() => setReviewing(null)}
          onDone={async () => {
            setReviewing(null);
            await load();
          }}
          target={reviewing}
        />
      ) : null}
    </div>
  );
}

function PlanDialog({ existing, onClose, onDone }: { existing: Plan | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [title, setTitle] = useState(existing?.title ?? "");
  const [goal, setGoal] = useState(existing?.goal ?? "");
  const [steps, setSteps] = useState<StepForm[]>(existing ? existing.items.map(stepFromItem) : []);
  const [links, setLinks] = useState<Choice[]>([{ value: NO_LINK, label: "No link" }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const c = await workRequest<TrainingCourseList>("training-courses", "?pageSize=100");
        const t = await workRequest<{ items: CertificateType[] }>("certification-types", "");
        setLinks([
          { value: NO_LINK, label: "No link" },
          ...c.courses.filter((x) => !x.isArchived).map((x) => ({ value: `course:${x.id}`, label: `Course: ${x.publishedVersion?.title ?? x.key}` })),
          ...t.items.filter((x) => !x.isArchived).map((x) => ({ value: `type:${x.id}`, label: `Certificate: ${x.name}` })),
        ]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The request failed.");
      }
    })();
  }, []);

  const patch = (index: number, change: Partial<StepForm>) =>
    setSteps((all) => all.map((s, i) => (i === index ? { ...s, ...change } : s)));

  const submit = async () => {
    const built = buildPlanPayload({ title, goal, steps });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (existing) await workRequest("development", `/plans/${existing.id}`, { method: "PUT", body: built.payload });
      else await workRequest("development", "/plans", { method: "POST", body: built.payload });
      await onDone();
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
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit plan" : "New plan"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={setTitle} required value={title} />
        <TextAreaField label="Goal" onChange={setGoal} value={goal} />
        {steps.map((s, i) => (
          <fieldset className="grid gap-3 rounded-2xl border border-border p-3" key={i}>
            <legend className="px-1 text-sm font-semibold">{`Step ${i + 1}`}</legend>
            <TextField label={`Step ${i + 1} title`} onChange={(v) => patch(i, { title: v })} required value={s.title} />
            <SelectField label={`Step ${i + 1} link`} onChange={(v) => patch(i, { link: v })} options={links} value={s.link} />
            <DateField label={`Step ${i + 1} target date`} onChange={(v) => patch(i, { targetDate: v })} value={s.targetDate} />
            <div>
              <Button onClick={() => setSteps((all) => all.filter((_, j) => j !== i))} variant="secondary">
                {`Remove step ${i + 1}`}
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button onClick={() => setSteps((all) => [...all, { title: "", link: NO_LINK, targetDate: "" }])} variant="secondary">
            Add step
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function OpportunityDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [queueId, setQueueId] = useState("");
  const [closesOn, setClosesOn] = useState("");
  const [queues, setQueues] = useState<Choice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const q = await workRequest<Array<{ id: string; name: string }>>("work-queues", "");
        setQueues(q.map((x) => ({ value: x.id, label: x.name })));
      } catch (e) {
        setError(e instanceof Error ? e.message : "The request failed.");
      }
    })();
  }, []);

  const submit = async () => {
    const built = buildOpportunityPayload({ title, description, queueId, closesOn });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("development", "/opportunities", { method: "POST", body: built.payload });
      await onDone();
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
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Publish
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Add opportunity"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={setTitle} required value={title} />
        <TextAreaField label="Description" onChange={setDescription} value={description} />
        <SelectField label="Queue" onChange={setQueueId} options={queues} value={queueId} />
        <DateField label="Closes on" onChange={setClosesOn} value={closesOn} />
      </div>
    </Dialog>
  );
}

function ReviewDialog({ target, onClose, onDone }: { target: ReviewTarget; onClose: () => void; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approving = target.decision === "APPROVE";

  const submit = async () => {
    const built = buildReviewPayload(target.decision, note);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const path = target.kind === "plan" ? `/plans/${target.id}/review` : `/applications/${target.id}/review`;
      await workRequest("development", path, { method: "POST", body: built.payload });
      await onDone();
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
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            {approving ? "Approve" : target.kind === "plan" ? "Send back" : "Decline"}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={`${approving ? "Approve" : target.kind === "plan" ? "Send back" : "Decline"}: ${target.label}`}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextAreaField label="Note" onChange={setNote} required={!approving} value={note} />
      </div>
    </Dialog>
  );
}
