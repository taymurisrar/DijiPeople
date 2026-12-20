"use client";

import { useCallback, useMemo, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  ACTION_KIND_LABELS,
  ACTION_STATUS_LABELS,
  INCIDENT_KIND_LABELS,
  INCIDENT_STATUSES,
  SEVERITY_LABELS,
  STATUS_LABELS,
  actionStatusTone,
  averageRatingLabel,
  buildPageQuery,
  incidentStatusTone,
  reporterLabel,
  severityTone,
  type Feedback,
  type Incident,
  type IncidentAction,
  type Paged,
} from "../_lib/incidents";
import type { PersonOption } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import {
  IncidentDialogs,
  type Caps,
  type NamedOption,
  type Pending,
} from "./incident-dialogs";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

type View = "reports" | "actions" | "feedback";

const VIEW_OPTIONS: Array<{ label: string; value: View }> = [
  { label: "Reports", value: "reports" },
  { label: "Actions", value: "actions" },
  { label: "Feedback", value: "feedback" },
];

/**
 * Incident and hazard reports, their corrective actions and service feedback. The API
 * decides what is in reach, what of each record the caller sees (a reporter is shown only
 * as disclosed), and whether each step is allowed. A report is never deleted here.
 */
export function IncidentsManager({
  assets,
  caps,
  initialActions,
  initialFeedback,
  initialIncidents,
  people,
}: {
  assets: NamedOption[];
  caps: Caps;
  initialActions: Paged<IncidentAction>;
  initialFeedback: Paged<Feedback>;
  initialIncidents: Paged<Incident>;
  people: PersonOption[];
}) {
  const formattingContext = useFormattingContext();
  const [view, setView] = useState<View>("reports");
  const [status, setStatus] = useState("");
  const [actionScope, setActionScope] = useState(caps.read ? "reach" : "mine");
  const [incidents, setIncidents] = useState(initialIncidents);
  const [actions, setActions] = useState(initialActions);
  const [feedback, setFeedback] = useState(initialFeedback);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const incidentsPath = caps.read ? "" : "/mine";
  const actionsPath = (scope: string) => (scope === "mine" || !caps.read ? "/actions/mine" : "/actions");
  const feedbackPath = caps.read ? "/feedback" : "/feedback/mine";

  const refresh = useCallback(
    async (next?: { status?: string; scope?: string }) => {
      setLoading(true);
      setError(null);
      try {
        const nextStatus = next?.status ?? status;
        const nextScope = next?.scope ?? actionScope;
        const [i, a, f] = await Promise.all([
          workRequest<Paged<Incident>>(
            "work-incidents",
            `${incidentsPath}?${buildPageQuery({ status: nextStatus })}`,
          ),
          workRequest<Paged<IncidentAction>>(
            "work-incidents",
            `${actionsPath(nextScope)}?${buildPageQuery({})}`,
          ),
          workRequest<Paged<Feedback>>(
            "work-incidents",
            `${feedbackPath}?${buildPageQuery({})}`,
          ),
        ]);
        setIncidents(i);
        setActions(a);
        setFeedback(f);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The request failed.");
      } finally {
        setLoading(false);
      }
    },
    // The paths depend only on the caller's fixed rights.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, actionScope],
  );

  const incidentColumns = useMemo<DataTableColumn<Incident>[]>(
    () => [
      {
        key: "report",
        header: "Report",
        sortable: true,
        sortAccessor: (row) => row.title,
        searchAccessor: (row) => `${row.title} ${row.description}`,
        render: (row) => (
          <div className="grid gap-1">
            <span className="font-medium text-foreground">{row.title}</span>
            <span className="text-xs text-muted">{INCIDENT_KIND_LABELS[row.kind]}</span>
          </div>
        ),
      },
      {
        key: "severity",
        header: "Severity",
        render: (row) => (
          <StatusPill tone={severityTone(row.severity)}>{SEVERITY_LABELS[row.severity]}</StatusPill>
        ),
      },
      {
        key: "status",
        header: "Status",
        render: (row) => (
          <StatusPill tone={incidentStatusTone(row.status)}>{STATUS_LABELS[row.status]}</StatusPill>
        ),
      },
      { key: "reporter", header: "Reported by", render: (row) => reporterLabel(row) },
      {
        key: "occurred",
        header: "Happened",
        sortable: true,
        sortAccessor: (row) => row.occurredAt,
        render: (row) => formatDate(row.occurredAt, formattingContext),
      },
      {
        key: "open",
        header: "Actions",
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">
              {row.overdueActionCount > 0
                ? `${row.overdueActionCount} overdue`
                : `${row.openActionCount} open`}
            </span>
            <Button
              aria-label={`Open report: ${row.title}`}
              onClick={() => setPending({ kind: "detail", id: row.id })}
              size="xs"
              variant="outline"
            >
              Open
            </Button>
          </div>
        ),
      },
    ],
    [formattingContext],
  );

  const actionColumns = useMemo<DataTableColumn<IncidentAction>[]>(
    () => [
      {
        key: "action",
        header: "Action",
        sortable: true,
        sortAccessor: (row) => row.title,
        searchAccessor: (row) => `${row.title} ${row.incidentTitle ?? ""}`,
        render: (row) => (
          <div className="grid gap-1">
            <span className="font-medium text-foreground">{row.title}</span>
            <span className="text-xs text-muted">
              {`${ACTION_KIND_LABELS[row.kind]}${row.incidentTitle ? `, ${row.incidentTitle}` : ""}`}
            </span>
          </div>
        ),
      },
      { key: "owner", header: "Owner", render: (row) => row.owner?.name ?? <span className="text-muted">Not shown</span> },
      {
        key: "due",
        header: "Due",
        sortable: true,
        sortAccessor: (row) => row.dueDate,
        render: (row) => formatDate(row.dueDate, formattingContext),
      },
      {
        key: "status",
        header: "Status",
        render: (row) => (
          <StatusPill tone={actionStatusTone(row)}>
            {row.overdue ? "Overdue" : ACTION_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
      {
        key: "do",
        header: "Actions",
        render: (row) => (
          <div className="flex flex-wrap gap-1.5">
            {actionScope === "mine" && row.status === "OPEN" ? (
              <Button
                aria-label={`Complete action: ${row.title}`}
                onClick={() =>
                  setPending({
                    kind: "note",
                    title: "Mark complete",
                    confirmLabel: "Mark complete",
                    label: "What was done",
                    field: "note",
                    path: `/actions/${row.id}/complete`,
                    prompt: "Say what was done.",
                  })
                }
                size="xs"
                variant="primary"
              >
                Complete
              </Button>
            ) : null}
            {caps.read ? (
              <Button
                aria-label={`Open report for action: ${row.title}`}
                onClick={() => setPending({ kind: "detail", id: row.incidentId })}
                size="xs"
                variant="outline"
              >
                Open report
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [actionScope, caps.read, formattingContext],
  );

  const feedbackColumns = useMemo<DataTableColumn<Feedback>[]>(
    () => [
      { key: "rating", header: "Rating", sortable: true, sortAccessor: (row) => row.rating, render: (row) => `${row.rating} of 5` },
      {
        key: "comment",
        header: "Comment",
        searchAccessor: (row) => `${row.comment} ${row.category ?? ""}`,
        render: (row) => (
          <div className="grid gap-1">
            <span className="text-foreground">{row.comment}</span>
            {row.category ? <span className="text-xs text-muted">{row.category}</span> : null}
          </div>
        ),
      },
      {
        key: "by",
        header: "Recorded by",
        render: (row) => row.recordedBy?.name ?? <span className="text-muted">{row.anonymous ? "Anonymous" : "Not shown"}</span>,
      },
      {
        key: "status",
        header: "Status",
        render: (row) => (
          <StatusPill tone={row.status === "NEW" ? "warning" : "good"}>
            {row.status === "NEW" ? "New" : "Acknowledged"}
          </StatusPill>
        ),
      },
      {
        key: "ack",
        header: "Actions",
        render: (row) =>
          caps.manage && row.status === "NEW" ? (
            <Button
              aria-label={`Acknowledge feedback: ${row.comment.slice(0, 40)}`}
              onClick={() =>
                setPending({
                  kind: "note",
                  title: "Acknowledge",
                  confirmLabel: "Acknowledge",
                  label: "Note",
                  field: "note",
                  path: `/feedback/${row.id}/acknowledge`,
                  prompt: "Say what you are doing about it.",
                })
              }
              size="xs"
              variant="outline"
            >
              Acknowledge
            </Button>
          ) : null,
      },
    ],
    [caps.manage],
  );

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <SegmentedControl label="View" onChange={setView} options={VIEW_OPTIONS} value={view} />
        {view === "reports" ? (
          <>
            <SelectField
              label="Status"
              onChange={(value) => {
                setStatus(value);
                void refresh({ status: value });
              }}
              options={[
                { value: "", label: "All statuses" },
                ...INCIDENT_STATUSES.map((v) => ({ value: v, label: STATUS_LABELS[v] })),
              ]}
              value={status}
            />
            {caps.report ? (
              <Button onClick={() => setPending({ kind: "report" })} variant="primary">
                Report an incident
              </Button>
            ) : null}
          </>
        ) : null}
        {view === "actions" && caps.read && caps.report ? (
          <SelectField
            label="Show"
            onChange={(value) => {
              setActionScope(value);
              void refresh({ scope: value });
            }}
            options={[
              { value: "reach", label: "Everything in my reach" },
              { value: "mine", label: "Assigned to me" },
            ]}
            value={actionScope}
          />
        ) : null}
        {view === "feedback" && caps.report ? (
          <Button onClick={() => setPending({ kind: "feedback" })} variant="primary">
            Record feedback
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void refresh()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <div aria-busy={loading}>
        {view === "reports" ? (
          <DataTable
            columns={incidentColumns}
            emptyState={<EmptyState description="Reports appear here." title="No reports to show" />}
            entityLogicalName="work-incidents"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 10, total: incidents.items.length }}
            rows={incidents.items}
            searchPlaceholder="Search reports"
          />
        ) : null}
        {view === "actions" ? (
          <DataTable
            columns={actionColumns}
            emptyState={<EmptyState description="Corrective and preventive actions appear here." title="No actions to show" />}
            entityLogicalName="work-incident-actions"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 10, total: actions.items.length }}
            rows={actions.items}
            searchPlaceholder="Search actions"
          />
        ) : null}
        {view === "feedback" ? (
          <DataTable
            columns={feedbackColumns}
            emptyState={<EmptyState description="Service feedback appears here." title="No feedback to show" />}
            entityLogicalName="work-service-feedback"
            getRowKey={(row) => row.id}
            pagination={{ page: 1, pageSize: 10, total: feedback.items.length }}
            rows={feedback.items}
            searchPlaceholder="Search feedback"
          />
        ) : null}
      </div>

      <p className="text-sm text-muted" role="status">
        {view === "reports"
          ? `Showing ${incidents.items.length} of ${incidents.meta.total} reports`
          : view === "actions"
            ? `Showing ${actions.items.length} of ${actions.meta.total} actions`
            : `Showing ${feedback.items.length} of ${feedback.meta.total} items. Average rating: ${averageRatingLabel(feedback.meta.averageRating)}`}
      </p>

      <IncidentDialogs
        assets={assets}
        caps={caps}
        onClose={() => setPending(null)}
        onDone={() => void refresh()}
        open={setPending}
        pending={pending}
        people={people}
      />
    </div>
  );
}
