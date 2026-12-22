"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, DateField, MultiSelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import { workRequest } from "../work/_lib/work-client";
import {
  ANNOUNCEMENT_STATUS_LABELS,
  EMPTY_FORM,
  buildAnnouncementPayload,
  formFromAnnouncement,
  type Announcement,
  type AnnouncementForm,
  type AnnouncementStatus,
  type AudienceOptions,
  type Receipts,
} from "./announcements-lib";

type Tone = "good" | "warning" | "danger" | "muted";
const TONE: Record<AnnouncementStatus, Tone> = { DRAFT: "muted", PUBLISHED: "good", ARCHIVED: "muted" };

/**
 * The notices addressed to you, and for HR the place to write, target, schedule, publish and archive
 * them and see who has read each. The API decides who a notice reaches and who may author one.
 */
export function AnnouncementsBoard({ canManage }: { canManage: boolean }) {
  const context = useFormattingContext();
  const [feed, setFeed] = useState<Announcement[] | null>(null);
  const [managed, setManaged] = useState<Announcement[] | null>(null);
  const [options, setOptions] = useState<AudienceOptions>({ departments: [], teams: [], roles: [] });
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<Announcement | null>(null);
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const [receiptsFor, setReceiptsFor] = useState<Announcement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setFeed((await workRequest<{ items: Announcement[] }>("announcements", "")).items);
      if (canManage) {
        setManaged((await workRequest<{ items: Announcement[] }>("announcements", "/manage")).items);
        setOptions(await workRequest<AudienceOptions>("announcements", "/audience-options"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string) => {
    setError(null);
    try {
      await workRequest("announcements", path, { method: "POST", body: {} });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const open = async (a: Announcement) => {
    setReading(a);
    if (a.read) return;
    try {
      await workRequest("announcements", `/${a.id}/read`, { method: "POST", body: {} });
      setFeed((rows) => rows?.map((r) => (r.id === a.id ? { ...r, read: true } : r)) ?? rows);
    } catch {
      // The notice is still shown; the receipt is retried the next time it is opened.
    }
  };

  const when = (value: string | null) => (value ? formatDateTime(value, context) : "");

  const feedColumns: DataTableColumn<Announcement>[] = [
    {
      key: "title",
      header: "Announcement",
      sortable: true,
      sortAccessor: (a) => a.title,
      searchAccessor: (a) => `${a.title} ${a.body}`,
      render: (a) => (
        <span className={a.read ? "" : "font-semibold"}>
          {a.pinned ? "Pinned: " : ""}
          {a.title}
        </span>
      ),
    },
    { key: "from", header: "From", render: (a) => a.authorName ?? "" },
    { key: "published", header: "Published", render: (a) => when(a.publishedAt) },
    {
      key: "state",
      header: "State",
      render: (a) => <StatusPill tone={a.read ? "muted" : "warning"}>{a.read ? "Read" : "Unread"}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <Button onClick={() => void open(a)} variant="secondary">
          Open
        </Button>
      ),
    },
  ];

  const manageColumns: DataTableColumn<Announcement>[] = [
    {
      key: "title",
      header: "Announcement",
      sortable: true,
      sortAccessor: (a) => a.title,
      searchAccessor: (a) => a.title,
      render: (a) => `${a.pinned ? "Pinned: " : ""}${a.title}`,
    },
    { key: "audience", header: "Audience", render: (a) => (a.audiences ?? []).map((r) => r.label).join(", ") },
    { key: "schedule", header: "Shows from", render: (a) => when(a.publishAt) },
    { key: "expires", header: "Expires", render: (a) => when(a.expiresAt) },
    { key: "reads", header: "Read by", render: (a) => String(a.readCount ?? 0) },
    {
      key: "status",
      header: "Status",
      render: (a) => <StatusPill tone={TONE[a.status]}>{ANNOUNCEMENT_STATUS_LABELS[a.status]}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          {a.status !== "ARCHIVED" ? (
            <Button onClick={() => setEditing(a)} variant="secondary">
              Edit
            </Button>
          ) : null}
          {a.status === "DRAFT" ? <Button onClick={() => void act(`/${a.id}/publish`)}>Publish</Button> : null}
          {a.status !== "ARCHIVED" ? (
            <Button onClick={() => void act(`/${a.id}/archive`)} variant="secondary">
              Archive
            </Button>
          ) : null}
          {a.status === "PUBLISHED" ? (
            <Button onClick={() => setReceiptsFor(a)} variant="secondary">
              Who has read it
            </Button>
          ) : null}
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

      <SectionCard title="For you">
        {feed ? (
          <DataTable
            columns={feedColumns}
            emptyState={<EmptyState description="" title="No announcements for you." />}
            entityLogicalName="announcements"
            getRowKey={(a) => a.id}
            rows={feed}
          />
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading announcements" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </SectionCard>

      {canManage ? (
        <SectionCard title="Manage announcements">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setEditing("new")}>New announcement</Button>
            </div>
            {managed ? (
              <DataTable
                columns={manageColumns}
                emptyState={<EmptyState description="" title="No announcements yet." />}
                entityLogicalName="announcements-manage"
                getRowKey={(a) => a.id}
                rows={managed}
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {reading ? (
        <Dialog
          footer={
            <Button onClick={() => setReading(null)} variant="secondary">
              Close
            </Button>
          }
          onClose={() => setReading(null)}
          open
          title={reading.title}
        >
          <p className="whitespace-pre-wrap text-sm text-foreground">{reading.body}</p>
        </Dialog>
      ) : null}

      {editing ? (
        <AnnouncementDialog
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await load();
          }}
          options={options}
        />
      ) : null}

      {receiptsFor ? <ReceiptsDialog announcement={receiptsFor} context={context} onClose={() => setReceiptsFor(null)} /> : null}
    </div>
  );
}

function AnnouncementDialog({
  existing,
  options,
  onClose,
  onDone,
}: {
  existing: Announcement | null;
  options: AudienceOptions;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [form, setForm] = useState<AnnouncementForm>(existing ? formFromAnnouncement(existing) : EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<AnnouncementForm>) => setForm((f) => ({ ...f, ...change }));
  const choices = (rows: Array<{ id: string; name: string }>) => rows.map((r) => ({ value: r.id, label: r.name }));

  const submit = async () => {
    const built = buildAnnouncementPayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (existing) await workRequest("announcements", `/${existing.id}`, { method: "PATCH", body: built.payload });
      else await workRequest("announcements", "", { method: "POST", body: built.payload });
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
      title={existing ? "Edit announcement" : "New announcement"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={(v) => set({ title: v })} required value={form.title} />
        <TextAreaField label="Announcement" onChange={(v) => set({ body: v })} required value={form.body} />
        <CheckboxField checked={form.pinned} label="Pin to the top" onChange={(v) => set({ pinned: v })} />
        <CheckboxField checked={form.everyone} label="Everyone" onChange={(v) => set({ everyone: v })} />
        {form.everyone ? null : (
          <>
            <MultiSelectField label="Departments" onChange={(v) => set({ departmentIds: v })} options={choices(options.departments)} value={form.departmentIds} />
            <MultiSelectField label="Teams" onChange={(v) => set({ teamIds: v })} options={choices(options.teams)} value={form.teamIds} />
            <MultiSelectField label="Roles" onChange={(v) => set({ roleIds: v })} options={choices(options.roles)} value={form.roleIds} />
          </>
        )}
        <DateField label="Show from" onChange={(v) => set({ publishOn: v })} value={form.publishOn} />
        <DateField label="Expires on" onChange={(v) => set({ expiresOn: v })} value={form.expiresOn} />
      </div>
    </Dialog>
  );
}

function ReceiptsDialog({
  announcement,
  context,
  onClose,
}: {
  announcement: Announcement;
  context: ReturnType<typeof useFormattingContext>;
  onClose: () => void;
}) {
  const [receipts, setReceipts] = useState<Receipts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<Receipts>("announcements", `/${announcement.id}/receipts`)
      .then((r) => live && setReceipts(r))
      .catch((e) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [announcement.id]);

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={`Who has read: ${announcement.title}`}
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : receipts ? (
        <div className="grid gap-3">
          <p className="text-sm">{`${receipts.readCount} of ${receipts.audienceSize} have read it.`}</p>
          <ul className="grid gap-2">
            {receipts.rows.map((r, i) => (
              <li className="flex justify-between gap-3 rounded-2xl border border-border p-3 text-sm" key={`${r.name}-${i}`}>
                <span>{r.name}</span>
                <span>{r.readAt ? formatDateTime(r.readAt, context) : "Not yet"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div aria-busy="true" aria-label="Loading receipts" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      )}
    </Dialog>
  );
}
