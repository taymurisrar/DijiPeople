"use client";

import { useState } from "react";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import type { TeamOption } from "../_lib/duties";
import type { ShiftOption } from "../_lib/roster";
import { MyShiftsPanel } from "./my-shifts-panel";
import { OpenShiftsPanel } from "./open-shifts-panel";
import { RosterCalendarPanel } from "./roster-calendar-panel";
import { SwapsPanel } from "./swaps-panel";

type View = "calendar" | "mine" | "swaps" | "open";

/**
 * The Roster screen: the calendar for the people in the viewer's reach (for a
 * manager), the viewer's own shifts, shift swaps and the open shifts board. Every
 * view stays mounted and is only hidden, so a view keeps its period and its
 * filters while another is in front. What the viewer may see or change is the
 * API's decision on every call.
 */
export function RosterManager({
  canException,
  canManage,
  shifts,
  teams,
  today,
}: {
  canException: boolean;
  canManage: boolean;
  shifts: ShiftOption[];
  teams: TeamOption[];
  today: string;
}) {
  const [view, setView] = useState<View>(canManage ? "calendar" : "mine");
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((value) => value + 1);

  const options = [
    ...(canManage ? [{ label: "Calendar", value: "calendar" as const }] : []),
    { label: "My shifts", value: "mine" as const },
    { label: "Swaps", value: "swaps" as const },
    { label: "Open shifts", value: "open" as const },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="View"
          onChange={setView}
          options={options}
          value={view}
        />
      </div>
      {canManage ? (
        <div hidden={view !== "calendar"}>
          <RosterCalendarPanel
            canException={canException}
            canManage={canManage}
            onChanged={refresh}
            refreshKey={refreshKey}
            shifts={shifts}
            teams={teams}
            today={today}
          />
        </div>
      ) : null}
      <div hidden={view !== "mine"}>
        <MyShiftsPanel onChanged={refresh} refreshKey={refreshKey} />
      </div>
      <div hidden={view !== "swaps"}>
        <SwapsPanel
          canManage={canManage}
          onChanged={refresh}
          refreshKey={refreshKey}
        />
      </div>
      <div hidden={view !== "open"}>
        <OpenShiftsPanel
          canManage={canManage}
          onChanged={refresh}
          refreshKey={refreshKey}
          shifts={shifts}
          teams={teams}
        />
      </div>
    </div>
  );
}
