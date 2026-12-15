/*
 * DP-MASTER WP-18.S1. The shapes the role dashboards come back in and the pure rules
 * for showing them. The API computes every figure under the caller's own reach; this
 * file only decides how a tile's standing and drill link read. No I/O.
 */
export const DASHBOARD_ROLES = ["EXECUTIVE", "MANAGER", "EMPLOYEE"] as const;
export type DashboardRole = (typeof DASHBOARD_ROLES)[number];

export const DASHBOARD_ROLE_LABELS: Record<DashboardRole, string> = {
  EXECUTIVE: "Executive",
  MANAGER: "Manager",
  EMPLOYEE: "Employee",
};

export type TileState = "OK" | "UNAVAILABLE" | "STALE" | "PARTIAL";

export type TileDrill = { route: string; query: Record<string, string> };

export type TileBreakdownEntry = {
  key: string;
  label: string;
  value: number;
  drill: TileDrill | null;
};

export type DashboardTile = {
  key: string;
  label: string;
  value: number | null;
  unit: "count" | "percent" | "days";
  asOf: string;
  scope: { kind: string; count: number | null };
  state: TileState;
  reason?: string;
  drill: TileDrill | null;
  breakdown?: TileBreakdownEntry[];
  range?: { min: number; max: number } | null;
  explanation?: string;
  basis?: "SCHEDULE" | "PARTLY_ASSUMED" | "NO_SCHEDULE";
};

export type Dashboard = {
  role: DashboardRole;
  availableRoles: DashboardRole[];
  asOf: string;
  scope: { kind: string; count: number | null };
  tiles: DashboardTile[];
};

/** The text of a tile's standing: always words, so it never rests on colour alone. */
export const TILE_STATE_LABELS: Record<TileState, string> = {
  OK: "Current",
  UNAVAILABLE: "Unavailable",
  STALE: "Stale",
  PARTIAL: "Partial",
};

export function tileStateTone(
  state: TileState,
): "good" | "muted" | "warning" | "danger" {
  switch (state) {
    case "OK":
      return "good";
    case "UNAVAILABLE":
      return "muted";
    case "STALE":
      return "danger";
    case "PARTIAL":
      return "warning";
  }
}

const SCOPE_LABELS: Record<string, string> = {
  TENANT: "Whole organisation",
  REACH: "People in your reach",
  SELF: "You",
  APPROVALS_IN_REACH: "Approvals you can read",
  HANDOVERS_VISIBLE: "Handovers you can read",
};

export function scopeLabel(scope: { kind: string; count: number | null }) {
  const name = SCOPE_LABELS[scope.kind] ?? scope.kind;
  if (scope.count === null) return name;
  return `${name}: ${scope.count} ${scope.count === 1 ? "person" : "people"}`;
}

/** `42` / `75%` / `3 days`; null reads as an em dash, never as zero. */
export function formatTileValue(
  value: number | null,
  unit: DashboardTile["unit"],
): string {
  if (value === null) return "—";
  if (unit === "percent") return `${value}%`;
  if (unit === "days") return `${value} ${value === 1 ? "day" : "days"}`;
  return String(value);
}

/** The href of the list a tile reconciles to, filter included. */
export function drillHref(drill: TileDrill): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(drill.query)) {
    params.set(key, value);
  }
  const query = params.toString();
  return query ? `${drill.route}?${query}` : drill.route;
}

export function isDashboardRole(value: unknown): value is DashboardRole {
  return (
    typeof value === "string" &&
    (DASHBOARD_ROLES as readonly string[]).includes(value)
  );
}
