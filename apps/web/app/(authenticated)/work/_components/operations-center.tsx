"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import {
  TILE_STATE_LABELS,
  drillHref,
  tileStateTone,
  type TileState,
} from "../_lib/dashboards";
import {
  AGAINST_PLAN_LABELS,
  ALERT_RULE_LABELS,
  EVENT_LABELS,
  READING_LABELS,
  evidenceSummary,
  readingTone,
  type Accountability,
  type AccountabilityRow,
  type Forecast,
  type ForecastRow,
  type HealthAlert,
  type HealthAlerts,
  type Overview,
  type Timeline,
} from "../_lib/operations";
import type { PersonOption } from "../_lib/people";
import { formatMinutes } from "../_lib/project-work";
import { WorkRequestError, workRequest } from "../_lib/work-client";
import { Tile } from "./dashboard-manager";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

type Section<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** The API refused the section for this caller; it is left out rather than shown as broken. */
  refused: boolean;
};

function useSection<T>(path: string | null, resource = "work-operations" as const) {
  const [state, setState] = useState<Section<T>>({
    data: null,
    loading: path !== null,
    error: null,
    refused: false,
  });
  const ticket = useRef(0);
  const load = useCallback(async () => {
    if (path === null) return;
    const mine = ++ticket.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await workRequest<T>(resource, path, { inline: true });
      if (mine === ticket.current) {
        setState({ data, loading: false, error: null, refused: false });
      }
    } catch (e) {
      if (mine !== ticket.current) return;
      const refused = e instanceof WorkRequestError && e.status === 403;
      setState({
        data: null,
        loading: false,
        refused,
        error: e instanceof Error ? e.message : "The request failed.",
      });
    }
  }, [path, resource]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the one-shot loading state is intended
    void load();
  }, [load]);
  return { ...state, reload: load };
}

function SectionBody<T>({
  section,
  title,
  children,
}: {
  section: Section<T> & { reload: () => void };
  title: string;
  children: (data: T) => React.ReactNode;
}) {
  if (section.refused) return null;
  return (
    <SectionCard title={title}>
      {section.error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{section.error}</p>
          <div>
            <Button onClick={section.reload} size="xs" variant="outline">
              Retry
            </Button>
          </div>
        </div>
      ) : section.loading && !section.data ? (
        <div
          aria-busy="true"
          aria-label={`Loading ${title}`}
          className="h-32 animate-pulse rounded-[20px] bg-surface-strong"
          role="status"
        />
      ) : section.data ? (
        children(section.data)
      ) : null}
    </SectionCard>
  );
}

function Standing({ state, reason }: { state: TileState; reason?: string }) {
  if (state === "OK") return null;
  return (
    <div className="grid gap-1">
      <StatusPill tone={tileStateTone(state)}>
        {TILE_STATE_LABELS[state]}
      </StatusPill>
      {reason ? <span className="text-xs text-muted">{reason}</span> : null}
    </div>
  );
}

function figure(value: number, href: string, label: string) {
  return (
    <a
      aria-label={label}
      className="font-semibold text-accent underline underline-offset-2"
      href={href}
    >
      {value}
    </a>
  );
}

const ALERT_COLUMNS: DataTableColumn<HealthAlert>[] = [
  {
    key: "rule",
    header: "Alert",
    sortable: true,
    sortAccessor: (row) => ALERT_RULE_LABELS[row.rule],
    render: (row) => ALERT_RULE_LABELS[row.rule],
  },
  {
    key: "person",
    header: "Person",
    sortable: true,
    sortAccessor: (row) => row.name,
    searchAccessor: (row) => row.name,
    render: (row) => <span className="font-medium">{row.name}</span>,
  },
  {
    key: "evidence",
    header: "Evidence",
    render: (row) => (
      <div className="grid gap-1">
        <span>{evidenceSummary(row.rule, row.evidence)}</span>
        <span className="text-xs text-muted">{row.explanation}</span>
      </div>
    ),
  },
  {
    key: "standing",
    header: "Standing",
    render: (row) => <Standing reason={row.reason} state={row.state} />,
  },
  {
    key: "open",
    header: "Source",
    render: (row) => (
      <Button
        aria-label={`Open the figures behind ${ALERT_RULE_LABELS[row.rule]} for ${row.name}`}
        href={drillHref(row.drill)}
        size="xs"
        variant="outline"
      >
        Open
      </Button>
    ),
  },
];

const ACCOUNTABILITY_COLUMNS: DataTableColumn<AccountabilityRow>[] = [
  {
    key: "person",
    header: "Person",
    sortable: true,
    sortAccessor: (row) => row.name,
    searchAccessor: (row) => row.name,
    render: (row) => (
      <div className="grid gap-1">
        <span className="font-medium text-foreground">{row.name}</span>
        <Standing reason={row.reason} state={row.state} />
      </div>
    ),
  },
  {
    key: "overdueWork",
    header: "Work past due",
    sortable: true,
    sortAccessor: (row) => row.overdueWork.value,
    render: (row) =>
      figure(
        row.overdueWork.value,
        drillHref(row.overdueWork.drill),
        `Work past due for ${row.name}`,
      ),
  },
  {
    key: "overdueBlockers",
    header: "Blockers to clear, overdue",
    sortable: true,
    sortAccessor: (row) => row.overdueBlockers.value,
    render: (row) =>
      figure(
        row.overdueBlockers.value,
        drillHref(row.overdueBlockers.drill),
        `Overdue blockers for ${row.name}`,
      ),
  },
  {
    key: "causes",
    header: "Open blockers on their work, by judged cause",
    render: (row) => {
      const c = row.openBlockersOnWork.byCause;
      const parts: Array<[string, number, string]> = [
        ["Worker-controllable", c.workerControllable, "WORKER_CONTROLLABLE"],
        ["Team-controllable", c.teamControllable, "TEAM_CONTROLLABLE"],
        ["Management", c.management, "MANAGEMENT"],
        ["External", c.external, "EXTERNAL"],
        ["Not judged", c.undetermined, "UNDETERMINED"],
      ];
      return (
        <ul className="grid gap-0.5 text-sm">
          {parts
            .filter(([, n]) => n > 0)
            .map(([label, n, cause]) => (
              <li className="flex gap-2" key={cause}>
                <span className="text-muted">{label}</span>
                {figure(
                  n,
                  drillHref(row.openBlockersOnWork.causeDrills[cause]),
                  `${label} blockers on the work of ${row.name}`,
                )}
              </li>
            ))}
          {row.openBlockersOnWork.value === 0 ? (
            <li className="text-muted">None open</li>
          ) : null}
        </ul>
      );
    },
  },
  {
    key: "allocation",
    header: "Allocation",
    render: (row) =>
      row.allocation ? (
        <div className="grid gap-0.5 text-sm">
          <span>
            {row.allocation.loadPercent === null
              ? "Load unavailable"
              : `${row.allocation.loadPercent}% committed`}
          </span>
          <span className="text-muted">
            {`${formatMinutes(row.allocation.committedMinutes)}, ${row.allocation.unestimatedItems} without an estimate`}
          </span>
        </div>
      ) : (
        <span className="text-muted">Nothing assigned</span>
      ),
  },
  {
    key: "utilization",
    header: "Utilization",
    render: (row) =>
      row.utilization.percent === null ? (
        <StatusPill tone="muted">Unavailable</StatusPill>
      ) : (
        <a
          className="text-accent underline underline-offset-2"
          href={drillHref(row.utilization.drill)}
        >
          {`${row.utilization.percent}%`}
        </a>
      ),
  },
  {
    key: "readings",
    header: "Readings",
    render: (row) =>
      row.readings.length ? (
        <div className="flex flex-wrap gap-1">
          {row.readings.map((reading) => (
            <StatusPill key={reading} tone={readingTone(reading)}>
              {READING_LABELS[reading]}
            </StatusPill>
          ))}
        </div>
      ) : (
        <span className="text-muted">None</span>
      ),
  },
];

const FORECAST_COLUMNS: DataTableColumn<ForecastRow>[] = [
  {
    key: "project",
    header: "Project",
    sortable: true,
    sortAccessor: (row) => row.projectName,
    searchAccessor: (row) => row.projectName,
    render: (row) => <span className="font-medium">{row.projectName}</span>,
  },
  {
    key: "remaining",
    header: "Estimated work left",
    render: (row) => (
      <div className="grid gap-0.5 text-sm">
        <span>{formatMinutes(row.remainingMinutes)}</span>
        <span className="text-muted">{`${row.unestimatedItems} without an estimate`}</span>
      </div>
    ),
  },
  {
    key: "forecast",
    header: "Forecast range",
    render: (row) =>
      row.forecast.available ? (
        <span>
          {`${row.forecast.earliestDate} to ${row.forecast.likelyDate ?? "unknown"}`}
        </span>
      ) : (
        <StatusPill tone="muted">Unavailable</StatusPill>
      ),
  },
  {
    key: "plan",
    header: "Against plan",
    render: (row) =>
      row.againstPlan ? (
        <span>
          {AGAINST_PLAN_LABELS[row.againstPlan] ?? row.againstPlan}
          {row.plannedEnd ? ` (${row.plannedEnd})` : ""}
        </span>
      ) : (
        <span className="text-muted">Not available</span>
      ),
  },
  {
    key: "standing",
    header: "Standing",
    render: (row) => <Standing reason={row.reason} state={row.state} />,
  },
];

/**
 * The executive operations center: bottlenecks, approval delays, workforce-health
 * alerts, manager accountability, the delivery forecast and an employee timeline.
 * Every section is read under the viewer's own reach; a section the API refuses for
 * this viewer is left out, and a figure it could not compute is shown as such with
 * its reason, never as zero. People are listed by name; nothing here ranks them.
 */
export function OperationsCenter({
  people,
  selfId,
}: {
  people: PersonOption[];
  selfId: string | null;
}) {
  const formattingContext = useFormattingContext();
  const overview = useSection<Overview>("/overview");
  const alerts = useSection<HealthAlerts>("/health-alerts");
  const accountability = useSection<Accountability>("/accountability");
  const forecast = useSection<Forecast>("/forecast");
  const [employeeId, setEmployeeId] = useState(selfId ?? "");
  const timeline = useSection<Timeline>(
    `/timeline${employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : ""}`,
  );
  const personOptions = useMemo(
    () => [
      { value: selfId ?? "", label: "Me" },
      ...people
        .filter((p) => p.id !== selfId)
        .map((p) => ({ value: p.id, label: p.name })),
    ],
    [people, selfId],
  );

  return (
    <div className="grid gap-6">
      <SectionBody section={overview} title="Bottlenecks and delays">
        {(data) => (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.tiles.map((tile) => (
              <Tile key={tile.key} tile={tile} />
            ))}
          </div>
        )}
      </SectionBody>

      <SectionBody section={alerts} title="Workforce health alerts">
        {(data) => (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              <Standing reason={data.reason} state={data.state} />
              <span>{`As of ${formatDateTime(data.asOf, formattingContext)}`}</span>
            </div>
            <DataTable
              columns={ALERT_COLUMNS}
              emptyState={
                <EmptyState
                  description="No one in reach crosses an alert threshold."
                  title="No alerts"
                />
              }
              entityLogicalName="work-health-alerts"
              getRowKey={(row) => row.id}
              pagination={{ page: 1, pageSize: 25, total: data.alerts.length }}
              rows={data.alerts}
              searchPlaceholder="Search people"
            />
          </div>
        )}
      </SectionBody>

      <SectionBody section={accountability} title="Accountability in reach">
        {(data) => (
          <div className="grid gap-3">
            <Standing reason={data.reason} state={data.state} />
            <DataTable
              columns={ACCOUNTABILITY_COLUMNS}
              emptyState={
                <EmptyState
                  description="People in your reach appear here."
                  title="No one to show"
                />
              }
              entityLogicalName="work-accountability"
              getRowKey={(row) => row.employeeId}
              pagination={{ page: 1, pageSize: 25, total: data.rows.length }}
              rows={data.rows}
              searchPlaceholder="Search people"
            />
          </div>
        )}
      </SectionBody>

      <SectionBody section={forecast} title="Delivery forecast">
        {(data) => (
          <DataTable
            columns={FORECAST_COLUMNS}
            emptyState={
              <EmptyState
                description="Projects with open work in your reach appear here."
                title="No projects to forecast"
              />
            }
            entityLogicalName="work-forecast"
            getRowKey={(row) => row.projectId}
            pagination={{ page: 1, pageSize: 25, total: data.projects.length }}
            rows={data.projects}
            searchPlaceholder="Search projects"
          />
        )}
      </SectionBody>

      <SectionCard title="Timeline">
        <div className="grid gap-4">
          {people.length ? (
            <SelectField
              label="Person"
              onChange={setEmployeeId}
              options={personOptions}
              value={employeeId}
            />
          ) : null}
          {timeline.error ? (
            <div className="grid gap-3" role="alert">
              <p className="text-sm text-danger">{timeline.error}</p>
              <div>
                <Button onClick={timeline.reload} size="xs" variant="outline">
                  Retry
                </Button>
              </div>
            </div>
          ) : timeline.loading && !timeline.data ? (
            <div
              aria-busy="true"
              aria-label="Loading timeline"
              className="h-24 animate-pulse rounded-[20px] bg-surface-strong"
              role="status"
            />
          ) : timeline.data ? (
            timeline.data.events.length ? (
              <ol className="grid gap-2" data-testid="timeline">
                {timeline.data.events.map((event) => (
                  <li
                    className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 text-sm"
                    key={event.key}
                  >
                    <span>
                      <span className="font-medium text-foreground">
                        {EVENT_LABELS[event.kind]}
                      </span>
                      {event.title ? ` - ${event.title}` : ""}
                    </span>
                    <span className="text-muted">{formatDateTime(event.at, formattingContext)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState
                description="No recorded events in this period."
                title="Nothing to show"
              />
            )
          ) : null}
          {timeline.data ? <Standing reason={timeline.data.reason} state={timeline.data.state} /> : null}
        </div>
      </SectionCard>
    </div>
  );
}
