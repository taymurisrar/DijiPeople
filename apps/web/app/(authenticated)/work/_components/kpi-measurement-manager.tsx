"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { resolvePeriod } from "@/app/components/filters/period";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  CheckboxField,
  DateField,
  NumberField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate, formatNumber } from "@/lib/formatting-context";
import {
  BASIS_LABELS,
  EVIDENCE_LABELS,
  FAMILY_LABELS,
  REASON_LABELS,
  bindingPayload,
  blankForm,
  formFromBinding,
  formProblem,
  unitSuffix,
  type BindingForm,
  type BindingVersion,
  type Measurement,
  type MeasurementList,
  type SourceInfo,
} from "../_lib/kpi-measurement";
import type { Kpi } from "../_lib/kpis";
import { workRequest } from "../_lib/work-client";
import { EmployeeLookupField } from "./duty-people-field";

const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");

/**
 * KPI measurement. Each result is evidence for a human reviewer: a value with how many
 * observations stand behind it and how trustworthy they are, or "Not available" with the reason.
 * It is never a score, a total or a ranking, and a missing value is never shown as zero. Everyone
 * sees their own non-financial results; assigners pick a person inside their reach; KPI managers
 * also choose how each draft version is measured. The API checks every rule.
 */
export function KpiMeasurementManager({
  canAssign,
  canManage,
}: {
  canAssign: boolean;
  canManage: boolean;
}) {
  const formatting = useFormattingContext();
  const [employeeId, setEmployeeId] = useState("");
  const [range, setRange] = useState(() =>
    resolvePeriod("last_30_days", { timezone: formatting?.timezone }),
  );
  const [list, setList] = useState<MeasurementList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceInfo[]>([]);

  const load = useCallback(async () => {
    setError(null);
    if (canAssign && !employeeId) {
      setList(null);
      return;
    }
    try {
      const who = canAssign ? `employeeId=${encodeURIComponent(employeeId)}&` : "";
      setList(
        await workRequest<MeasurementList>(
          "kpi",
          `/sources/measurements?${who}from=${range.from}&to=${range.to}`,
          { inline: true },
        ),
      );
    } catch (e) {
      setList(null);
      setError(failure(e));
    }
  }, [canAssign, employeeId, range.from, range.to]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await workRequest<{ sources: SourceInfo[] }>("kpi", "/sources", { inline: true });
        if (!cancelled) setSources(result.sources);
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const columns: DataTableColumn<Measurement>[] = [
    {
      key: "name",
      header: "KPI",
      sortable: true,
      sortAccessor: (m) => m.name,
      searchAccessor: (m) => m.name,
      render: (m) => <span className="font-medium text-foreground">{m.name}</span>,
    },
    {
      key: "source",
      header: "Source",
      render: (m) =>
        m.source ? `${FAMILY_LABELS[m.source.family as SourceInfo["family"]]}: ${m.source.label}` : "",
    },
    {
      key: "window",
      header: "Measured",
      render: (m) => `${formatDate(m.window.from, formatting)} to ${formatDate(m.window.to, formatting)}`,
    },
    {
      key: "result",
      header: "Result",
      render: (m) =>
        m.status === "AVAILABLE" && m.value !== null ? (
          <span className="font-semibold text-foreground">{`${formatNumber(m.value, formatting)}${unitSuffix(m.unit)}`}</span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone="warning">Not available</StatusPill>
            <span className="text-sm text-muted">{m.reason ? (REASON_LABELS[m.reason] ?? m.reason) : ""}</span>
          </div>
        ),
    },
    {
      key: "evidence",
      header: "Evidence",
      render: (m) =>
        m.sampleSize === undefined ? (
          ""
        ) : (
          <div className="grid gap-1 text-sm">
            <span>{`${m.sampleSize} of at least ${m.minSampleSize}`}</span>
            {m.evidenceBasis ? (
              <StatusPill tone={m.evidenceBasis === "VERIFIED" ? "good" : "muted"}>
                {BASIS_LABELS[m.evidenceBasis]}
              </StatusPill>
            ) : null}
            {Object.entries(m.evidence ?? {}).map(([k, v]) => (
              <span className="text-muted" key={k}>{`${EVIDENCE_LABELS[k] ?? k}: ${formatNumber(v, formatting)}`}</span>
            ))}
          </div>
        ),
    },
    {
      key: "normalization",
      header: "Adjusted by",
      render: (m) => {
        const parts: string[] = [];
        const c = m.normalization?.complexity;
        if (c && c.mode === "WORK_TYPE_WEIGHTS") {
          parts.push(
            ...c.lines.map((l) => `${l.workTypeKey} x${l.weight} (${l.items})`),
            ...(c.unweightedItems ? [`other x1 (${c.unweightedItems})`] : []),
          );
        }
        const ctx = m.normalization?.context;
        if (ctx) parts.push(`${formatNumber(ctx.capacityMinutes / 60, formatting)} capacity hours`);
        return parts.length ? parts.join(", ") : "None";
      },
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

      <SectionCard title={canAssign ? "Measurements" : "My measurements"}>
        <div className="grid min-w-0 gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {canAssign ? (
              <EmployeeLookupField label="Employee" onChange={setEmployeeId} people={[]} value={employeeId} />
            ) : null}
            <DateField label="From" onChange={(from) => setRange((r) => ({ ...r, from }))} required value={range.from} />
            <DateField label="To" onChange={(to) => setRange((r) => ({ ...r, to }))} required value={range.to} />
          </div>
          {list && list.hiddenFinancial > 0 ? (
            <p className="text-sm text-muted">{`${list.hiddenFinancial} financial KPI${list.hiddenFinancial === 1 ? "" : "s"} not shown.`}</p>
          ) : null}
          {list ? (
            <DataTable
              columns={columns}
              emptyState={<EmptyState description="" title="No KPIs to measure in this period." />}
              entityLogicalName="kpi-measurements"
              getRowKey={(m) => m.assignmentId}
              rows={list.measurements}
            />
          ) : canAssign && !employeeId ? (
            <EmptyState description="" title="Choose an employee." />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading measurements" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      {canManage ? <SourcePanel sources={sources} /> : null}
    </div>
  );
}

const VERSION_LABELS = { DRAFT: "Draft", PUBLISHED: "Published", RETIRED: "Retired" } as const;

function SourcePanel({ sources }: { sources: SourceInfo[] }) {
  const [kpis, setKpis] = useState<Kpi[]>([]);
  const [definitionId, setDefinitionId] = useState("");
  const [versions, setVersions] = useState<BindingVersion[] | null>(null);
  const [form, setForm] = useState<BindingForm>(blankForm);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await workRequest<{ kpis: Kpi[] }>("kpi", "/definitions", { inline: true });
        if (!cancelled) setKpis(result.kpis.filter((k) => !k.isArchived && k.sensitivity === "STANDARD"));
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const draft = versions?.find((v) => v.status === "DRAFT") ?? null;

  const loadVersions = useCallback(async (id: string) => {
    setError(null);
    try {
      const result = await workRequest<{ versions: BindingVersion[] }>(
        "kpi",
        `/sources/bindings?definitionId=${encodeURIComponent(id)}`,
        { inline: true },
      );
      setVersions(result.versions);
      const open = result.versions.find((v) => v.status === "DRAFT");
      setForm(open?.binding ? formFromBinding(open.binding) : blankForm());
    } catch (e) {
      setVersions(null);
      setError(failure(e));
    }
  }, []);

  useEffect(() => {
    if (!definitionId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing on deselect
      setVersions(null);
      return;
    }
    void loadVersions(definitionId);
  }, [definitionId, loadVersions]);

  const source = sources.find((s) => s.key === form.sourceKey);
  const sourceOptions = useMemo(
    () => sources.map((s) => ({ value: s.key, label: `${FAMILY_LABELS[s.family]}: ${s.label}` })),
    [sources],
  );
  const kpiOptions = useMemo(() => kpis.map((k) => ({ value: k.id, label: k.name })), [kpis]);

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      await loadVersions(definitionId);
      setNotice(done);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const problem = formProblem(form, source);
    if (problem || !source || !draft) {
      setError(problem ?? "There is no draft to change.");
      return;
    }
    void run(
      () =>
        workRequest("kpi", `/sources/bindings/${draft.versionId}`, {
          method: "PUT",
          inline: true,
          body: bindingPayload(form, source),
        }),
      "Saved.",
    );
  };

  return (
    <SectionCard title="Measurement source">
      <div className="grid min-w-0 gap-4">
        <div className="max-w-md">
          <SelectField
            label="KPI"
            onChange={setDefinitionId}
            options={kpiOptions}
            placeholder="Choose a KPI"
            value={definitionId}
          />
        </div>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="text-sm text-muted" role="status">
            {notice}
          </p>
        ) : null}
        {versions ? (
          <ul className="grid gap-2">
            {versions.map((v) => (
              <li className="flex flex-wrap items-center gap-2 text-sm" key={v.versionId}>
                <span className="font-medium text-foreground">{`Version ${v.version}`}</span>
                <StatusPill tone={v.status === "PUBLISHED" ? "good" : "muted"}>{VERSION_LABELS[v.status]}</StatusPill>
                <span className="text-muted">
                  {v.binding
                    ? (sources.find((s) => s.key === v.binding?.sourceKey)?.label ?? v.binding.sourceKey)
                    : "No source"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {versions && !draft ? (
          <div>
            <Button
              loading={busy}
              onClick={() =>
                void run(
                  () => workRequest("kpi", `/definitions/${definitionId}/draft`, { method: "POST", body: {}, inline: true }),
                  "Draft started.",
                )
              }
              variant="secondary"
            >
              Start a draft
            </Button>
          </div>
        ) : null}
        {draft && draft.sourceKind !== "MEASUREMENT_SOURCE" ? (
          <div>
            <Button
              loading={busy}
              onClick={() =>
                void run(
                  () =>
                    workRequest("kpi", `/definitions/${definitionId}/draft`, {
                      method: "PUT",
                      body: { sourceKind: "MEASUREMENT_SOURCE", expression: "" },
                      inline: true,
                    }),
                  "Saved.",
                )
              }
              variant="secondary"
            >
              Measure from a source
            </Button>
          </div>
        ) : null}
        {draft && draft.sourceKind === "MEASUREMENT_SOURCE" ? (
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Source"
                onChange={(sourceKey) => setForm((f) => ({ ...f, sourceKey }))}
                options={sourceOptions}
                placeholder="Choose a source"
                required
                value={form.sourceKey}
              />
              <NumberField
                label="Fewest observations"
                min={1}
                onChange={(minSampleSize) => setForm((f) => ({ ...f, minSampleSize }))}
                required
                step={1}
                value={form.minSampleSize}
              />
            </div>
            {source ? (
              <div>
                <StatusPill tone={source.basis === "VERIFIED" ? "good" : "muted"}>{BASIS_LABELS[source.basis]}</StatusPill>
              </div>
            ) : null}
            {source?.basis === "VERIFIED" ? (
              <SelectField
                label="Evidence that counts"
                onChange={(v) =>
                  setForm((f) => ({ ...f, evidenceRequirement: v as BindingForm["evidenceRequirement"] }))
                }
                options={[
                  { value: "VERIFIED_ONLY", label: "Verified only" },
                  { value: "RECORDED_OR_VERIFIED", label: "Recorded or verified" },
                ]}
                value={form.evidenceRequirement}
              />
            ) : null}
            {source?.supportsContext ? (
              <CheckboxField
                checked={form.perCapacityHour}
                label="Per hour of scheduled capacity"
                onChange={(perCapacityHour) => setForm((f) => ({ ...f, perCapacityHour }))}
              />
            ) : null}
            {source?.supportsComplexity ? (
              <fieldset className="grid gap-3 rounded-2xl border border-border p-4">
                <legend className="px-1 text-sm font-medium text-foreground">Complexity weights</legend>
                {form.weights.map((row, index) => (
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_auto] sm:items-end" key={index}>
                    <TextField
                      label="Work type"
                      onChange={(workType) =>
                        setForm((f) => ({
                          ...f,
                          weights: f.weights.map((r, i) => (i === index ? { ...r, workType } : r)),
                        }))
                      }
                      value={row.workType}
                    />
                    <NumberField
                      label="Weight"
                      min={0.1}
                      max={10}
                      onChange={(weight) =>
                        setForm((f) => ({
                          ...f,
                          weights: f.weights.map((r, i) => (i === index ? { ...r, weight } : r)),
                        }))
                      }
                      step={0.01}
                      value={row.weight}
                    />
                    <Button
                      onClick={() => setForm((f) => ({ ...f, weights: f.weights.filter((_, i) => i !== index) }))}
                      variant="secondary"
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    onClick={() => setForm((f) => ({ ...f, weights: [...f.weights, { workType: "", weight: 1 }] }))}
                    variant="secondary"
                  >
                    Add a work type
                  </Button>
                </div>
              </fieldset>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button loading={busy} onClick={save}>
                Save source
              </Button>
              {draft.binding ? (
                <Button
                  onClick={() =>
                    void run(
                      () => workRequest("kpi", `/sources/bindings/${draft.versionId}`, { method: "DELETE", inline: true }),
                      "Removed.",
                    )
                  }
                  variant="secondary"
                >
                  Remove source
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {!definitionId ? <EmptyState description="" title="Choose a KPI." /> : null}
      </div>
    </SectionCard>
  );
}
