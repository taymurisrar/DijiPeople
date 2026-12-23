"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, MultiSelectField, SelectField, TextAreaField, TextField, TimeField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import { workRequest } from "../work/_lib/work-client";
import {
  EVENT_LABELS,
  SLA_LABELS,
  STATUS_LABELS,
  minuteLabel,
  parseMinute,
  slaTone,
  statusTone,
  type CaseDetail,
  type CaseRow,
  type Options,
  type QueueRow,
} from "./cases-lib";

const RES = "service-cases" as const;
const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");
type Ctx = ReturnType<typeof useFormattingContext>;

/**
 * Your own cases; for the people who handle a queue, that queue's cases; for the people who run the
 * service desk, the queues, who is in them, where each request type goes and every case. The API decides
 * who sees what: a handler sees their own queues only, and the requester never receives an internal note.
 */
export function CasesBoard({ canHandle, canManage }: { canHandle: boolean; canManage: boolean }) {
  const context = useFormattingContext();
  const [mine, setMine] = useState<CaseRow[] | null>(null);
  const [queue, setQueue] = useState<CaseRow[] | null>(null);
  const [all, setAll] = useState<CaseRow[] | null>(null);
  const [queues, setQueues] = useState<QueueRow[] | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ id: string; handle: boolean } | null>(null);
  const [queueDialog, setQueueDialog] = useState<QueueRow | "new" | null>(null);
  const [membersDialog, setMembersDialog] = useState<QueueRow | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine((await workRequest<{ items: CaseRow[] }>(RES, "/mine")).items);
      if (canHandle) setQueue((await workRequest<{ items: CaseRow[] }>(RES, "/queue")).items);
      if (canManage) {
        setAll((await workRequest<{ items: CaseRow[] }>(RES, "/manage/cases")).items);
        setQueues((await workRequest<{ items: QueueRow[] }>(RES, "/manage/queues")).items);
        setOptions(await workRequest<Options>(RES, "/manage/options"));
      }
    } catch (e) {
      setError(failure(e));
    }
  }, [canHandle, canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const setRoute = async (typeId: string, queueId: string) => {
    setError(null);
    try {
      setOptions(await workRequest<Options>(RES, `/manage/routes/${typeId}`, { method: "PUT", body: { queueId: queueId || null } }));
      await load();
    } catch (e) {
      setError(failure(e));
    }
  };

  const when = (v: string | null) => (v ? formatDateTime(v, context) : "");

  const caseColumns = (handle: boolean, withRequester: boolean): DataTableColumn<CaseRow>[] => [
    { key: "no", header: "Case", sortable: true, sortAccessor: (r) => r.caseNumber, searchAccessor: (r) => `${r.caseNumber} ${r.subject}`, render: (r) => `#${r.caseNumber} ${r.subject}` },
    ...(withRequester
      ? ([
          { key: "who", header: "Requested by", sortable: true, sortAccessor: (r) => r.requester ?? "", searchAccessor: (r) => r.requester ?? "", render: (r) => r.requester ?? "" },
          { key: "queue", header: "Queue", render: (r) => r.queue?.name ?? "Not routed" },
          { key: "owner", header: "Owner", render: (r) => r.owner ?? "Unassigned" },
        ] as DataTableColumn<CaseRow>[])
      : []),
    { key: "when", header: "Submitted", render: (r) => when(r.submittedAt) },
    { key: "status", header: "Status", render: (r) => <StatusPill tone={statusTone(r.status)}>{STATUS_LABELS[r.status]}</StatusPill> },
    { key: "sla", header: "Service level", render: (r) => <StatusPill tone={slaTone(r.sla.state)}>{SLA_LABELS[r.sla.state]}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <Button onClick={() => setViewing({ id: r.id, handle })} variant="secondary">
          {`Open case ${r.caseNumber}`}
        </Button>
      ),
    },
  ];

  const queueColumns: DataTableColumn<QueueRow>[] = [
    { key: "name", header: "Queue", sortable: true, sortAccessor: (q) => q.name, searchAccessor: (q) => q.name, render: (q) => q.name },
    { key: "state", header: "State", render: (q) => <StatusPill tone={q.isActive ? "good" : "muted"}>{`${q.isDefault ? "Default, " : ""}${q.isActive ? "Active" : "Inactive"}`}</StatusPill> },
    { key: "hours", header: "Working hours", render: (q) => `${minuteLabel(q.startMinute)} to ${minuteLabel(q.endMinute)}` },
    { key: "members", header: "People", render: (q) => q.members.map((m) => `${m.name ?? "Unknown"}${m.role === "LEAD" ? " (lead)" : ""}`).join(", ") },
    { key: "cases", header: "Cases", render: (q) => String(q.caseCount) },
    {
      key: "actions",
      header: "Actions",
      render: (q) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setQueueDialog(q)} variant="secondary">
            {`Edit ${q.name}`}
          </Button>
          <Button onClick={() => setMembersDialog(q)} variant="secondary">
            {`People in ${q.name}`}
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

      <SectionCard title="My cases">
        {mine ? (
          <DataTable columns={caseColumns(false, false)} emptyState={<EmptyState description="" title="No cases yet." />} entityLogicalName="service-cases-mine" getRowKey={(r) => r.id} rows={mine} />
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading your cases" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </SectionCard>

      {canHandle ? (
        <SectionCard title="Case queue">
          {queue ? (
            <DataTable columns={caseColumns(true, true)} emptyState={<EmptyState description="" title="Nothing in your queues." />} entityLogicalName="service-cases-queue" getRowKey={(r) => r.id} rows={queue} />
          ) : null}
        </SectionCard>
      ) : null}

      {canManage ? (
        <>
          <SectionCard title="Queues">
            <div className="grid min-w-0 gap-4">
              <div>
                <Button onClick={() => setQueueDialog("new")}>New queue</Button>
              </div>
              {queues ? (
                <DataTable columns={queueColumns} emptyState={<EmptyState description="" title="No queues yet." />} entityLogicalName="service-case-queues" getRowKey={(q) => q.id} rows={queues} />
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title="Where requests go">
            {options && queues ? (
              <div className="grid gap-4 md:grid-cols-2">
                {options.types.map((t) => (
                  <SelectField
                    key={t.id}
                    label={t.name}
                    onChange={(v) => void setRoute(t.id, v)}
                    options={[{ value: "", label: "Default queue" }, ...queues.filter((q) => q.isActive).map((q) => ({ value: q.id, label: q.name }))]}
                    value={t.queueId ?? ""}
                  />
                ))}
              </div>
            ) : null}
          </SectionCard>
          <SectionCard title="All cases">
            {all ? (
              <DataTable columns={caseColumns(true, true)} emptyState={<EmptyState description="" title="No cases yet." />} entityLogicalName="service-cases-all" getRowKey={(r) => r.id} rows={all} />
            ) : null}
          </SectionCard>
        </>
      ) : null}

      {viewing ? (
        <CaseDialog
          canManage={canManage}
          context={context}
          handle={viewing.handle}
          id={viewing.id}
          onChanged={load}
          onClose={() => setViewing(null)}
          queues={queues ?? []}
          people={options?.people ?? []}
        />
      ) : null}
      {queueDialog ? (
        <QueueDialog
          existing={queueDialog === "new" ? null : queueDialog}
          onClose={() => setQueueDialog(null)}
          onDone={async () => {
            setQueueDialog(null);
            await load();
          }}
        />
      ) : null}
      {membersDialog && options ? (
        <MembersDialog
          onClose={() => setMembersDialog(null)}
          onDone={async () => {
            setMembersDialog(null);
            await load();
          }}
          people={options.people}
          queue={membersDialog}
        />
      ) : null}
    </div>
  );
}

function CaseDialog({
  id,
  handle,
  canManage,
  context,
  queues,
  people,
  onClose,
  onChanged,
}: {
  id: string;
  handle: boolean;
  canManage: boolean;
  context: Ctx;
  queues: QueueRow[];
  people: { id: string; name: string }[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const base = handle ? `/handle/${id}` : `/mine/${id}`;
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const [resolution, setResolution] = useState("");
  const [internalFile, setInternalFile] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setDetail(await workRequest<CaseDetail>(RES, base));
    } catch (e) {
      setError(failure(e));
    }
  }, [base]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void refresh();
  }, [refresh]);

  const act = async (path: string, body: unknown = {}, method: "POST" | "PUT" = "POST") => {
    setBusy(true);
    setError(null);
    try {
      setDetail(await workRequest<CaseDetail>(RES, path, { method, body }));
      await onChanged();
      return true;
    } catch (e) {
      setError(failure(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    // Cleared before the round trip, so what is typed next is never wiped by the late reply.
    const body = text;
    setText("");
    const ok = await act(`${base}/comments`, handle ? { body, internal } : { body });
    if (!ok) setText((current) => current || body);
  };

  const upload = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      if (handle) form.append("visibility", internalFile ? "INTERNAL" : "REQUESTER");
      const response = await fetch(`/api/${RES}${base}/attachments`, { method: "POST", body: form, cache: "no-store" });
      if (!response.ok) {
        const problem = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(problem.message ?? "The file could not be added.");
      }
      setDetail((await response.json()) as CaseDetail);
      await onChanged();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const live = detail ? ["OPEN", "IN_PROGRESS", "PENDING_REQUESTER"].includes(detail.status) : false;
  const canReply = detail ? (handle ? !["CLOSED", "CANCELLED"].includes(detail.status) : (detail.can?.comment ?? false)) : false;
  const canAttach = detail ? (handle ? !["CLOSED", "CANCELLED"].includes(detail.status) : (detail.can?.attach ?? false)) : false;

  return (
    <Dialog busy={busy} footer={<Button onClick={onClose}>Close</Button>} onClose={onClose} open title={detail ? `Case #${detail.caseNumber}: ${detail.subject}` : "Case"}>
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {detail ? (
          <>
            <div className="flex flex-wrap gap-2">
              <StatusPill tone={statusTone(detail.status)}>{STATUS_LABELS[detail.status]}</StatusPill>
              <StatusPill tone={slaTone(detail.sla.state)}>{SLA_LABELS[detail.sla.state]}</StatusPill>
              {detail.sla.dueAt ? <span className="text-sm">{`Due ${formatDateTime(detail.sla.dueAt, context)}`}</span> : null}
            </div>
            {handle ? (
              <dl className="grid gap-1 text-sm">
                <div>
                  <dt className="inline font-semibold">Requested by </dt>
                  <dd className="inline">{detail.requester ?? ""}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">Queue </dt>
                  <dd className="inline">{detail.queue?.name ?? "Not routed"}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">Owner </dt>
                  <dd className="inline">{detail.owner?.name ?? "Unassigned"}</dd>
                </div>
              </dl>
            ) : null}
            {detail.request ? (
              <dl className="grid gap-1 text-sm">
                {detail.request.form.map((f) => (
                  <div key={f.key}>
                    <dt className="inline font-semibold">{`${f.label} `}</dt>
                    <dd className="inline">{String(detail.request?.answers[f.key] ?? "")}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {detail.resolution ? <p className="text-sm">{`Resolution: ${detail.resolution}`}</p> : null}

            <ol className="grid gap-2" aria-label="History">
              {detail.events.map((e) => (
                <li className="rounded-xl border border-border p-3 text-sm" key={e.id}>
                  <p className="font-semibold">
                    {`${EVENT_LABELS[e.kind] ?? e.kind}${e.by ? `, ${e.by === "YOU" ? "you" : e.by === "SERVICE_TEAM" ? "the service team" : e.by}` : ""}`}
                    {e.visibility === "INTERNAL" ? " (internal)" : ""}
                  </p>
                  {e.body ? <p>{e.body}</p> : null}
                  <p className="text-xs">{formatDateTime(e.createdAt, context)}</p>
                </li>
              ))}
            </ol>

            {detail.attachments.length ? (
              <ul className="grid gap-1 text-sm" aria-label="Files">
                {detail.attachments.map((a) => (
                  <li key={a.id}>
                    <a className="underline" href={`/api/${RES}${base}/attachments/${a.id}`}>
                      {a.fileName}
                    </a>
                    {a.visibility === "INTERNAL" ? " (internal)" : ""}
                  </li>
                ))}
              </ul>
            ) : null}

            {canReply ? (
              <div className="grid gap-3">
                <TextAreaField label={handle ? "Reply or note" : "Your reply"} onChange={setText} value={text} />
                {handle ? <CheckboxField checked={internal} label="Internal note, not shown to the requester" onChange={setInternal} /> : null}
                <div>
                  <Button disabled={!text.trim()} loading={busy} onClick={() => void send()}>
                    Send
                  </Button>
                </div>
              </div>
            ) : null}

            {canAttach ? (
              <div className="grid gap-2">
                {handle ? <CheckboxField checked={internalFile} label="Internal file, not shown to the requester" onChange={setInternalFile} /> : null}
                <label className="grid gap-1 text-sm font-medium">
                  Add a file
                  <input disabled={busy} onChange={(e) => void upload(e.target.files?.[0] ?? null)} type="file" />
                </label>
              </div>
            ) : null}

            {!handle ? (
              <div className="flex flex-wrap gap-2">
                {detail.can?.confirm ? (
                  <Button loading={busy} onClick={() => void act(`${base}/confirm`)}>
                    Confirm it is resolved
                  </Button>
                ) : null}
                {detail.can?.reopen ? (
                  <Button loading={busy} onClick={() => void act(`${base}/reopen`, {})} variant="secondary">
                    Reopen
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="grid gap-3">
                {live && !detail.owner ? (
                  <div>
                    <Button loading={busy} onClick={() => void act(`${base}/claim`)}>
                      Take this case
                    </Button>
                  </div>
                ) : null}
                {live ? (
                  <div className="flex flex-wrap gap-2">
                    {detail.status !== "IN_PROGRESS" ? (
                      <Button loading={busy} onClick={() => void act(`${base}/status`, { status: "IN_PROGRESS" })} variant="secondary">
                        Mark in progress
                      </Button>
                    ) : null}
                    {detail.status !== "PENDING_REQUESTER" ? (
                      <Button loading={busy} onClick={() => void act(`${base}/status`, { status: "PENDING_REQUESTER" })} variant="secondary">
                        Wait for requester
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {live ? (
                  <div className="grid gap-2">
                    <TextAreaField label="How it was resolved" onChange={setResolution} value={resolution} />
                    <div>
                      <Button disabled={!resolution.trim()} loading={busy} onClick={() => void act(`${base}/status`, { status: "RESOLVED", resolution })}>
                        Resolve
                      </Button>
                    </div>
                  </div>
                ) : null}
                {detail.status === "RESOLVED" ? (
                  <div>
                    <Button loading={busy} onClick={() => void act(`${base}/status`, { status: "IN_PROGRESS" })} variant="secondary">
                      Reopen the work
                    </Button>
                  </div>
                ) : null}
                {live && detail.queue ? (
                  <SelectField
                    label="Assign to"
                    onChange={(v) => v && void act(`${base}/assign`, { userId: v })}
                    options={[{ value: "", label: "Choose a person" }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
                    value={detail.owner?.id ?? ""}
                  />
                ) : null}
                {live && canManage ? (
                  <SelectField
                    label="Move to queue"
                    onChange={(v) => v && void act(`/manage/cases/${id}/requeue`, { queueId: v })}
                    options={[{ value: "", label: "Choose a queue" }, ...queues.filter((q) => q.isActive).map((q) => ({ value: q.id, label: q.name }))]}
                    value={detail.queue?.id ?? ""}
                  />
                ) : null}
              </div>
            )}
          </>
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading the case" className="h-24 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </div>
    </Dialog>
  );
}

function QueueDialog({ existing, onClose, onDone }: { existing: QueueRow | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [start, setStart] = useState(minuteLabel(existing?.startMinute ?? 540));
  const [end, setEnd] = useState(minuteLabel(existing?.endMinute ?? 1020));
  const [isDefault, setIsDefault] = useState(existing?.isDefault ?? false);
  const [isActive, setIsActive] = useState(existing?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const startMinute = parseMinute(start);
    const endMinute = parseMinute(end);
    if (startMinute === null || endMinute === null || endMinute <= startMinute) {
      setError("The working day must end after it starts.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = { name, description, isDefault, isActive, startMinute, endMinute };
      await workRequest(RES, existing ? `/manage/queues/${existing.id}` : "/manage/queues", { method: existing ? "PATCH" : "POST", body });
      await onDone();
    } catch (e) {
      setError(failure(e));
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
          <Button disabled={!name.trim()} loading={busy} onClick={() => void save()}>
            Save queue
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? `Edit ${existing.name}` : "New queue"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Name" maxLength={80} onChange={setName} required value={name} />
        <TextField label="Description" maxLength={500} onChange={setDescription} value={description} />
        <div className="grid gap-4 md:grid-cols-2">
          <TimeField label="Working day starts" onChange={setStart} value={start} />
          <TimeField label="Working day ends" onChange={setEnd} value={end} />
        </div>
        <CheckboxField checked={isDefault} label="Default queue" onChange={setIsDefault} />
        <CheckboxField checked={isActive} label="Active" onChange={setIsActive} />
      </div>
    </Dialog>
  );
}

function MembersDialog({ queue, people, onClose, onDone }: { queue: QueueRow; people: { id: string; name: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const [handlers, setHandlers] = useState(queue.members.filter((m) => m.role === "HANDLER").map((m) => m.userId));
  const [leads, setLeads] = useState(queue.members.filter((m) => m.role === "LEAD").map((m) => m.userId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = people.map((p) => ({ value: p.id, label: p.name }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const members = [...leads.map((userId) => ({ userId, role: "LEAD" })), ...handlers.filter((u) => !leads.includes(u)).map((userId) => ({ userId, role: "HANDLER" }))];
      await workRequest(RES, `/manage/queues/${queue.id}/members`, { method: "PUT", body: { members } });
      await onDone();
    } catch (e) {
      setError(failure(e));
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
          <Button loading={busy} onClick={() => void save()}>
            Save people
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={`People in ${queue.name}`}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <MultiSelectField label="Leads" onChange={setLeads} options={options} value={leads} />
        <MultiSelectField label="Handlers" onChange={setHandlers} options={options} value={handlers} />
      </div>
    </Dialog>
  );
}
