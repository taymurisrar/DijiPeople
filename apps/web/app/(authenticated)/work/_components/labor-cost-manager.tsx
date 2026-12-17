"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  RATE_KIND_LABELS,
  buildCostQuery,
  moneyLabel,
  rateWindowLabel,
  validateCostPeriod,
  type LaborRate,
  type LaborRateList,
  type ProjectLaborCost,
} from "../_lib/labor-cost";
import type { PersonOption } from "../_lib/people";
import { formatMinutes } from "../_lib/project-work";
import {
  BUDGET_STATUS_LABELS,
  budgetTone,
  unavailableLabel,
} from "../_lib/work-planning";
import { defaultUtilizationPeriod } from "../_lib/utilization";
import { workRequest } from "../_lib/work-client";
import { LaborRateDialogs, type RatePending } from "./labor-rate-dialogs";
import { SummaryTile } from "./summary-tile";

export type ProjectOption = { id: string; name: string };

/**
 * Confidential labor rates and project cost. The API only answers a caller who holds
 * labor-rates.read for rates and project-costs.read for a project's cost; anything else is its own
 * refusal message here. Rates are effective-dated: a change adds a row and ends the
 * previous one, so history is read, never rewritten. A person-day with no rate is
 * shown as unrated minutes, and every currency has its own total.
 */
export function LaborCostManager({
  canManage,
  canReadCost,
  canReadRates,
  initialRates,
  people,
  projects,
}: {
  canManage: boolean;
  canReadCost: boolean;
  canReadRates: boolean;
  initialRates: LaborRateList;
  people: readonly PersonOption[];
  projects: readonly ProjectOption[];
}) {
  const [rates, setRates] = useState<LaborRate[]>(initialRates.rates);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const [ratesLoading, setRatesLoading] = useState(false);
  const [pending, setPending] = useState<RatePending | null>(null);

  const [projectId, setProjectId] = useState("");
  const [period, setPeriod] = useState(() => defaultUtilizationPeriod());
  const [cost, setCost] = useState<ProjectLaborCost | null>(null);
  const [costLoading, setCostLoading] = useState(false);
  const [costError, setCostError] = useState<string | null>(null);

  const reloadRates = useCallback(async () => {
    setRatesLoading(true);
    setRatesError(null);
    try {
      const response = await workRequest<LaborRateList>("labor-rates", "");
      setRates(response.rates);
    } catch (e) {
      setRatesError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setRatesLoading(false);
    }
  }, []);

  useEffect(() => {
    setRates(initialRates.rates);
  }, [initialRates]);

  const loadCost = async () => {
    if (!projectId) {
      setCostError("Choose a project.");
      return;
    }
    const problem = validateCostPeriod(period);
    if (problem) {
      setCostError(problem);
      return;
    }
    setCostLoading(true);
    setCostError(null);
    try {
      setCost(
        await workRequest<ProjectLaborCost>(
          "work-labor-cost",
          `/projects/${encodeURIComponent(projectId)}?${buildCostQuery(period)}`,
        ),
      );
    } catch (e) {
      setCost(null);
      setCostError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setCostLoading(false);
    }
  };

  const rateColumns: DataTableColumn<LaborRate>[] = [
    {
      key: "person",
      header: "Person",
      sortable: true,
      sortAccessor: (row) => row.employeeName,
      searchAccessor: (row) => row.employeeName,
      render: (row) => (
        <span className="font-medium text-foreground">{row.employeeName}</span>
      ),
    },
    {
      key: "kind",
      header: "Kind",
      sortable: true,
      sortAccessor: (row) => row.kind,
      render: (row) => RATE_KIND_LABELS[row.kind],
    },
    {
      key: "amount",
      header: "Rate per hour",
      sortable: true,
      sortAccessor: (row) => Number(row.amount),
      render: (row) => moneyLabel(row.amount, row.currency),
    },
    {
      key: "window",
      header: "Effective",
      sortable: true,
      sortAccessor: (row) => row.effectiveFrom,
      render: (row) => (
        <div className="grid gap-1">
          <span>{rateWindowLabel(row)}</span>
          <StatusPill tone={row.effectiveTo ? "muted" : "good"}>
            {row.effectiveTo ? "Ended" : "Current"}
          </StatusPill>
        </div>
      ),
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "Actions",
            render: (row: LaborRate) =>
              row.effectiveTo ? null : (
                <Button
                  onClick={() => setPending({ kind: "end", rate: row })}
                  size="xs"
                  variant="outline"
                >
                  {`End rate for ${row.employeeName}`}
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {canReadRates ? (
        <SectionCard title="Rates">
          <div className="grid min-w-0 gap-4">
            {canManage ? (
              <div>
                <Button onClick={() => setPending({ kind: "create" })}>
                  Add rate
                </Button>
              </div>
            ) : null}
            {ratesError ? (
              <div className="grid gap-3" role="alert">
                <p className="text-sm text-danger">{ratesError}</p>
                <div>
                  <Button
                    onClick={() => void reloadRates()}
                    variant="secondary"
                  >
                    Retry
                  </Button>
                </div>
              </div>
            ) : null}
            <div aria-busy={ratesLoading} className="min-w-0">
              <DataTable
                columns={rateColumns}
                emptyState={
                  <EmptyState
                    description="Effective-dated cost and billable rates appear here."
                    title="No rates yet"
                  />
                }
                entityLogicalName="labor-rates"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: 10, total: rates.length }}
                rows={rates}
                searchPlaceholder="Search rates"
              />
            </div>
          </div>
        </SectionCard>
      ) : null}

      {canReadCost ? (
        <SectionCard title="Project cost and margin">
          <div className="grid min-w-0 gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <SelectField
                label="Project"
                onChange={setProjectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                placeholder="Select a project"
                value={projectId}
              />
              <DateField
                label="Cost period start"
                onChange={(from) => setPeriod((p) => ({ ...p, from }))}
                value={period.from}
              />
              <DateField
                label="Cost period end"
                onChange={(to) => setPeriod((p) => ({ ...p, to }))}
                value={period.to}
              />
              <Button
                loading={costLoading}
                onClick={() => void loadCost()}
                variant="secondary"
              >
                Show cost
              </Button>
            </div>
            {costError ? (
              <p className="text-sm text-danger" role="alert">
                {costError}
              </p>
            ) : null}
            {costLoading && !cost ? (
              <div
                aria-busy="true"
                aria-label="Loading cost"
                className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
                role="status"
              />
            ) : null}
            {cost ? <CostResult cost={cost} /> : null}
          </div>
        </SectionCard>
      ) : null}

      <LaborRateDialogs
        onClose={() => setPending(null)}
        onDone={() => void reloadRates()}
        pending={pending}
        people={people}
      />
    </div>
  );
}

function CostResult({ cost }: { cost: ProjectLaborCost }) {
  return (
    <div className="grid min-w-0 gap-4" data-testid="cost-result">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile
          label="Recognised time"
          value={formatMinutes(cost.recognisedMinutes)}
        />
        <SummaryTile
          label="Billable time"
          value={formatMinutes(cost.billable.minutes)}
        />
        <SummaryTile
          label="Unrated cost time"
          value={formatMinutes(cost.cost.unratedMinutes)}
        />
        <SummaryTile
          label="Unrated billable time"
          value={formatMinutes(cost.billable.unratedMinutes)}
        />
      </div>
      {cost.cost.unratedMinutes > 0 ? (
        <p className="text-sm text-foreground" role="status">
          {`${formatMinutes(cost.cost.unratedMinutes)} had no cost rate in force and is not costed.`}
        </p>
      ) : null}
      {cost.truncated ? (
        <p className="text-sm text-muted" role="status">
          More evidence exists than can be costed exactly; narrow the period.
        </p>
      ) : null}
      <ul aria-label="Money budgets" className="grid gap-2">
        <MoneyBudgetLine label="Cost budget" line={cost.budget.cost} />
        <MoneyBudgetLine
          label="Billable value budget"
          line={cost.budget.billableValue}
        />
      </ul>
      {cost.margin.length ? (
        <ul
          aria-label="Cost, value and margin by currency"
          className="grid gap-2"
        >
          {cost.margin.map((line) => (
            <li
              className="grid gap-1 rounded-xl border border-border p-3 text-sm sm:grid-cols-4"
              data-testid={`margin-${line.currency}`}
              key={line.currency}
            >
              <span className="font-medium text-foreground">
                {line.currency}
              </span>
              <span>{`Cost: ${moneyLabel(line.cost, line.currency)}`}</span>
              <span>{`Billable value: ${moneyLabel(line.billableValue, line.currency)}`}</span>
              <span>{`Margin: ${moneyLabel(line.margin, line.currency)}`}</span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          description="No costed time in this period."
          title="Nothing to cost"
        />
      )}
    </div>
  );
}

function MoneyBudgetLine({
  label,
  line,
}: {
  label: string;
  line: ProjectLaborCost["budget"]["cost"];
}) {
  return (
    <li className="grid gap-1 rounded-xl border border-border p-3 text-sm sm:grid-cols-4">
      <span className="font-medium text-foreground">{label}</span>
      {line.available ? (
        <>
          <span>{`Budget: ${moneyLabel(line.budget, line.currency)}`}</span>
          <span>
            {`Used: ${moneyLabel(line.cost, line.currency)}${line.costIsFloor ? " or more" : ""}`}
          </span>
          <StatusPill tone={budgetTone(line.status)}>
            {`${line.burnPercent}% ${BUDGET_STATUS_LABELS[line.status]}`}
          </StatusPill>
        </>
      ) : (
        <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(line.reason)}`}</StatusPill>
      )}
    </li>
  );
}
