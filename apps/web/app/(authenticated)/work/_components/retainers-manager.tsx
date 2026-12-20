"use client";

import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../_lib/calendar-date";
import { formatMinutes } from "../_lib/project-work";
import {
  RETAINER_CARRY_OVER_LABELS,
  retainerPeriodLabel,
  type Retainer,
  type RetainerConsumption,
  type RetainerList,
} from "../_lib/retainers";
import { BUDGET_STATUS_LABELS, budgetTone, unavailableLabel } from "../_lib/work-planning";
import { workRequest } from "../_lib/work-client";
import { RetainerDialogs, type RetainerPending } from "./retainer-dialogs";
import { SummaryTile } from "./summary-tile";

export type ProjectOption = { id: string; name: string };

/**
 * Recurring retainer terms of a project and the hours consumed in the current period.
 * The terms are written only by someone who manages project costs; the value, currency
 * and contract reference appear only to someone who reads them on an Enterprise plan.
 * Periods are counted from the anchor date, never from when a shift began.
 */
export function RetainersManager({
  canManage,
  commercial,
  projects,
}: {
  canManage: boolean;
  commercial: boolean;
  projects: readonly ProjectOption[];
}) {
  const formattingContext = useFormattingContext();
  const [projectId, setProjectId] = useState("");
  const [retainers, setRetainers] = useState<Retainer[] | null>(null);
  const [consumption, setConsumption] = useState<RetainerConsumption | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consumptionNote, setConsumptionNote] = useState<string | null>(null);
  const [pending, setPending] = useState<RetainerPending | null>(null);

  const load = useCallback(async (id: string) => {
    if (!id) {
      setRetainers(null);
      setConsumption(null);
      return;
    }
    setLoading(true);
    setError(null);
    setConsumptionNote(null);
    try {
      const list = await workRequest<RetainerList>(
        "work-retainer-setup",
        `/projects/${encodeURIComponent(id)}`,
      );
      setRetainers(list.retainers);
      // An optional section: a refusal degrades to a note, not the blocking modal.
      try {
        setConsumption(
          await workRequest<RetainerConsumption>(
            "work-retainers",
            `/projects/${encodeURIComponent(id)}/consumption`,
            { inline: true },
          ),
        );
      } catch (e) {
        setConsumption(null);
        setConsumptionNote(e instanceof Error ? e.message : "Hours are not available.");
      }
    } catch (e) {
      setRetainers(null);
      setConsumption(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const columns: DataTableColumn<Retainer>[] = [
    {
      key: "window",
      header: "Effective",
      sortable: true,
      sortAccessor: (row) => row.effectiveFrom,
      render: (row) => (
        <div className="grid gap-1">
          <span>
            {`${calendarDateLabel(row.effectiveFrom, formattingContext)} to ${
              row.effectiveTo ? calendarDateLabel(row.effectiveTo, formattingContext) : "open"
            }`}
          </span>
          <StatusPill tone={row.effectiveTo ? "muted" : "good"}>
            {row.effectiveTo ? "Ended" : "Open"}
          </StatusPill>
        </div>
      ),
    },
    {
      key: "period",
      header: "Period",
      render: (row) => (
        <span>
          {`${retainerPeriodLabel(row)} from ${calendarDateLabel(row.anchorDate, formattingContext)}`}
        </span>
      ),
    },
    {
      key: "hours",
      header: "Hours per period",
      sortable: true,
      sortAccessor: (row) => row.allocatedHours ?? 0,
      render: (row) =>
        row.allocatedHours === null ? "Not set" : `${row.allocatedHours}h`,
    },
    {
      key: "carry",
      header: "Carry over",
      render: (row) => RETAINER_CARRY_OVER_LABELS[row.carryOver],
    },
    ...(commercial
      ? [
          {
            key: "value",
            header: "Value per period",
            render: (row: Retainer) =>
              row.allocatedValue ? `${row.allocatedValue} ${row.currency ?? ""}` : "Not set",
          },
          {
            key: "contract",
            header: "Contract reference",
            render: (row: Retainer) => row.contractReference || "None",
          },
        ]
      : []),
    ...(canManage
      ? [
          {
            key: "actions",
            header: "Actions",
            render: (row: Retainer) => (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => setPending({ kind: "edit", retainer: row })}
                  size="xs"
                  variant="outline"
                >
                  {`Edit retainer from ${calendarDateLabel(row.effectiveFrom, formattingContext)}`}
                </Button>
                <Button
                  onClick={() => setPending({ kind: "delete", retainer: row })}
                  size="xs"
                  variant="outline"
                >
                  {`Delete retainer from ${calendarDateLabel(row.effectiveFrom, formattingContext)}`}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <SectionCard title="Retainer terms">
        <div className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <SelectField
              label="Project"
              onChange={(id) => {
                setProjectId(id);
                void load(id);
              }}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Select a project"
              value={projectId}
            />
            {canManage && projectId ? (
              <Button onClick={() => setPending({ kind: "create" })}>Add retainer</Button>
            ) : null}
          </div>
          {error ? (
            <div className="grid gap-3" role="alert">
              <p className="text-sm text-danger">{error}</p>
              <div>
                <Button onClick={() => void load(projectId)} variant="secondary">
                  Retry
                </Button>
              </div>
            </div>
          ) : null}
          {loading && !retainers ? (
            <div
              aria-busy="true"
              aria-label="Loading retainers"
              className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
              role="status"
            />
          ) : null}
          {!projectId ? (
            <EmptyState title="Choose a project" description="Its retainers appear here." />
          ) : null}
          {retainers ? (
            <div aria-busy={loading} className="min-w-0">
              <DataTable
                columns={columns}
                emptyState={
                  <EmptyState
                    description="No retainer is set up on this project."
                    title="No retainers"
                  />
                }
                entityLogicalName="work-retainer-setup"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: 10, total: retainers.length }}
                rows={retainers}
                searchPlaceholder="Search retainers"
              />
            </div>
          ) : null}
        </div>
      </SectionCard>

      {projectId && retainers ? (
        <SectionCard title="Current period">
          <ConsumptionPanel
            consumption={consumption}
            formattingContext={formattingContext}
            note={consumptionNote}
          />
        </SectionCard>
      ) : null}

      <RetainerDialogs
        commercial={commercial}
        onClose={() => setPending(null)}
        onDone={() => void load(projectId)}
        pending={pending}
        projectId={projectId}
      />
    </div>
  );
}

function ConsumptionPanel({
  consumption,
  formattingContext,
  note,
}: {
  consumption: RetainerConsumption | null;
  formattingContext: ReturnType<typeof useFormattingContext>;
  note: string | null;
}) {
  if (!consumption) {
    return <p className="text-sm text-muted">{note ?? "Hours are not available."}</p>;
  }
  const retainer = consumption.retainer;
  if (!retainer.available) {
    return <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(retainer.reason)}`}</StatusPill>;
  }
  const balance = retainer.balance;
  return (
    <div className="grid min-w-0 gap-4" data-testid="retainer-consumption">
      <p className="text-sm text-foreground">
        {`${calendarDateLabel(retainer.period.startsOn, formattingContext)} to ${calendarDateLabel(
          retainer.period.endsBefore,
          formattingContext,
        )} (exclusive)`}
      </p>
      {balance.available ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryTile label="Allocated" value={formatMinutes(balance.allocatedMinutes)} />
            <SummaryTile label="Carried over" value={formatMinutes(balance.carriedOverMinutes)} />
            <SummaryTile label="Consumed" value={formatMinutes(balance.consumedMinutes)} />
            <SummaryTile label="Remaining" value={formatMinutes(balance.remainingMinutes)} />
          </div>
          {balance.hours.available ? (
            <StatusPill tone={budgetTone(balance.hours.status)}>
              {`${balance.hours.burnPercent}% ${BUDGET_STATUS_LABELS[balance.hours.status]}`}
            </StatusPill>
          ) : null}
        </>
      ) : (
        <StatusPill tone="muted">{`Unavailable: ${unavailableLabel(balance.reason)}`}</StatusPill>
      )}
    </div>
  );
}
