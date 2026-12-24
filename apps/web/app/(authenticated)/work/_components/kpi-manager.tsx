"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  DateField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  AGGREGATION_LABELS,
  DIRECTION_LABELS,
  FREQUENCY_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  UNIT_LABELS,
  blankVersionForm,
  describeResult,
  formFromVersion,
  formProblem,
  metricsIn,
  versionPayload,
  type EvaluationResult,
  type Kpi,
  type KpiMetric,
  type KpiUnit,
  type KpiVersion,
  type VersionForm,
} from "../_lib/kpis";
import { workRequest } from "../_lib/work-client";

const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");
const options = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

type Pending =
  | { kind: "create" }
  | { kind: "edit"; kpi: Kpi }
  | { kind: "preview"; kpi: Kpi }
  | { kind: "history"; kpi: Kpi }
  | { kind: "publish"; kpi: Kpi };

type Detail = { versions: KpiVersion[] };

/**
 * KPI definitions: what each measure is called, how it is computed from reporting metrics and
 * which unit, aggregation, direction and frequency it carries. A published version is final; a
 * change is a new draft. Employees see the published definitions only. The API checks every
 * formula, so a problem is shown where it is and nothing is guessed on the client.
 */
export function KpiManager({
  canManage,
  canManageFinancial,
}: {
  canManage: boolean;
  canManageFinancial: boolean;
}) {
  const formatting = useFormattingContext();
  const [kpis, setKpis] = useState<Kpi[] | null>(null);
  const [hiddenFinancial, setHiddenFinancial] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const flag = canManage ? "?includeArchived=true" : "";
      const result = await workRequest<{ kpis: Kpi[]; hiddenFinancial: number }>("kpi", `/definitions${flag}`);
      setKpis(result.kpis);
      setHiddenFinancial(result.hiddenFinancial);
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
      await workRequest("kpi", path, { method: "POST", body: {} });
      await load();
    } catch (e) {
      setError(failure(e));
    }
  };

  const done = async () => {
    setPending(null);
    await load();
  };

  const columns: DataTableColumn<Kpi>[] = [
    {
      key: "name",
      header: "KPI",
      sortable: true,
      sortAccessor: (k) => k.name,
      searchAccessor: (k) => `${k.name} ${k.description ?? ""}`,
      render: (k) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{k.name}</span>
          {k.description ? <span className="text-sm text-muted">{k.description}</span> : null}
        </div>
      ),
    },
    { key: "unit", header: "Unit", render: (k) => UNIT_LABELS[k.current.unit] },
    { key: "frequency", header: "Frequency", render: (k) => FREQUENCY_LABELS[k.current.frequency] },
    {
      key: "from",
      header: "Effective from",
      render: (k) => (k.current.effectiveFrom ? formatDate(k.current.effectiveFrom, formatting) : ""),
    },
    {
      key: "status",
      header: "Status",
      render: (k) => (
        <div className="flex flex-wrap gap-2">
          <StatusPill tone={k.isArchived ? "muted" : k.publishedVersion ? "good" : "warning"}>
            {k.isArchived ? "Archived" : k.publishedVersion ? `Published v${k.publishedVersion}` : "Draft"}
          </StatusPill>
          {k.hasDraft && k.publishedVersion ? <StatusPill tone="warning">Draft open</StatusPill> : null}
          {k.sensitivity === "FINANCIAL" ? <StatusPill tone="muted">Financial</StatusPill> : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (k) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setPending({ kind: "history", kpi: k })} variant="secondary">
            Versions
          </Button>
          {canManage && !k.isArchived ? (
            <>
              <Button onClick={() => setPending({ kind: "edit", kpi: k })} variant="secondary">
                {k.hasDraft ? "Edit draft" : "New version"}
              </Button>
              <Button onClick={() => setPending({ kind: "preview", kpi: k })} variant="secondary">
                Try values
              </Button>
              {k.hasDraft ? (
                <Button onClick={() => setPending({ kind: "publish", kpi: k })} variant="secondary">
                  Publish
                </Button>
              ) : null}
            </>
          ) : null}
          {canManage ? (
            <Button onClick={() => void act(`/definitions/${k.id}/${k.isArchived ? "restore" : "archive"}`)} variant="secondary">
              {k.isArchived ? "Restore" : "Archive"}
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
      <SectionCard title="Measures">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div>
              <Button onClick={() => setPending({ kind: "create" })}>New KPI</Button>
            </div>
          ) : null}
          {hiddenFinancial > 0 ? (
            <p className="text-sm text-muted">{`${hiddenFinancial} financial KPI${hiddenFinancial === 1 ? "" : "s"} not shown.`}</p>
          ) : null}
          {kpis ? (
            <DataTable
              columns={columns}
              emptyState={<EmptyState description="" title="No KPIs yet." />}
              entityLogicalName="kpi-definitions"
              getRowKey={(k) => k.id}
              rows={kpis}
            />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading KPIs" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      {pending?.kind === "create" ? (
        <EditorDialog canFinancial={canManageFinancial} onClose={() => void done()} onDone={done} />
      ) : null}
      {pending?.kind === "edit" ? (
        <EditorDialog kpi={pending.kpi} canFinancial={canManageFinancial} onClose={() => void done()} onDone={done} />
      ) : null}
      {pending?.kind === "preview" ? <PreviewDialog kpi={pending.kpi} onClose={() => setPending(null)} /> : null}
      {pending?.kind === "history" ? <HistoryDialog kpi={pending.kpi} onClose={() => setPending(null)} /> : null}
      {pending?.kind === "publish" ? (
        <PublishDialog kpi={pending.kpi} onClose={() => setPending(null)} onDone={done} />
      ) : null}
    </div>
  );
}

function FormDialog({
  busy,
  children,
  confirm,
  error,
  onClose,
  onSubmit,
  title,
}: {
  busy: boolean;
  children: React.ReactNode;
  confirm: string | null;
  error: string | null;
  onClose: () => void;
  onSubmit: () => void;
  title: string;
}) {
  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            {confirm ? "Cancel" : "Close"}
          </Button>
          {confirm ? (
            <Button loading={busy} onClick={onSubmit}>
              {confirm}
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

function useSubmit(onDone: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const problem = await task();
      if (problem) setError(problem);
      else await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

type Problem = { field: string; message: string };

function EditorDialog({
  canFinancial,
  kpi,
  onClose,
  onDone,
}: {
  canFinancial: boolean;
  kpi?: Kpi;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [financial, setFinancial] = useState("STANDARD");
  const [form, setForm] = useState<VersionForm>(blankVersionForm());
  const [metrics, setMetrics] = useState<KpiMetric[]>([]);
  const [checked, setChecked] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(!kpi);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const { busy, error, run, setError } = useSubmit(onDone);
  const patch = (change: Partial<VersionForm>) => setForm((f) => ({ ...f, ...change }));

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await workRequest<{ metrics: KpiMetric[] }>("kpi", "/metrics");
        if (!cancelled) setMetrics(list.metrics);
        if (kpi) {
          const detail = await workRequest<Detail>("kpi", `/definitions/${kpi.id}`);
          const open = detail.versions.find((v) => v.status === "DRAFT") ?? detail.versions[0];
          if (!cancelled && open) setForm(formFromVersion(open));
          if (!cancelled) setLoaded(true);
        }
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kpi, setError]);

  const checkFormula = async () => {
    setError(null);
    try {
      const result = await workRequest<{ valid: boolean; problems: Array<{ message: string }> }>(
        "kpi",
        "/formulas/check",
        { method: "POST", body: { expression: form.expression, unit: form.unit } },
      );
      setChecked(result.valid ? [] : result.problems.map((p) => p.message));
    } catch (e) {
      setError(failure(e));
    }
  };

  const submit = () =>
    run(async () => {
      const problem = formProblem(form, kpi || createdId ? undefined : name);
      if (problem) return problem;
      const target = kpi?.id ?? createdId;
      if (target) {
        if (kpi && !kpi.hasDraft) await workRequest("kpi", `/definitions/${target}/draft`, { method: "POST", body: {} });
        const saved = await workRequest<{ problems: Problem[] }>("kpi", `/definitions/${target}/draft`, {
          method: "PUT",
          body: versionPayload(form),
        });
        if (saved.problems.length) {
          setChecked(saved.problems.map((p) => p.message));
          return "The draft was saved, but it cannot be published yet.";
        }
        return null;
      }
      const created = await workRequest<{ kpi: { id: string }; problems: Problem[] }>("kpi", "/definitions", {
        method: "POST",
        body: {
          name: name.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(financial === "FINANCIAL" ? { sensitivity: "FINANCIAL" } : {}),
          ...versionPayload(form),
        },
      });
      if (created.problems.length) {
        setCreatedId(created.kpi.id);
        setChecked(created.problems.map((p) => p.message));
        return "The draft was saved, but it cannot be published yet.";
      }
      return null;
    });

  return (
    <FormDialog
      busy={busy}
      confirm={loaded ? "Save draft" : null}
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      title={kpi ? `Edit ${kpi.name}` : "New KPI"}
    >
      {!loaded ? <div aria-busy="true" aria-label="Loading KPI" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" /> : null}
      {loaded ? (
        <>
          {!kpi ? (
            <>
              <TextField label="Name" onChange={setName} required value={name} />
              <TextAreaField label="Description" onChange={setDescription} value={description} />
              {canFinancial ? (
                <SelectField
                  label="Sensitivity"
                  onChange={setFinancial}
                  options={[
                    { value: "STANDARD", label: "Standard" },
                    { value: "FINANCIAL", label: "Financial" },
                  ]}
                  value={financial}
                />
              ) : null}
            </>
          ) : null}
          <SelectField
            label="Source"
            onChange={(v) => patch({ sourceKind: v as VersionForm["sourceKind"] })}
            options={options(SOURCE_LABELS)}
            value={form.sourceKind}
          />
          {form.sourceKind === "METRIC_FORMULA" ? (
            <>
              <TextAreaField label="Formula" onChange={(v) => patch({ expression: v })} required value={form.expression} />
              <SelectField
                label="Insert metric"
                onChange={(v) => v && patch({ expression: `${form.expression}${form.expression && !form.expression.endsWith(" ") ? " " : ""}${v}` })}
                options={metrics.map((m) => ({ value: m.key, label: m.label }))}
                placeholder="Choose a metric"
                value=""
              />
              <div>
                <Button onClick={() => void checkFormula()} variant="secondary">
                  Check formula
                </Button>
              </div>
              {checked ? (
                checked.length ? (
                  <ul className="grid gap-1 text-sm text-danger" role="alert">
                    {checked.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-foreground" role="status">
                    The formula is valid.
                  </p>
                )
              ) : null}
            </>
          ) : null}
          <SelectField label="Unit" onChange={(v) => patch({ unit: v as KpiUnit })} options={options(UNIT_LABELS)} value={form.unit} />
          <SelectField
            label="Aggregation"
            onChange={(v) => patch({ aggregation: v as VersionForm["aggregation"] })}
            options={options(AGGREGATION_LABELS)}
            value={form.aggregation}
          />
          <SelectField
            label="Direction"
            onChange={(v) => patch({ direction: v as VersionForm["direction"] })}
            options={options(DIRECTION_LABELS)}
            value={form.direction}
          />
          <SelectField
            label="Frequency"
            onChange={(v) => patch({ frequency: v as VersionForm["frequency"] })}
            options={options(FREQUENCY_LABELS)}
            value={form.frequency}
          />
          <DateField label="Effective from" onChange={(v) => patch({ effectiveFrom: v })} value={form.effectiveFrom} />
          <DateField label="Effective to" onChange={(v) => patch({ effectiveTo: v })} value={form.effectiveTo} />
          <NumberField
            label="Minimum observations"
            min={1}
            onChange={(v) => patch({ minSampleSize: v })}
            value={form.minSampleSize}
          />
          <TextAreaField label="Evidence" onChange={(v) => patch({ evidenceNote: v })} value={form.evidenceNote} />
        </>
      ) : null}
    </FormDialog>
  );
}

function PreviewDialog({ kpi, onClose }: { kpi: Kpi; onClose: () => void }) {
  const [version, setVersion] = useState<KpiVersion | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ result: EvaluationResult; unit: KpiUnit } | null>(null);
  const { busy, error, run, setError } = useSubmit(async () => undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const detail = await workRequest<Detail>("kpi", `/definitions/${kpi.id}`);
        const open = detail.versions.find((v) => v.status === "DRAFT") ?? detail.versions.find((v) => v.status === "PUBLISHED");
        if (!cancelled) setVersion(open ?? null);
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kpi.id, setError]);

  const evaluate = () =>
    run(async () => {
      const inputs: Record<string, number | null> = {};
      for (const key of version ? metricsIn(version) : []) {
        const raw = (values[key] ?? "").trim();
        inputs[key] = raw === "" ? null : Number(raw);
        if (raw !== "" && !Number.isFinite(inputs[key])) return `${key} must be a number.`;
      }
      const res = await workRequest<{ result: EvaluationResult; unit: KpiUnit }>(
        "kpi",
        `/definitions/${kpi.id}/preview`,
        { method: "POST", body: { version: version?.version, inputs } },
      );
      setResult(res);
      return null;
    });

  return (
    <FormDialog busy={busy} confirm={version ? "Evaluate" : null} error={error} onClose={onClose} onSubmit={() => void evaluate()} title={`Try values: ${kpi.name}`}>
      {version && version.sourceKind !== "METRIC_FORMULA" ? <p className="text-sm text-muted">This KPI has no formula.</p> : null}
      {version ? (
        metricsIn(version).map((key) => (
          <TextField
            key={key}
            label={key}
            onChange={(v) => setValues((c) => ({ ...c, [key]: v }))}
            value={values[key] ?? ""}
          />
        ))
      ) : !error ? (
        <div aria-busy="true" aria-label="Loading version" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      ) : null}
      {result ? (
        <p className="text-base font-semibold text-foreground" role="status">
          {describeResult(result.result, result.unit)}
        </p>
      ) : null}
    </FormDialog>
  );
}

function HistoryDialog({ kpi, onClose }: { kpi: Kpi; onClose: () => void }) {
  const formatting = useFormattingContext();
  const [versions, setVersions] = useState<KpiVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const detail = await workRequest<Detail>("kpi", `/definitions/${kpi.id}`);
        if (!cancelled) setVersions(detail.versions);
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kpi.id]);

  return (
    <FormDialog busy={false} confirm={null} error={error} onClose={onClose} onSubmit={() => undefined} title={`Versions: ${kpi.name}`}>
      {versions ? (
        <ul className="grid gap-3">
          {versions.map((v) => (
            <li className="grid gap-1 rounded-2xl border border-border p-3" key={v.id}>
              <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {`Version ${v.version}`}
                <StatusPill tone={v.status === "PUBLISHED" ? "good" : v.status === "DRAFT" ? "warning" : "muted"}>
                  {STATUS_LABELS[v.status]}
                </StatusPill>
              </span>
              {v.expression ? <code className="break-words text-sm">{v.expression}</code> : <span className="text-sm text-muted">{SOURCE_LABELS[v.sourceKind]}</span>}
              <span className="text-sm text-muted">
                {`${UNIT_LABELS[v.unit]}, ${AGGREGATION_LABELS[v.aggregation].toLowerCase()}, ${FREQUENCY_LABELS[v.frequency].toLowerCase()}`}
                {v.publishedAt ? `, published ${formatDate(v.publishedAt, formatting)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : !error ? (
        <div aria-busy="true" aria-label="Loading versions" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      ) : null}
    </FormDialog>
  );
}

function PublishDialog({ kpi, onClose, onDone }: { kpi: Kpi; onClose: () => void; onDone: () => Promise<void> }) {
  const { busy, error, run } = useSubmit(onDone);
  return (
    <FormDialog
      busy={busy}
      confirm="Publish"
      error={error}
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          await workRequest("kpi", `/definitions/${kpi.id}/publish`, { method: "POST", body: {} });
          return null;
        })
      }
      title={`Publish ${kpi.name}`}
    >
      <p className="text-sm text-foreground">A published version cannot be changed afterwards.</p>
    </FormDialog>
  );
}
