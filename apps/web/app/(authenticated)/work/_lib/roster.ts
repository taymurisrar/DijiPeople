/*
 * DP-MASTER WP-09.S3. The pure rules behind the roster screens: the periods the
 * grid shows, how a cell reads, the exact bodies the API accepts (an unknown field
 * is a 400) and how a swap's state is named. No I/O, so each is unit-tested
 * directly. The API stays the authority on every move - overlap, leave, who may
 * assign or decide - and its message is shown as it arrives.
 */
import type { Tone } from "./blockers";

export type RosterSource = "SCHEDULE" | "MANUAL" | "SWAP" | "OPEN_SHIFT";
export type RosterOverlay = "LEAVE" | "HOLIDAY" | "HALF_HOLIDAY";

export type RosterDay = {
  date: string;
  working: boolean;
  minutes: number;
  source: RosterSource;
  rosteredOff: boolean;
  shiftId: string | null;
  shiftCode: string | null;
  shiftName: string | null;
  startTime: string | null;
  endTime: string | null;
  timezone: string | null;
  overlay: RosterOverlay | null;
  conflicts: string[];
};

export type RosterPerson = {
  employeeId: string;
  fullName: string;
  employeeCode: string;
  teamId: string | null;
  days: RosterDay[];
};

export type RosterGrid = {
  period: { from: string; to: string };
  people: RosterPerson[];
  total: number;
};

export type MyRoster = {
  period: { from: string; to: string };
  person: RosterPerson | null;
};

export type ShiftOption = {
  id: string;
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  timezone: string;
  minutes: number;
  isNightShift: boolean;
};

export type CoverageDay = {
  date: string;
  rostered: number;
  minimum: number;
  shortfall: number;
  short: boolean;
};

export type OpenShift = {
  id: string;
  forDate: string;
  status: "OPEN" | "CLAIMED" | "CANCELLED";
  shiftTemplateId: string;
  shiftCode: string | null;
  shiftName: string | null;
  startTime: string | null;
  endTime: string | null;
  timezone: string | null;
  minutes: number;
  teamId: string | null;
  teamName: string | null;
  claimedByEmployeeId: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
};

export type SwapStatus =
  | "PENDING_COUNTERPART"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export type ShiftSwap = {
  id: string;
  status: SwapStatus;
  requesterEmployeeId: string;
  requesterName: string | null;
  counterpartEmployeeId: string;
  counterpartName: string | null;
  requesterDate: string;
  counterpartDate: string;
  reason: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
};

export type CandidateShift = {
  date: string;
  shiftId: string;
  shiftCode: string | null;
  shiftName: string | null;
  minutes: number;
};

export type Candidate = { id: string; fullName: string; employeeCode: string };

export type RosterMode = "week" | "month";

const DAY_MS = 86_400_000;

function parse(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

function format(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return format(parse(date) + days * DAY_MS);
}

/** Every date from `from` through `to`, inclusive. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Monday of the week the date falls in. */
export function weekStart(date: string): string {
  const weekday = new Date(parse(date)).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/** The period a screen shows around an anchor date: a Monday-first week or a calendar month. */
export function periodFor(
  anchor: string,
  mode: RosterMode,
): { from: string; to: string } {
  if (mode === "week") {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 6) };
  }
  const first = `${anchor.slice(0, 8)}01`;
  const next = new Date(parse(first));
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from: first, to: addDays(format(next.getTime()), -1) };
}

/** The anchor one period earlier or later. */
export function stepAnchor(
  anchor: string,
  mode: RosterMode,
  direction: -1 | 1,
): string {
  if (mode === "week") return addDays(anchor, direction * 7);
  const at = new Date(parse(`${anchor.slice(0, 8)}01`));
  at.setUTCMonth(at.getUTCMonth() + direction);
  return format(at.getTime());
}

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdayShort(date: string): string {
  return SHORT_WEEKDAYS[new Date(parse(date)).getUTCDay()];
}

export function dayOfMonth(date: string): string {
  return String(Number(date.slice(8, 10)));
}

export function minutesLabel(minutes: number): string {
  if (!minutes) return "0h";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

const SOURCE_LABELS: Record<RosterSource, string | null> = {
  SCHEDULE: null,
  MANUAL: "Manual",
  SWAP: "Swap",
  OPEN_SHIFT: "Open shift",
};

/** The badge text for where a day came from; the plain pattern carries none. */
export function sourceLabel(source: RosterSource): string | null {
  return SOURCE_LABELS[source];
}

const OVERLAY_LABELS: Record<RosterOverlay, string> = {
  LEAVE: "Leave",
  HOLIDAY: "Holiday",
  HALF_HOLIDAY: "Half-day holiday",
};

export function overlayLabel(overlay: RosterOverlay): string {
  return OVERLAY_LABELS[overlay];
}

const CONFLICT_LABELS: Record<string, string> = {
  LEAVE_ON_SHIFT: "Shift on leave",
  OVERLAP_PREVIOUS: "Overlaps previous day",
  OVERLAP_NEXT: "Overlaps next day",
};

export function conflictLabel(code: string): string {
  return CONFLICT_LABELS[code] ?? "Conflict";
}

/** What the cell itself shows: the shift code and its length, or that the day is off. */
export function cellHeadline(day: RosterDay): string {
  if (day.rosteredOff) return "Off";
  if (!day.working) return "";
  const code = day.shiftCode ?? "Shift";
  return `${code} ${minutesLabel(day.minutes)}`;
}

/** The whole cell as one sentence, for a screen reader and for a tooltip. */
export function cellDescription(person: string, day: RosterDay): string {
  const parts = [`${person}, ${day.date}`];
  const headline = cellHeadline(day);
  parts.push(headline || "Not scheduled");
  const source = sourceLabel(day.source);
  if (source) parts.push(source);
  if (day.overlay) parts.push(overlayLabel(day.overlay));
  for (const c of day.conflicts) parts.push(conflictLabel(c));
  return parts.join(", ");
}

export function swapStatusLabel(status: SwapStatus): string {
  switch (status) {
    case "PENDING_COUNTERPART":
      return "Waiting for colleague";
    case "PENDING_APPROVAL":
      return "Waiting for approval";
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Rejected";
    case "CANCELLED":
      return "Cancelled";
  }
}

export function swapTone(status: SwapStatus): Tone {
  switch (status) {
    case "APPROVED":
      return "good";
    case "REJECTED":
      return "danger";
    case "CANCELLED":
      return "muted";
    default:
      return "warning";
  }
}

export function openShiftTone(status: OpenShift["status"]): Tone {
  return status === "OPEN" ? "info" : status === "CLAIMED" ? "good" : "muted";
}

export function openShiftLabel(status: OpenShift["status"]): string {
  return status === "OPEN" ? "Open" : status === "CLAIMED" ? "Claimed" : "Withdrawn";
}

export function isOpenSwap(status: SwapStatus): boolean {
  return status === "PENDING_COUNTERPART" || status === "PENDING_APPROVAL";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Built<T> = { ok: true; body: T } | { ok: false; message: string };

export type EntryBody = {
  employeeId: string;
  forDate: string;
  shiftTemplateId?: string;
  isOff?: boolean;
  governedException?: boolean;
  reason?: string;
};

/**
 * The body for assigning a shift or marking a day off. Exactly one of the two;
 * a governed exception carries its reason or is not sent as one.
 */
export function buildEntryBody(input: {
  employeeId: string;
  forDate: string;
  choice: string;
  exception: boolean;
  reason: string;
}): Built<EntryBody> {
  if (!input.employeeId) return { ok: false, message: "Choose a person." };
  if (!DATE.test(input.forDate)) return { ok: false, message: "Choose a date." };
  if (!input.choice) {
    return { ok: false, message: "Choose a shift or mark the day off." };
  }
  const body: EntryBody = {
    employeeId: input.employeeId,
    forDate: input.forDate,
    ...(input.choice === "OFF"
      ? { isOff: true }
      : { shiftTemplateId: input.choice }),
  };
  if (input.exception) {
    const reason = input.reason.trim();
    if (!reason) {
      return { ok: false, message: "A governed exception needs a reason." };
    }
    body.governedException = true;
    body.reason = reason;
  }
  return { ok: true, body };
}

export type SwapBody = {
  counterpartEmployeeId: string;
  requesterDate: string;
  counterpartDate: string;
  reason?: string;
};

export function buildSwapBody(input: {
  counterpartEmployeeId: string;
  requesterDate: string;
  counterpartDate: string;
  reason: string;
}): Built<SwapBody> {
  if (!input.requesterDate) return { ok: false, message: "Choose your shift." };
  if (!input.counterpartEmployeeId) {
    return { ok: false, message: "Choose a colleague." };
  }
  if (!input.counterpartDate) {
    return { ok: false, message: "Choose their shift." };
  }
  const reason = input.reason.trim();
  return {
    ok: true,
    body: {
      counterpartEmployeeId: input.counterpartEmployeeId,
      requesterDate: input.requesterDate,
      counterpartDate: input.counterpartDate,
      ...(reason ? { reason } : {}),
    },
  };
}

export type OpenShiftBody = {
  forDate: string;
  shiftTemplateId: string;
  teamId?: string;
};

export function buildOpenShiftBody(input: {
  forDate: string;
  shiftTemplateId: string;
  teamId: string;
}): Built<OpenShiftBody> {
  if (!DATE.test(input.forDate)) return { ok: false, message: "Choose a date." };
  if (!input.shiftTemplateId) return { ok: false, message: "Choose a shift." };
  return {
    ok: true,
    body: {
      forDate: input.forDate,
      shiftTemplateId: input.shiftTemplateId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
    },
  };
}

/** The query for the grid; the people cap is the API's, not the screen's. */
export function buildRosterQuery(input: {
  from: string;
  to: string;
  teamId?: string;
  search?: string;
}): string {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  if (input.teamId) params.set("teamId", input.teamId);
  const search = input.search?.trim();
  if (search) params.set("search", search);
  return params.toString();
}

export function buildCoverageQuery(input: {
  from: string;
  to: string;
  minimum: number;
  teamId?: string;
  shiftTemplateId?: string;
}): string {
  const params = new URLSearchParams({
    from: input.from,
    to: input.to,
    minimum: String(input.minimum),
  });
  if (input.teamId) params.set("teamId", input.teamId);
  if (input.shiftTemplateId) params.set("shiftTemplateId", input.shiftTemplateId);
  return params.toString();
}

/** A shift as a picker row: code, name and hours, so two shifts never read alike. */
export function shiftOptionLabel(shift: ShiftOption): string {
  return `${shift.code} - ${shift.name} (${shift.startTime}-${shift.endTime})`;
}
