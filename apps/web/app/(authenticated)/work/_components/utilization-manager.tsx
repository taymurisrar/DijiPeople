"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { buildWorkloadQuery, formatMinutes } from "../_lib/project-work";
import {
  CAPACITY_BASIS_LABELS,
  aggregatePercent,
  buildUtilizationQuery,
  defaultUtilizationPeriod,
  percentLabel,
  unavailableReasonLabel,
  validateUtilizationPeriod,
  type UtilizationPerson,
  type UtilizationResponse,
} from "../_lib/utilization";
import { workRequest } from "../_lib/work-client";
import { UtilizationSourcesDialog } from "./utilization-sources-dialog";

export type TeamOption = { id: string; name: string };

/**
 * Authentic utilization for the people the viewer reaches (the API decides who:
 * an employee sees their own, a manager their reach). Minutes are the figures; the
 * percentage is shown only when there is a denominator and is "Unavailable" with
 * its reason otherwise, as text and never colour alone. There is no score and no
 * ranking: the table sorts by whatever column the viewer chooses, name first.
 */
export function UtilizationManager({
  employeeId,
  initialPeriod,
  teams,
}: {
  /** One person, when a dashboard tile opened this page for the viewer alone. */
  employeeId?: string;
  /** The period a dashboard tile opened this page for. */
  initialPeriod?: { from: string; to: string };
  teams: readonly TeamOption[];
}) {
  const [period, setPeriod] = useState(
    () => initialPeriod ?? defaultUtilizationPeriod(),
  );
  const [teamId, setTeamId] = useState("");
  const [data, setData] = useState<UtilizationResponse | null>(null);
  // The period the table on screen was loaded for: the sources dialog must match it.
  const [loadedQuery, setLoadedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Only the newest request may write the table. The page loads a default period on
  // mount; a person who chooses dates and presses the button before that first response
  // lands must not have it overwrite their period (and the period the sources dialog is
  // opened for) with the default one. This was the source of Flow W's intermittent
  // "Recognised 0m" in the dialog (ITEM-0257).
  const latestRequest = useRef(0);
  const [open, setOpen] = useState<{
    employeeId: string;
    name: string;
    query: string;
  } | null>(null);

  const load = useCallback(
    async (range: { from: string; to: string }, team: string) => {
      const problem = validateUtilizationPeriod(range);
      if (problem) {
        setFormError(problem);
        return;
      }
      setFormError(null);
      const requestId = ++latestRequest.current;
      setLoading(true);
      setError(null);
      try {
        const query = buildWorkloadQuery(range);
        const response = await workRequest<UtilizationResponse>(
          "work-utilization",
          `?${buildUtilizationQuery({
            ...range,
            teamId: team || undefined,
            employeeId,
          })}`,
        );
        if (requestId !== latestRequest.current) return;
        setData(response);
        setLoadedQuery(query);
      } catch (e) {
        if (requestId !== latestRequest.current) return;
        setData(null);
        setError(e instanceof Error ? e.message : "The request failed.");
      } finally {
        if (requestId === latestRequest.current) setLoading(false);
      }
    },
    [employeeId],
  );

  useEffect(() => {
    void load(initialPeriod ?? defaultUtilizationPeriod(), "");
  }, [initialPeriod, load]);

  const teamOptions = useMemo(
    () => [
      { value: "", label: "All teams" },
      ...teams.map((team) => ({ value: team.id, label: team.name })),
    ],
    [teams],
  );

  const columns: DataTableColumn<UtilizationPerson>[] = [
    {
      key: "person",
      header: "Person",
      sortable: true,
      sortAccessor: (row) => row.name,
      searchAccessor: (row) => row.name,
      render: (row) => (
        <span className="font-medium text-foreground">{row.name}</span>
      ),
    },
    {
      key: "capacity",
      header: "Capacity",
      sortable: true,
      sortAccessor: (row) => row.capacityMinutes,
      render: (row) => (
        <div className="grid gap-1">
          <span>{formatMinutes(row.capacityMinutes)}</span>
          {row.downtimeMinutes ? (
            <span className="text-xs text-muted">
              {`${formatMinutes(row.downtimeMinutes)} lost to outages`}
            </span>
          ) : null}
          {row.capacityBasis !== "SCHEDULE" ? (
            <StatusPill tone="warning">
              {CAPACITY_BASIS_LABELS[row.capacityBasis]}
            </StatusPill>
          ) : null}
        </div>
      ),
    },
    {
      key: "recognised",
      header: "Recognised",
      sortable: true,
      sortAccessor: (row) => row.recognisedMinutes,
      render: (row) => formatMinutes(row.recognisedMinutes),
    },
    {
      key: "blocked",
      header: "Blocked",
      sortable: true,
      sortAccessor: (row) => row.blockedMinutes,
      render: (row) => formatMinutes(row.blockedMinutes),
    },
    {
      key: "missing",
      header: "Missing",
      sortable: true,
      sortAccessor: (row) => row.missingMinutes,
      render: (row) => formatMinutes(row.missingMinutes),
    },
    {
      key: "overtime",
      header: "Overtime",
      sortable: true,
      sortAccessor: (row) => row.overtime.overtimeMinutes,
      render: (row) => formatMinutes(row.overtime.overtimeMinutes),
    },
    {
      key: "billable",
      header: "Billable",
      sortable: true,
      sortAccessor: (row) => row.billable.billableMinutes,
      render: (row) =>
        row.billable.billablePercent === null ? (
          <StatusPill tone="muted">
            {`${percentLabel(null)}: ${unavailableReasonLabel(row.billable.unavailableReason) ?? "No denominator"}`}
          </StatusPill>
        ) : (
          <div className="grid gap-1">
            <span>{formatMinutes(row.billable.billableMinutes)}</span>
            <StatusPill tone="neutral">
              {percentLabel(row.billable.billablePercent)}
            </StatusPill>
          </div>
        ),
    },
    {
      key: "utilization",
      header: "Utilization",
      sortable: true,
      sortAccessor: (row) => row.utilizationPercent ?? -1,
      render: (row) =>
        row.utilizationPercent === null ? (
          <StatusPill tone="muted">
            {`${percentLabel(null)}: ${unavailableReasonLabel(row.unavailableReason) ?? "No denominator"}`}
          </StatusPill>
        ) : (
          <StatusPill tone="neutral">
            {percentLabel(row.utilizationPercent)}
          </StatusPill>
        ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <Button
          onClick={() =>
            setOpen({
              employeeId: row.employeeId,
              name: row.name,
              query: loadedQuery,
            })
          }
          size="xs"
          variant="outline"
        >
          {`Sources for ${row.name}`}
        </Button>
      ),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <section
        aria-label="Utilization period"
        className="flex flex-wrap items-end gap-4"
      >
        <DateField
          label="Period start"
          onChange={(from) => setPeriod((p) => ({ ...p, from }))}
          value={period.from}
        />
        <DateField
          label="Period end"
          onChange={(to) => setPeriod((p) => ({ ...p, to }))}
          value={period.to}
        />
        {teams.length ? (
          <SelectField
            label="Team"
            onChange={setTeamId}
            options={teamOptions}
            value={teamId}
          />
        ) : null}
        <Button
          loading={loading}
          onClick={() => void load(period, teamId)}
          variant="secondary"
        >
          Show utilization
        </Button>
      </section>
      {formError ? (
        <p className="text-sm text-danger" role="alert">
          {formError}
        </p>
      ) : null}

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button
              onClick={() => void load(period, teamId)}
              variant="secondary"
            >
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <section
        aria-busy={loading}
        aria-label="Utilization by person"
        className="min-w-0"
      >
        {loading && !data ? (
          <div
            aria-busy="true"
            aria-label="Loading utilization"
            className="h-32 animate-pulse rounded-[24px] bg-surface-strong"
            role="status"
          />
        ) : data ? (
          <div className="grid gap-3">
          <p className="text-sm text-muted" data-testid="list-total">
            Aggregate utilization:{" "}
            <span className="font-semibold text-foreground">
              {(() => {
                const percent = aggregatePercent(data.people);
                return percent === null ? "Unavailable" : `${percent}%`;
              })()}
            </span>
          </p>
          <DataTable
            columns={columns}
            emptyState={
              <EmptyState
                description="People you can see appear here with their capacity and recognised work."
                title="No one to show"
              />
            }
            entityLogicalName="work-utilization"
            getRowKey={(row) => row.employeeId}
            pagination={{ page: 1, pageSize: 25, total: data.people.length }}
            rows={data.people}
            searchPlaceholder="Search people"
          />
          </div>
        ) : null}
        {data?.truncated ? (
          <p className="mt-3 text-sm text-muted" role="status">
            More people or evidence exist than can be shown; narrow the team or period.
          </p>
        ) : null}
      </section>

      {open ? (
        <UtilizationSourcesDialog
          employeeId={open.employeeId}
          key={`${open.employeeId}-${open.query}`}
          name={open.name}
          onClose={() => setOpen(null)}
          query={open.query}
        />
      ) : null}
    </div>
  );
}
