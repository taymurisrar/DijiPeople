"use client";

import { StatusPill } from "@/app/components/ui/status-pill";
import {
  cellDescription,
  cellHeadline,
  conflictLabel,
  dayOfMonth,
  overlayLabel,
  sourceLabel,
  weekdayShort,
  type RosterDay,
  type RosterPerson,
} from "../_lib/roster";

/**
 * The calendar: people down the side, dates across. Every fact a cell carries is
 * text - the shift and its length, where the day came from, leave or holiday, a
 * conflict - so nothing depends on colour. For someone who may change the roster
 * each cell is a button, so the whole grid is reachable from the keyboard. A wide
 * month scrolls inside its own container, never the page.
 */
export function RosterGrid({
  canEdit,
  dates,
  onPick,
  people,
}: {
  canEdit: boolean;
  dates: string[];
  onPick: (person: RosterPerson, day: RosterDay) => void;
  people: RosterPerson[];
}) {
  return (
    <div className="max-w-full overflow-x-auto rounded-[18px] border border-border bg-white">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">Roster by person and date</caption>
        <thead>
          <tr>
            <th
              className="sticky left-0 z-10 min-w-40 border-b border-border bg-white px-3 py-2 text-sm font-semibold"
              scope="col"
            >
              Person
            </th>
            {dates.map((date) => (
              <th
                className="min-w-28 border-b border-l border-border px-2 py-2 text-center font-semibold"
                key={date}
                scope="col"
              >
                <span className="block text-muted">{weekdayShort(date)}</span>
                <span className="block text-sm">{dayOfMonth(date)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.employeeId}>
              <th
                className="sticky left-0 z-10 border-b border-border bg-white px-3 py-2 text-sm font-medium"
                scope="row"
              >
                {person.fullName}
                <span className="block text-xs font-normal text-muted">
                  {person.employeeCode}
                </span>
              </th>
              {person.days.map((day) => (
                <td
                  className="border-b border-l border-border p-0 align-top"
                  key={day.date}
                >
                  <GridCell
                    canEdit={canEdit}
                    day={day}
                    onPick={() => onPick(person, day)}
                    person={person.fullName}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GridCell({
  canEdit,
  day,
  onPick,
  person,
}: {
  canEdit: boolean;
  day: RosterDay;
  onPick: () => void;
  person: string;
}) {
  const source = sourceLabel(day.source);
  const body = (
    <span className="grid min-h-14 gap-1 px-2 py-1.5">
      <span className="font-semibold text-foreground">
        {cellHeadline(day) || <span className="text-muted">-</span>}
      </span>
      {source ? <StatusPill tone="info">{source}</StatusPill> : null}
      {day.overlay ? (
        <StatusPill tone="muted">{overlayLabel(day.overlay)}</StatusPill>
      ) : null}
      {day.conflicts.map((code) => (
        <StatusPill key={code} tone="danger">
          {conflictLabel(code)}
        </StatusPill>
      ))}
    </span>
  );
  const label = cellDescription(person, day);
  return canEdit ? (
    <button
      aria-label={label}
      className="block w-full text-left hover:bg-surface-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      onClick={onPick}
      type="button"
    >
      {body}
    </button>
  ) : (
    <div aria-label={label} role="group">
      {body}
    </div>
  );
}
