"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import type { CertificateType } from "../_lib/certifications";
import {
  MISS_LABELS,
  SUBJECT_KIND_LABELS,
  buildRequirementPayload,
  groupByQueue,
  type Eligibility,
  type Requirement,
  type SubjectKind,
} from "../_lib/qualifications";
import type { TrainingCourseList } from "../_lib/training";
import { workRequest } from "../_lib/work-client";

type Choice = { value: string; label: string };

/**
 * Queue qualification requirements and the caller's own readiness against them. A certification
 * manager defines and retires requirements; everyone sees whether they meet each one. The API
 * refuses the assignment itself, this only shows why.
 */
export function QualificationsManager({ canManage }: { canManage: boolean }) {
  const [mine, setMine] = useState<Eligibility | null>(null);
  const [rows, setRows] = useState<Requirement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine(await workRequest<Eligibility>("qualifications", "/eligibility"));
      if (canManage) {
        const res = await workRequest<{ items: Requirement[] }>("qualifications", "/requirements?includeArchived=true");
        setRows(res.items);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const toggle = async (r: Requirement) => {
    try {
      await workRequest("qualifications", `/requirements/${r.id}/${r.isActive ? "archive" : "restore"}`, {
        method: "POST",
        body: {},
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const columns: DataTableColumn<Requirement>[] = [
    { key: "queue", header: "Queue", sortable: true, sortAccessor: (r) => r.queueName, searchAccessor: (r) => `${r.queueName} ${r.subjectName}`, render: (r) => r.queueName },
    { key: "kind", header: "Kind", render: (r) => SUBJECT_KIND_LABELS[r.subjectKind] },
    { key: "subject", header: "Requires", render: (r) => r.subjectName },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusPill tone={r.isActive ? "good" : "muted"}>{r.isActive ? "Active" : "Archived"}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <Button onClick={() => void toggle(r)} variant="secondary">
          {r.isActive ? "Archive" : "Restore"}
        </Button>
      ),
    },
  ];

  const groups = mine ? groupByQueue(mine.requirements) : [];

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

      <SectionCard title="My readiness">
        {!mine && !error ? (
          <div aria-busy="true" aria-label="Loading readiness" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
        {mine && groups.length === 0 ? <EmptyState description="" title="No queue asks for a qualification." /> : null}
        <div className="grid gap-4">
          {groups.map((g) => (
            <section aria-label={`Queue ${g.queueName}`} className="grid gap-2 rounded-2xl border border-border p-4" key={g.queueId}>
              <h4 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                {g.queueName}
                <StatusPill tone={g.ready ? "good" : "warning"}>{g.ready ? "Qualified" : "Not yet qualified"}</StatusPill>
              </h4>
              <ul className="grid gap-1 text-sm">
                {g.rows.map((r) => (
                  <li className="flex flex-wrap items-center gap-2" key={r.requirementId}>
                    <span>{`${SUBJECT_KIND_LABELS[r.subjectKind]}: ${r.subjectName}`}</span>
                    <StatusPill tone={r.met ? "good" : "danger"}>{r.met ? "Met" : MISS_LABELS[r.reason]}</StatusPill>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </SectionCard>

      {canManage ? (
        <SectionCard title="Queue requirements">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setAdding(true)}>Add requirement</Button>
            </div>
            {rows ? (
              <DataTable
                columns={columns}
                emptyState={<EmptyState description="" title="No requirements." />}
                entityLogicalName="qualification-requirements"
                getRowKey={(r) => r.id}
                rows={rows}
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {adding ? (
        <AddDialog
          onClose={() => setAdding(false)}
          onDone={async () => {
            setAdding(false);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [queues, setQueues] = useState<Choice[]>([]);
  const [types, setTypes] = useState<Choice[]>([]);
  const [courses, setCourses] = useState<Choice[]>([]);
  const [queueId, setQueueId] = useState("");
  const [kind, setKind] = useState<SubjectKind | "">("");
  const [subjectId, setSubjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const q = await workRequest<Array<{ id: string; name: string }>>("work-queues", "");
        setQueues(q.map((x) => ({ value: x.id, label: x.name })));
        const t = await workRequest<{ items: CertificateType[] }>("certification-types", "");
        setTypes(t.items.filter((x) => !x.isArchived).map((x) => ({ value: x.id, label: x.name })));
        const c = await workRequest<TrainingCourseList>("training-courses", "?pageSize=100");
        setCourses(
          c.courses
            .filter((x) => !x.isArchived)
            .map((x) => ({ value: x.id, label: x.publishedVersion?.title ?? x.key })),
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "The request failed.");
      }
    })();
  }, []);

  const submit = async () => {
    const built = buildRequirementPayload({ queueId, subjectKind: kind, subjectId });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("qualifications", "/requirements", { method: "POST", body: built.payload });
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
            Add
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Add requirement"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <SelectField label="Queue" onChange={setQueueId} options={queues} required value={queueId} />
        <SelectField
          label="Kind"
          onChange={(v) => {
            setKind(v as SubjectKind | "");
            setSubjectId("");
          }}
          options={[
            { value: "CERTIFICATION_TYPE", label: SUBJECT_KIND_LABELS.CERTIFICATION_TYPE },
            { value: "TRAINING_COURSE", label: SUBJECT_KIND_LABELS.TRAINING_COURSE },
          ]}
          required
          value={kind}
        />
        <SelectField
          label="Required"
          onChange={setSubjectId}
          options={kind === "TRAINING_COURSE" ? courses : kind === "CERTIFICATION_TYPE" ? types : []}
          required
          value={subjectId}
        />
      </div>
    </Dialog>
  );
}
