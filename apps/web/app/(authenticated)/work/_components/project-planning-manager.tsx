"use client";

import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatMinutes } from "../_lib/project-work";
import {
  ASSUMPTION_LABELS,
  BUDGET_BASIS_LABELS,
  BUDGET_STATUS_LABELS,
  budgetTone,
  buildBudgetQuery,
  unavailableLabel,
  validateBudgetWindow,
  type ProjectBudget,
  type ProjectForecast,
  type RetainerConsumption,
  type RetainerValue,
} from "../_lib/work-planning";
import { percentLabel } from "../_lib/utilization";
import { workRequest } from "../_lib/work-client";
import { ProgressBar, SummaryTile } from "./summary-tile";

export type ProjectOption = { id: string; name: string };

/**
 * Hours budget burn and the delivery forecast for one project. Both are minutes and
 * dates only. A figure the API could not compute is shown as Unavailable with its
 * reason in words, never as zero, and the forecast is a range with its assumptions
 * listed, not a single date.
 */
export function ProjectPlanningManager({
  projects,
}: {
  projects: readonly ProjectOption[];
}) {
  const [projectId, setProjectId] = useState("");
  const [window, setWindow] = useState({ from: "", to: "" });
  const [budget, setBudget] = useState<ProjectBudget | null>(null);
  const [forecast, setForecast] = useState<ProjectForecast | null>(null);
  const [retainer, setRetainer] = useState<RetainerConsumption | null>(null);
  const [retainerValue, setRetainerValue] = useState<RetainerValue | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!projectId) {
      setError("Choose a project.");
      return;
    }
    const problem = validateBudgetWindow(window);
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    setError(null);
    const base = `/projects/${encodeURIComponent(projectId)}`;
    const query = buildBudgetQuery(window);
    try {
      const [b, f, r, v] = await Promise.all([
        workRequest<ProjectBudget>(
          "work-planning",
          `${base}/budget${query ? `?${query}` : ""}`,
        ),
        workRequest<ProjectForecast>("work-planning", `${base}/forecast`),
        // Retainer hours are work-management; a tenant or caller without them just
        // has no retainer panel, which is not a failure of the figures above.
        workRequest<RetainerConsumption>(
          "work-retainers",
          `${base}/consumption`,
          { inline: true },
        ).catch(() => null),
        // The value is project-costs.read only: a 403 simply omits the value row, and
        // must not raise the blocking error modal (BUG-4788).
        workRequest<RetainerValue>(
          "work-labor-cost",
          `${base}/retainer`,
          { inline: true },
        ).catch(() => null),
      ]);
      setBudget(b);
      setForecast(f);
      setRetainer(r);
      setRetainerValue(v);
    } catch (e) {
      setBudget(null);
      setForecast(null);
      setRetainer(null);
      setRetainerValue(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <section
        aria-label="Project planning"
        className="flex flex-wrap items-end gap-4"
      >
        <SelectField
          label="Project"
          onChange={setProjectId}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
          placeholder="Select a project"
          value={projectId}
        />
        <DateField
          label="Window start"
          onChange={(from) => setWindow((w) => ({ ...w, from }))}
          value={window.from}
        />
        <DateField
          label="Window end"
          onChange={(to) => setWindow((w) => ({ ...w, to }))}
          value={window.to}
        />
        <Button
          loading={loading}
          onClick={() => void load()}
          variant="secondary"
        >
          Show planning
        </Button>
      </section>

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          {projectId ? (
            <div>
              <Button onClick={() => void load()} variant="secondary">
                Retry
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {loading && !budget ? (
        <div
          aria-busy="true"
          aria-label="Loading planning"
          className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
          role="status"
        />
      ) : null}

      {!loading && !error && !budget && !forecast ? (
        <EmptyState
          description="Choose a project to see its hours budget and delivery forecast."
          title="No project selected"
        />
      ) : null}

      {budget ? <BudgetPanel budget={budget} /> : null}
      {forecast ? <ForecastPanel forecast={forecast} /> : null}
      {retainer && retainer.retainer.available ? (
        <RetainerPanel consumption={retainer} value={retainerValue} />
      ) : null}
    </div>
  );
}

function BudgetPanel({ budget }: { budget: ProjectBudget }) {
  const hours = budget.hours;
  return (
    <SectionCard title="Hours budget">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" data-testid="budget-result">
        <p className="text-sm text-muted">
          {BUDGET_BASIS_LABELS[budget.budgetBasis] ?? budget.budgetBasis}
        </p>
        {hours.available ? (
          <>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryTile
                label="Budget"
                value={formatMinutes(hours.budgetMinutes)}
              />
              <SummaryTile
                label="Consumed"
                value={formatMinutes(hours.consumedMinutes)}
              />
              <SummaryTile
                label={hours.overrunMinutes > 0 ? "Overrun" : "Remaining"}
                value={formatMinutes(
                  hours.overrunMinutes > 0
                    ? hours.overrunMinutes
                    : hours.remainingMinutes,
                )}
              />
              <SummaryTile
                label="Burn"
                value={
                  <StatusPill tone={budgetTone(hours.status)}>
                    {`${percentLabel(hours.burnPercent)} ${BUDGET_STATUS_LABELS[hours.status]}`}
                  </StatusPill>
                }
              />
            </div>
            <ProgressBar label="Budget burn" percent={hours.burnPercent} />
          </>
        ) : (
          <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(hours.reason)}`}</StatusPill>
        )}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryTile
            label="Billable time"
            value={formatMinutes(budget.billable.billableMinutes)}
          />
          <SummaryTile
            label="Not billable"
            value={formatMinutes(budget.billable.nonBillableMinutes)}
          />
          <SummaryTile
            label="Unclassified"
            value={formatMinutes(budget.billable.unclassifiedMinutes)}
          />
          <SummaryTile
            label="Billable share"
            value={
              budget.billable.billablePercent === null
                ? `Unavailable: ${unavailableLabel(budget.billable.unavailableReason)}`
                : percentLabel(budget.billable.billablePercent)
            }
          />
        </div>
        {budget.truncated ? (
          <p className="text-sm text-muted" role="status">
            More evidence exists than can be counted exactly; narrow the window.
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}

function ForecastPanel({ forecast }: { forecast: ProjectForecast }) {
  const result = forecast.forecast;
  return (
    <SectionCard title="Delivery forecast">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" data-testid="forecast-result">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryTile
            label="Remaining estimate"
            value={formatMinutes(forecast.remainingMinutes)}
          />
          <SummaryTile label="Open items" value={forecast.openItems} />
          <SummaryTile
            label="Unestimated items"
            value={forecast.unestimatedItems}
          />
          <SummaryTile
            label="Blocked estimate"
            value={formatMinutes(forecast.blockedRemainingMinutes)}
          />
        </div>
        {result.available ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <SummaryTile label="Earliest" value={result.earliestDate} />
            <SummaryTile
              label="Likely"
              value={
                result.likelyDate ??
                `Unavailable: ${unavailableLabel(result.likelyUnavailableReason)}`
              }
            />
          </div>
        ) : (
          <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(result.reason)}`}</StatusPill>
        )}
        <SkillsPanel coverage={forecast.skills} />
        <ul
          aria-label="Forecast assumptions"
          className="grid gap-1 text-sm text-muted"
        >
          {forecast.assumptions.map((a) => (
            <li key={a}>{ASSUMPTION_LABELS[a] ?? a}</li>
          ))}
        </ul>
        {forecast.truncated ? (
          <p className="text-sm text-muted" role="status">
            More work exists than can be forecast exactly.
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}

function SkillsPanel({
  coverage,
}: {
  coverage: ProjectForecast["skills"] | undefined;
}) {
  if (!coverage) return null;
  if (!coverage.available) {
    return (
      <StatusPill tone="muted">{`Skills: ${unavailableLabel(coverage.reason)}`}</StatusPill>
    );
  }
  return (
    <ul aria-label="Skill coverage" className="grid gap-1 text-sm">
      {coverage.skills.map((s) => (
        <li className="flex flex-wrap items-center gap-2" key={s.skill}>
          <span className="font-medium">{s.skill}</span>
          <StatusPill tone={s.qualifiedPeople === 0 ? "danger" : "good"}>
            {s.qualifiedPeople === 0
              ? "No one qualified"
              : `${s.qualifiedPeople} qualified, ${s.verifiedPeople} verified`}
          </StatusPill>
          <span className="text-muted">{formatMinutes(s.netMinutes)}</span>
        </li>
      ))}
    </ul>
  );
}

function RetainerPanel({
  consumption,
  value,
}: {
  consumption: RetainerConsumption;
  value: RetainerValue | null;
}) {
  const r = consumption.retainer;
  if (!r.available) return null;
  const balance = r.balance;
  const money = value?.value;
  return (
    <SectionCard title="Retainer period">
      <div className="grid min-w-0 gap-4" data-testid="retainer-result">
        <p className="text-sm text-muted">{`${r.period.startsOn} to ${r.period.endsBefore} (${consumption.zone})`}</p>
        {balance.available ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryTile
              label="Allocated"
              value={formatMinutes(balance.allocatedMinutes)}
            />
            <SummaryTile
              label="Carried over"
              value={formatMinutes(balance.carriedOverMinutes)}
            />
            <SummaryTile
              label="Consumed"
              value={formatMinutes(balance.consumedMinutes)}
            />
            <SummaryTile
              label={balance.remainingMinutes < 0 ? "Overrun" : "Remaining"}
              value={formatMinutes(Math.abs(balance.remainingMinutes))}
            />
          </div>
        ) : (
          <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(balance.reason)}`}</StatusPill>
        )}
        {money ? (
          money.available ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <SummaryTile
                label="Value allowed"
                value={`${money.budget} ${money.currency}`}
              />
              <SummaryTile
                label="Value used"
                value={`${money.cost} ${money.currency}`}
              />
              <SummaryTile
                label="Value status"
                value={
                  <StatusPill tone={budgetTone(money.status)}>
                    {BUDGET_STATUS_LABELS[money.status]}
                  </StatusPill>
                }
              />
            </div>
          ) : (
            <StatusPill tone="muted">{`Value unavailable: ${unavailableLabel(money.reason)}`}</StatusPill>
          )
        ) : null}
      </div>
    </SectionCard>
  );
}
