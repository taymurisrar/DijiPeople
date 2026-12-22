"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, DateField, MultiSelectField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatCalendarDate, formatDateTime } from "@/lib/formatting-context";
import { workRequest } from "../work/_lib/work-client";
import { SignaturePad } from "./signature-pad";
import {
  CAMPAIGN_STATUS_LABELS,
  EMPTY_CAMPAIGN_FORM,
  EMPTY_SIGNATURE,
  buildAcknowledgePayload,
  buildCampaignPayload,
  type AudienceOptions,
  type CampaignDetail,
  type CampaignForm,
  type CampaignItem,
  type CampaignStatus,
  type MineDetail,
  type MineItem,
  type SignatureForm,
} from "./acknowledgements-lib";

type Tone = "good" | "warning" | "danger" | "muted";
const TONE: Record<CampaignStatus, Tone> = { ACTIVE: "good", CLOSED: "muted", SUPERSEDED: "muted" };
const RES = "policy-acknowledgements" as const;
const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");

/**
 * The policies you are asked to acknowledge, and for HR the place to launch a request for a policy,
 * remind the people who have not acknowledged, close it or move it to a newer version. The API decides
 * who a request reaches and what an acknowledgement records.
 */
export function AcknowledgementsBoard({ canManage }: { canManage: boolean }) {
  const context = useFormattingContext();
  const [mine, setMine] = useState<MineItem[] | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine((await workRequest<{ items: MineItem[] }>(RES, "/mine")).items);
      if (canManage) setCampaigns((await workRequest<{ items: CampaignItem[] }>(RES, "/campaigns")).items);
    } catch (e) {
      setError(failure(e));
    }
  }, [canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string) => {
    setError(null);
    try {
      await workRequest(RES, path, { method: "POST", body: {} });
      await load();
    } catch (e) {
      setError(failure(e));
    }
  };

  const day = (value: string | null) => (value ? formatCalendarDate(value, "day-year", context) : "");

  const mineColumns: DataTableColumn<MineItem>[] = [
    {
      key: "title",
      header: "Policy",
      sortable: true,
      sortAccessor: (a) => a.title,
      searchAccessor: (a) => `${a.title} ${a.policyName}`,
      render: (a) => `${a.title} (${a.policyName}, version ${a.policyVersion})`,
    },
    { key: "due", header: "Due", render: (a) => day(a.dueOn) },
    {
      key: "state",
      header: "State",
      render: (a) =>
        a.acknowledgedAt ? (
          <StatusPill tone="good">Acknowledged</StatusPill>
        ) : a.overdue ? (
          <StatusPill tone="danger">Overdue</StatusPill>
        ) : (
          <StatusPill tone="warning">To acknowledge</StatusPill>
        ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <Button onClick={() => setReviewing(a.id)} variant="secondary">
          {a.acknowledgedAt ? "View" : "Review"}
        </Button>
      ),
    },
  ];

  const manageColumns: DataTableColumn<CampaignItem>[] = [
    {
      key: "title",
      header: "Request",
      sortable: true,
      sortAccessor: (a) => a.title,
      searchAccessor: (a) => `${a.title} ${a.policyName}`,
      render: (a) => `${a.title} (${a.policyName}, version ${a.policyVersion})`,
    },
    { key: "audience", header: "Audience", render: (a) => a.audiences.map((r) => r.label).join(", ") },
    { key: "done", header: "Acknowledged", render: (a) => `${a.acknowledgedCount} of ${a.audienceSize}` },
    { key: "due", header: "Due", render: (a) => day(a.dueOn) },
    {
      key: "status",
      header: "Status",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          <StatusPill tone={TONE[a.status]}>{CAMPAIGN_STATUS_LABELS[a.status]}</StatusPill>
          {a.overdue ? <StatusPill tone="danger">Overdue</StatusPill> : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setDetailId(a.id)} variant="secondary">
            Who has acknowledged
          </Button>
          {a.status === "ACTIVE" ? (
            <>
              <Button onClick={() => void act(`/campaigns/${a.id}/remind`)} variant="secondary">
                Send reminder
              </Button>
              <Button onClick={() => void act(`/campaigns/${a.id}/close`)} variant="secondary">
                Close
              </Button>
            </>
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
        {mine ? (
          <DataTable
            columns={mineColumns}
            emptyState={<EmptyState description="" title="Nothing to acknowledge." />}
            entityLogicalName="policy-acknowledgements"
            getRowKey={(a) => a.id}
            rows={mine}
          />
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading policy acknowledgements" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </SectionCard>

      {canManage ? (
        <SectionCard title="Acknowledgement requests">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setLaunching(true)}>New request</Button>
            </div>
            {campaigns ? (
              <DataTable
                columns={manageColumns}
                emptyState={<EmptyState description="" title="No requests yet." />}
                entityLogicalName="policy-acknowledgement-campaigns"
                getRowKey={(a) => a.id}
                rows={campaigns}
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {reviewing ? (
        <ReviewDialog
          context={context}
          id={reviewing}
          onClose={() => setReviewing(null)}
          onDone={async () => {
            await load();
          }}
        />
      ) : null}

      {launching ? (
        <LaunchDialog
          onClose={() => setLaunching(false)}
          onDone={async () => {
            setLaunching(false);
            await load();
          }}
        />
      ) : null}

      {detailId ? (
        <DetailDialog
          context={context}
          id={detailId}
          onChanged={load}
          onClose={() => setDetailId(null)}
        />
      ) : null}
    </div>
  );
}

function ReviewDialog({
  id,
  context,
  onClose,
  onDone,
}: {
  id: string;
  context: ReturnType<typeof useFormattingContext>;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<MineDetail | null>(null);
  const [form, setForm] = useState<SignatureForm>(EMPTY_SIGNATURE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<SignatureForm>) => setForm((f) => ({ ...f, ...change }));

  useEffect(() => {
    let live = true;
    workRequest<MineDetail>(RES, `/mine/${id}`)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(failure(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const submit = async () => {
    const built = buildAcknowledgePayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDetail(await workRequest<MineDetail>(RES, `/mine/${id}/acknowledge`, { method: "POST", body: built.payload }));
      await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const open = detail?.status === "ACTIVE" && !detail.acknowledgement;

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            {open ? "Cancel" : "Close"}
          </Button>
          {open ? (
            <Button loading={busy} onClick={() => void submit()}>
              Acknowledge
            </Button>
          ) : null}
        </>
      }
      onClose={onClose}
      open
      title={detail ? detail.title : "Policy"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {detail ? (
          <>
            <div className="grid gap-1 text-sm">
              <p className="font-semibold">{`${detail.policyName}, version ${detail.policyVersion}`}</p>
              {detail.policyData.description ? <p className="whitespace-pre-wrap">{detail.policyData.description}</p> : null}
              <p className="whitespace-pre-wrap">{detail.summary}</p>
              {detail.dueOn ? <p>{`Due ${formatCalendarDate(detail.dueOn, "day-year", context)}`}</p> : null}
            </div>
            {detail.acknowledgement ? (
              <p className="text-sm" role="status">
                {`Acknowledged by ${detail.acknowledgement.signerName} on ${formatDateTime(detail.acknowledgement.acknowledgedAt, context)}.`}
              </p>
            ) : open ? (
              <div className="grid gap-4">
                <p className="text-sm font-semibold">{detail.statement}</p>
                <p className="text-sm text-muted">The wording of this statement is a placeholder pending legal review.</p>
                <SelectField
                  label="How do you want to sign"
                  onChange={(v) => set({ method: v === "DRAWN" ? "DRAWN" : "TYPED", signatureImage: null })}
                  options={[
                    { value: "TYPED", label: "Type my name" },
                    { value: "DRAWN", label: "Draw my signature" },
                  ]}
                  value={form.method}
                />
                <TextField label="Full name" onChange={(v) => set({ signerName: v })} required value={form.signerName} />
                {form.method === "DRAWN" ? <SignaturePad onChange={(image) => set({ signatureImage: image })} /> : null}
                <CheckboxField checked={form.accepted} label={detail.statement} onChange={(v) => set({ accepted: v })} />
              </div>
            ) : (
              <p className="text-sm">This request is no longer open.</p>
            )}
          </>
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading policy" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </div>
    </Dialog>
  );
}

function LaunchDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [form, setForm] = useState<CampaignForm>(EMPTY_CAMPAIGN_FORM);
  const [policies, setPolicies] = useState<Array<{ id: string; name: string; version: number }>>([]);
  const [options, setOptions] = useState<AudienceOptions>({ departments: [], teams: [], roles: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<CampaignForm>) => setForm((f) => ({ ...f, ...change }));
  const choices = (rows: Array<{ id: string; name: string }>) => rows.map((r) => ({ value: r.id, label: r.name }));

  useEffect(() => {
    let live = true;
    Promise.all([
      workRequest<{ items: Array<{ id: string; name: string; version: number }> }>(RES, "/policy-options"),
      workRequest<AudienceOptions>(RES, "/audience-options"),
    ])
      .then(([p, a]) => {
        if (!live) return;
        setPolicies(p.items);
        setOptions(a);
      })
      .catch((e) => live && setError(failure(e)));
    return () => {
      live = false;
    };
  }, []);

  const submit = async () => {
    const built = buildCampaignPayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest(RES, "/campaigns", { method: "POST", body: built.payload });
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
          <Button loading={busy} onClick={() => void submit()}>
            Send request
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="New acknowledgement request"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={(v) => set({ title: v })} required value={form.title} />
        <SelectField
          label="Policy"
          onChange={(v) => set({ policyId: v })}
          options={policies.map((p) => ({ value: p.id, label: `${p.name} (version ${p.version})` }))}
          required
          value={form.policyId}
        />
        <TextAreaField label="Summary" onChange={(v) => set({ summary: v })} required value={form.summary} />
        <DateField label="Due on" onChange={(v) => set({ dueOn: v })} value={form.dueOn} />
        <CheckboxField checked={form.everyone} label="Everyone" onChange={(v) => set({ everyone: v })} />
        {form.everyone ? null : (
          <>
            <MultiSelectField label="Departments" onChange={(v) => set({ departmentIds: v })} options={choices(options.departments)} value={form.departmentIds} />
            <MultiSelectField label="Teams" onChange={(v) => set({ teamIds: v })} options={choices(options.teams)} value={form.teamIds} />
            <MultiSelectField label="Roles" onChange={(v) => set({ roleIds: v })} options={choices(options.roles)} value={form.roleIds} />
          </>
        )}
      </div>
    </Dialog>
  );
}

function DetailDialog({
  id,
  context,
  onClose,
  onChanged,
}: {
  id: string;
  context: ReturnType<typeof useFormattingContext>;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await workRequest<CampaignDetail>(RES, `/campaigns/${id}`));
    } catch (e) {
      setError(failure(e));
    }
  }, [id]);

  useEffect(() => {
     
    void load();
  }, [load]);

  const newVersion = async () => {
    setBusy(true);
    setError(null);
    try {
      await workRequest(RES, `/campaigns/${id}/new-version`, { method: "POST", body: {} });
      await onChanged();
      onClose();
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
          {detail?.status === "ACTIVE" && detail.newerVersionAvailable ? (
            <Button loading={busy} onClick={() => void newVersion()}>
              Ask again for the new version
            </Button>
          ) : null}
          <Button onClick={onClose} variant="secondary">
            Close
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={detail ? `Who has acknowledged: ${detail.title}` : "Who has acknowledged"}
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {detail ? (
        <div className="grid gap-3">
          <p className="text-sm">{`${detail.acknowledgedCount} of ${detail.audienceSize} have acknowledged version ${detail.policyVersion}.`}</p>
          <ul className="grid gap-2">
            {detail.rows.map((r, i) => (
              <li className="flex flex-wrap justify-between gap-3 rounded-2xl border border-border p-3 text-sm" key={`${r.name}-${i}`}>
                <span>{r.name}</span>
                <span>{r.acknowledgedAt ? formatDateTime(r.acknowledgedAt, context) : r.overdue ? "Overdue" : "Not yet"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : !error ? (
        <div aria-busy="true" aria-label="Loading request" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      ) : null}
    </Dialog>
  );
}
