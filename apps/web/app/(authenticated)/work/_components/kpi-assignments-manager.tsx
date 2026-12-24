"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { tenantToday } from "@/app/components/filters/period";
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
} from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  STATE_LABELS,
  blankRow,
  isOverlapMessage,
  rowFromAssignment,
  scorecardPayload,
  scorecardProblem,
  totalWeight,
  type AssignmentList,
  type EligibilityView,
  type KpiAssignment,
  type ScorecardRow,
} from "../_lib/kpi-assignments";
import type { Kpi } from "../_lib/kpis";
import { workRequest } from "../_lib/work-client";
import { EmployeeLookupField } from "./duty-people-field";

const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");

const TONES: Record<KpiAssignment["state"], "good" | "warning" | "muted"> = {
  ACTIVE: "good",
  UPCOMING: "warning",
  ENDED: "muted",
  CANCELLED: "muted",
};

type Pending = { kind: "edit" } | { kind: "end" } | null;

/**
 * KPI assignment. A scorecard is the set of KPIs a person carries for a dated window, with a
 * weight and a target for each; the weights must total 100. Changing one starts a new window and
 * ends the old one the day before, so nothing already lived is rewritten. Everyone sees their own
 * non-financial scorecard; assigners pick a person inside their reach; KPI managers also decide
 * who each KPI may go to. The API checks every rule; this screen only shows its reasons.
 */
export function KpiAssignmentsManager({
  canAssign,
  canManage,
}: {
  canAssign: boolean;
  canManage: boolean;
}) {
  const formatting = useFormattingContext();
  const [employeeId, setEmployeeId] = useState("");
  const [list, setList] = useState<AssignmentList | null>(null);
  const [kpis, setKpis] = useState<Kpi[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const load = useCallback(async () => {
    setError(null);
    if (canAssign && !employeeId) {
      setList(null);
      return;
    }
    try {
      const query = canAssign
        ? `?employeeId=${encodeURIComponent(employeeId)}&includeInactive=true`
        : "?includeInactive=true";
      setList(await workRequest<AssignmentList>("kpi", `/assignments${query}`));
    } catch (e) {
      setError(failure(e));
    }
  }, [canAssign, employeeId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  useEffect(() => {
    if (!canAssign) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await workRequest<{ kpis: Kpi[] }>("kpi", "/definitions");
        if (!cancelled) setKpis(result.kpis.filter((k) => k.publishedVersion !== null));
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canAssign]);

  const done = async () => {
    setPending(null);
    await load();
  };

  const columns: DataTableColumn<KpiAssignment>[] = [
    {
      key: "name",
      header: "KPI",
      sortable: true,
      sortAccessor: (a) => a.name,
      searchAccessor: (a) => a.name,
      render: (a) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{a.name}</span>
          {a.sensitivity === "FINANCIAL" ? <StatusPill tone="muted">Financial</StatusPill> : null}
        </div>
      ),
    },
    { key: "weight", header: "Weight", render: (a) => `${a.weight}%` },
    { key: "threshold", header: "Threshold", render: (a) => a.target?.thresholdValue ?? "" },
    { key: "target", header: "Target", render: (a) => a.target?.targetValue ?? "" },
    { key: "stretch", header: "Stretch", render: (a) => a.target?.stretchValue ?? "" },
    { key: "from", header: "From", render: (a) => formatDate(a.effectiveFrom, formatting) },
    { key: "to", header: "To", render: (a) => (a.effectiveTo ? formatDate(a.effectiveTo, formatting) : "") },
    {
      key: "state",
      header: "Status",
      render: (a) => <StatusPill tone={TONES[a.state]}>{STATE_LABELS[a.state]}</StatusPill>,
    },
  ];

  const active = list?.assignments.filter((a) => a.state === "ACTIVE" || a.state === "UPCOMING") ?? [];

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

      <SectionCard title={canAssign ? "Scorecard" : "My KPIs"}>
        <div className="grid min-w-0 gap-4">
          {canAssign ? (
            <div className="max-w-md">
              <EmployeeLookupField
                label="Employee"
                onChange={setEmployeeId}
                people={[]}
                value={employeeId}
              />
            </div>
          ) : null}
          {canAssign && employeeId ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setPending({ kind: "edit" })}>Edit scorecard</Button>
              {active.length ? (
                <Button onClick={() => setPending({ kind: "end" })} variant="secondary">
                  End scorecard
                </Button>
              ) : null}
            </div>
          ) : null}
          {list && list.hiddenFinancial > 0 ? (
            <p className="text-sm text-muted">{`${list.hiddenFinancial} financial KPI${list.hiddenFinancial === 1 ? "" : "s"} not shown.`}</p>
          ) : null}
          {list ? (
            <DataTable
              columns={columns}
              emptyState={<EmptyState description="" title="No KPIs assigned." />}
              entityLogicalName="kpi-assignments"
              getRowKey={(a) => a.id}
              rows={list.assignments}
            />
          ) : canAssign && !employeeId ? (
            <EmptyState description="" title="Choose an employee." />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading KPIs" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      {canManage ? <EligibilityPanel kpis={kpis} /> : null}

      {pending?.kind === "edit" ? (
        <ScorecardDialog
          employeeId={employeeId}
          kpis={kpis}
          onClose={() => setPending(null)}
          onDone={done}
          starting={active}
        />
      ) : null}
      {pending?.kind === "end" ? (
        <EndDialog employeeId={employeeId} onClose={() => setPending(null)} onDone={done} />
      ) : null}
    </div>
  );
}

function ScorecardDialog({
  employeeId,
  kpis,
  onClose,
  onDone,
  starting,
}: {
  employeeId: string;
  kpis: Kpi[];
  onClose: () => void;
  onDone: () => Promise<void>;
  starting: KpiAssignment[];
}) {
  const [rows, setRows] = useState<ScorecardRow[]>(() =>
    starting.length ? starting.map(rowFromAssignment) : [blankRow()],
  );
  const formattingContext = useFormattingContext();
  const [from, setFrom] = useState(() =>
    tenantToday({ timezone: formattingContext?.timezone }),
  );
  const [to, setTo] = useState("");
  const [replace, setReplace] = useState(false);
  const [overlap, setOverlap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const total = totalWeight(rows);
  const patch = (index: number, change: Partial<ScorecardRow>) =>
    setRows((current) => current.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const options = useMemo(() => kpis.map((k) => ({ value: k.id, label: k.name })), [kpis]);

  const submit = async () => {
    const problem = scorecardProblem(rows, 100, from);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("kpi", "/scorecards", {
        method: "PUT",
        inline: true,
        body: { employeeId, ...scorecardPayload(rows, from, to, replace) },
      });
      await onDone();
    } catch (e) {
      const message = failure(e);
      setOverlap(isOverlapMessage(message));
      setError(message);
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
            Save scorecard
          </Button>
        </>
      }
      onClose={onClose}
      open
      size="xl"
      title="Edit scorecard"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField label="Starts" onChange={setFrom} required value={from} />
          <DateField label="Ends" onChange={setTo} value={to} />
        </div>
        {overlap ? (
          <CheckboxField
            checked={replace}
            label="Replace the scorecard already in force from this date"
            onChange={setReplace}
          />
        ) : null}
        {rows.map((row, index) => (
          <fieldset className="grid gap-3 rounded-2xl border border-border p-4" key={index}>
            <legend className="px-1 text-sm font-medium text-foreground">{`KPI ${index + 1}`}</legend>
            <SelectField
              label="KPI"
              onChange={(v) => patch(index, { definitionId: v })}
              options={options}
              placeholder="Choose a KPI"
              required
              value={row.definitionId}
            />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <NumberField label="Weight (%)" min={0} max={100} onChange={(v) => patch(index, { weight: v })} step={0.01} value={row.weight} required />
              <NumberField label="Threshold" onChange={(v) => patch(index, { thresholdValue: v })} step={0.0001} value={row.thresholdValue} />
              <NumberField label="Target" onChange={(v) => patch(index, { targetValue: v })} step={0.0001} value={row.targetValue} required />
              <NumberField label="Stretch" onChange={(v) => patch(index, { stretchValue: v })} step={0.0001} value={row.stretchValue} />
            </div>
            {rows.length > 1 ? (
              <div>
                <Button onClick={() => setRows((c) => c.filter((_, i) => i !== index))} variant="secondary">
                  Remove
                </Button>
              </div>
            ) : null}
          </fieldset>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button onClick={() => setRows((c) => [...c, blankRow()])} variant="secondary">
            Add KPI
          </Button>
          <p className={total === 100 ? "text-sm text-foreground" : "text-sm text-danger"} role="status">
            {`Total weight ${total} of 100`}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

function EndDialog({
  employeeId,
  onClose,
  onDone,
}: {
  employeeId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const formattingContext = useFormattingContext();
  const [on, setOn] = useState(() =>
    tenantToday({ timezone: formattingContext?.timezone }),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await workRequest("kpi", "/scorecards/end", {
        method: "POST",
        inline: true,
        body: { employeeId, effectiveTo: on },
      });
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
            End scorecard
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="End scorecard"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <DateField label="Last day" onChange={setOn} required value={on} />
      </div>
    </Dialog>
  );
}

function EligibilityPanel({ kpis }: { kpis: Kpi[] }) {
  const [definitionId, setDefinitionId] = useState("");
  const [view, setView] = useState<EligibilityView | null>(null);
  const [levelIds, setLevelIds] = useState<string[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [workProfileIds, setWorkProfileIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!definitionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await workRequest<EligibilityView>("kpi", `/eligibility/${definitionId}`);
        if (cancelled) return;
        setView(result);
        setLevelIds(result.eligibility.levelIds);
        setTeamIds(result.eligibility.teamIds);
        setWorkProfileIds(result.eligibility.workProfileIds);
        setSaved(false);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(failure(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [definitionId]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await workRequest("kpi", `/eligibility/${definitionId}`, {
        method: "PUT",
        inline: true,
        body: { levelIds, teamIds, workProfileIds },
      });
      setSaved(true);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const toOptions = (rows: Array<{ id: string; name: string }>) =>
    rows.map((r) => ({ value: r.id, label: r.name }));

  return (
    <SectionCard title="Eligibility">
      <div className="grid max-w-2xl gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <SelectField
          label="KPI"
          onChange={(v) => {
            setView(null);
            setDefinitionId(v);
          }}
          options={kpis.map((k) => ({ value: k.id, label: k.name }))}
          placeholder="Choose a KPI"
          value={definitionId}
        />
        {view ? (
          <>
            <MultiSelectField label="Levels" onChange={setLevelIds} options={toOptions(view.options.levels)} value={levelIds} />
            <MultiSelectField label="Teams" onChange={setTeamIds} options={toOptions(view.options.teams)} value={teamIds} />
            <MultiSelectField
              label="Work profiles"
              onChange={setWorkProfileIds}
              options={toOptions(view.options.workProfiles)}
              value={workProfileIds}
            />
            <div className="flex items-center gap-3">
              <Button loading={busy} onClick={() => void save()}>
                Save eligibility
              </Button>
              {saved ? (
                <span className="text-sm text-foreground" role="status">
                  Saved
                </span>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}
