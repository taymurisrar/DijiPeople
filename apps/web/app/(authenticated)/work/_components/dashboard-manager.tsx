"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SectionCard } from "@/app/components/ui/section-card";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import {
  DASHBOARD_ROLE_LABELS,
  TILE_STATE_LABELS,
  drillHref,
  formatTileValue,
  scopeLabel,
  tileStateTone,
  type Dashboard,
  type DashboardRole,
  type DashboardTile,
} from "../_lib/dashboards";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

export function Tile({ tile }: { tile: DashboardTile }) {
  const formattingContext = useFormattingContext();
  const unavailable = tile.state === "UNAVAILABLE";
  return (
    <article
      aria-label={tile.label}
      className="min-w-0 rounded-[20px] border border-border bg-surface p-4"
      data-tile={tile.key}
      data-state={tile.state}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{tile.label}</h3>
        <StatusPill tone={tileStateTone(tile.state)}>
          {TILE_STATE_LABELS[tile.state]}
        </StatusPill>
      </div>
      <p
        className="mt-3 text-3xl font-semibold text-foreground"
        data-testid={`tile-value-${tile.key}`}
      >
        {unavailable ? "Unavailable" : formatTileValue(tile.value, tile.unit)}
      </p>
      {tile.range ? (
        <p className="mt-1 text-xs text-muted">
          Range {tile.range.min}% to {tile.range.max}%
        </p>
      ) : null}
      {tile.reason ? (
        <p className="mt-2 text-sm text-foreground" data-testid={`tile-reason-${tile.key}`}>
          {tile.reason}
        </p>
      ) : null}
      {tile.explanation ? (
        <p className="mt-2 text-sm text-muted">{tile.explanation}</p>
      ) : null}
      {tile.breakdown?.length ? (
        <ul className="mt-3 grid gap-1 text-sm">
          {tile.breakdown.map((entry) => (
            <li
              className="flex items-center justify-between gap-3"
              key={entry.key}
            >
              <span className="text-muted">{entry.label}</span>
              <span className="flex items-center gap-2">
                <span className="font-semibold text-foreground">
                  {entry.value}
                </span>
                {entry.drill ? (
                  <a
                    aria-label={`View ${entry.label}`}
                    className="text-xs font-semibold text-accent underline underline-offset-2"
                    href={drillHref(entry.drill)}
                  >
                    View
                  </a>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-muted">
        {scopeLabel(tile.scope)}. As of {formatDateTime(tile.asOf, formattingContext)}
      </p>
      {tile.drill && !unavailable ? (
        <div className="mt-3">
          <Button
            aria-label={`Open the list behind ${tile.label}`}
            href={drillHref(tile.drill)}
            size="xs"
            variant="outline"
          >
            Open list
          </Button>
        </div>
      ) : null}
    </article>
  );
}

/**
 * The role dashboards. The API returns only the role views the viewer's reach
 * allows; every figure was computed under their own scope and carries the filter
 * that reproduces it on the list it opens. Anything it could not compute is shown
 * as unavailable with its reason, never as zero.
 */
export function DashboardManager({
  initial,
}: {
  initial: Dashboard | null;
}) {
  const [data, setData] = useState<Dashboard | null>(initial);
  const [role, setRole] = useState<DashboardRole | null>(
    initial?.role ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requested = useRef(0);

  const load = useCallback(async (next: DashboardRole | null) => {
    const ticket = ++requested.current;
    setLoading(true);
    setError(null);
    try {
      const result = await workRequest<Dashboard>(
        "work-dashboards",
        next ? `/me?role=${next}` : "/me",
      );
      if (ticket !== requested.current) return;
      setData(result);
      setRole(result.role);
    } catch (e) {
      if (ticket !== requested.current) return;
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      if (ticket === requested.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initial) void load(null);
  }, [initial, load]);

  const choose = (next: DashboardRole) => {
    if (next === role) return;
    setRole(next);
    void load(next);
  };

  return (
    <div className="grid gap-6">
      {data && data.availableRoles.length > 1 ? (
        <SegmentedControl
          label="Dashboard"
          onChange={choose}
          options={data.availableRoles.map((value) => ({
            value,
            label: DASHBOARD_ROLE_LABELS[value],
          }))}
          value={role ?? data.role}
        />
      ) : null}

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load(role)} size="xs" variant="outline">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {loading && !data ? (
        <div
          aria-busy="true"
          aria-label="Loading dashboard"
          className="h-48 animate-pulse rounded-[24px] bg-surface-strong"
          role="status"
        />
      ) : null}

      {data ? (
        <SectionCard title={`${DASHBOARD_ROLE_LABELS[data.role]} dashboard`}>
          {data.tiles.length === 0 ? (
            <EmptyState
              description="Nothing to show for this view."
              title="No figures"
            />
          ) : (
            <div
              aria-busy={loading}
              className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
              data-role={data.role}
            >
              {data.tiles.map((tile) => (
                <Tile key={tile.key} tile={tile} />
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}
    </div>
  );
}
