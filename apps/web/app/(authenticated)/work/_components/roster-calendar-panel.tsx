"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  NumberField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import { todayInputValue } from "../_lib/duties";
import {
  buildCoverageQuery,
  buildRosterQuery,
  datesBetween,
  periodFor,
  shiftOptionLabel,
  stepAnchor,
  type CoverageDay,
  type RosterDay,
  type RosterGrid as RosterGridData,
  type RosterMode,
  type RosterPerson,
  type ShiftOption,
} from "../_lib/roster";
import type { TeamOption } from "../_lib/duties";
import { workRequest } from "../_lib/work-client";
import { RosterEntryDialog } from "./roster-entry-dialog";
import { RosterGrid } from "./roster-grid";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

const ANY = "";

/**
 * The roster calendar for the people in the viewer's reach, a week or a month at a
 * time, with a minimum-coverage strip for someone who may change it. Which people
 * appear, and what they may be given, is the API's decision on every call.
 */
export function RosterCalendarPanel({
  canException,
  canManage,
  refreshKey,
  shifts,
  teams,
  today,
  onChanged,
}: {
  canException: boolean;
  canManage: boolean;
  refreshKey: number;
  shifts: ShiftOption[];
  teams: TeamOption[];
  today: string;
  onChanged: () => void;
}) {
  const formattingContext = useFormattingContext();
  const [mode, setMode] = useState<RosterMode>("week");
  const [anchor, setAnchor] = useState(today);
  const [teamId, setTeamId] = useState(ANY);
  const [search, setSearch] = useState("");
  const [grid, setGrid] = useState<RosterGridData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [minimum, setMinimum] = useState<number | null>(1);
  const [shiftFilter, setShiftFilter] = useState(ANY);
  const [coverage, setCoverage] = useState<CoverageDay[] | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{
    person: RosterPerson;
    day: RosterDay;
  } | null>(null);

  const period = periodFor(anchor, mode);
  // Only the newest request may fill the grid or the coverage strip: paging fast must
  // never leave an older period showing under the newer heading.
  const latestGrid = useRef(0);
  const latestCoverage = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latestGrid.current;
    setLoading(true);
    setError(null);
    try {
      const body = await workRequest<RosterGridData>(
        "work-roster",
        `?${buildRosterQuery({ ...periodFor(anchor, mode), teamId: teamId || undefined, search })}`,
      );
      if (mine === latestGrid.current) setGrid(body);
    } catch (e) {
      if (mine === latestGrid.current) {
        setError(e instanceof Error ? e.message : "The request failed.");
      }
    } finally {
      if (mine === latestGrid.current) setLoading(false);
    }
  }, [anchor, mode, teamId, search]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const loadCoverage = useCallback(async () => {
    if (!canManage || minimum === null) {
      setCoverage(null);
      return;
    }
    const mine = ++latestCoverage.current;
    setCoverageError(null);
    try {
      const body = await workRequest<{ days: CoverageDay[] }>(
        "work-roster",
        `/coverage?${buildCoverageQuery({
          ...periodFor(anchor, mode),
          minimum,
          teamId: teamId || undefined,
          shiftTemplateId: shiftFilter || undefined,
        })}`,
      );
      if (mine === latestCoverage.current) setCoverage(body.days);
    } catch (e) {
      if (mine !== latestCoverage.current) return;
      setCoverage(null);
      setCoverageError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [anchor, canManage, minimum, mode, shiftFilter, teamId]);

  useEffect(() => {
    void loadCoverage();
  }, [loadCoverage, refreshKey]);

  const dates = datesBetween(period.from, period.to);

  return (
    <section
      aria-label="Roster calendar"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <div className="flex flex-wrap items-end gap-4">
        <SegmentedControl
          label="Period"
          onChange={setMode}
          options={[
            { label: "Week", value: "week" as const },
            { label: "Month", value: "month" as const },
          ]}
          value={mode}
        />
        <div className="flex items-center gap-2">
          <Button
            aria-label="Previous period"
            onClick={() => setAnchor(stepAnchor(anchor, mode, -1))}
            size="sm"
            variant="secondary"
          >
            Previous
          </Button>
          <Button
            onClick={() => setAnchor(todayInputValue())}
            size="sm"
            variant="secondary"
          >
            Today
          </Button>
          <Button
            aria-label="Next period"
            onClick={() => setAnchor(stepAnchor(anchor, mode, 1))}
            size="sm"
            variant="secondary"
          >
            Next
          </Button>
        </div>
        <p className="text-sm font-medium text-foreground" role="status">
          {`${formatDate(period.from, formattingContext)} - ${formatDate(period.to, formattingContext)}`}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <SelectField
          label="Team"
          onChange={setTeamId}
          options={[
            { value: ANY, label: "All teams" },
            ...teams.map((t) => ({ value: t.id, label: t.name })),
          ]}
          value={teamId}
        />
        <TextField label="Search" onChange={setSearch} value={search} />
      </div>

      {canManage ? (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-end gap-4">
            <NumberField
              label="Minimum people"
              min={0}
              onChange={setMinimum}
              value={minimum}
            />
            <SelectField
              label="Coverage shift"
              onChange={setShiftFilter}
              options={[
                { value: ANY, label: "Any shift" },
                ...shifts.map((s) => ({
                  value: s.id,
                  label: shiftOptionLabel(s),
                })),
              ]}
              value={shiftFilter}
            />
          </div>
          {coverageError ? (
            <p className="text-sm text-danger" role="alert">
              {coverageError}
            </p>
          ) : null}
          {coverage ? (
            <ul
              aria-label="Coverage against the minimum"
              className="flex max-w-full gap-2 overflow-x-auto pb-1"
            >
              {coverage.map((c) => (
                <li
                  className="min-w-24 rounded-[14px] border border-border bg-white px-3 py-2 text-xs"
                  key={c.date}
                >
                  <span className="block font-semibold">{formatDate(c.date, formattingContext)}</span>
                  <span className="block">{`${c.rostered} of ${c.minimum}`}</span>
                  <StatusPill tone={c.short ? "danger" : "good"}>
                    {c.short ? `Short by ${c.shortfall}` : "Covered"}
                  </StatusPill>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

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

      <div aria-busy={loading}>
        {loading && !grid ? (
          <div className="h-56 animate-pulse rounded-[18px] bg-surface-strong" />
        ) : grid && grid.people.length > 0 ? (
          <RosterGrid
            canEdit={canManage}
            dates={dates}
            onPick={(person, day) => setPicked({ person, day })}
            people={grid.people}
          />
        ) : !error ? (
          <EmptyState description="No one to show." title="Nothing rostered" />
        ) : null}
      </div>
      {grid && grid.total > grid.people.length ? (
        <p className="text-sm text-muted" role="status">
          {`Showing ${grid.people.length} of ${grid.total} people`}
        </p>
      ) : null}

      {picked ? (
        <RosterEntryDialog
          canException={canException}
          current={picked.day}
          date={picked.day.date}
          employeeId={picked.person.employeeId}
          employeeName={picked.person.fullName}
          onClose={() => setPicked(null)}
          onDone={() => {
            setPicked(null);
            onChanged();
          }}
          shifts={shifts}
        />
      ) : null}
    </section>
  );
}
