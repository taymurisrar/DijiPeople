"use client";

import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  ASSET_CONDITION_LABELS,
  ASSET_KIND_LABELS,
  ASSET_STATUSES,
  assetStatusTone,
  assigneeLabel,
  buildAssetsQuery,
  type AssetPage,
  type AssetStatus,
  type UnconfirmedAsset,
  type UnconfirmedPage,
  type WorkAsset,
} from "../_lib/assets";
import type { PersonOption } from "../_lib/people";
import { HOLDER_STATE_LABELS, holderState, holderStateTone } from "../_lib/my-assets";
import { workRequest } from "../_lib/work-client";
import { AssetDialogs, type AssetPending, type NamedOption } from "./asset-dialogs";

const VIEW_OPTIONS = [
  { value: "all", label: "All assets" },
  { value: "unconfirmed", label: "Unconfirmed" },
];

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...ASSET_STATUSES.map((value) => ({
    value,
    label: value === "ACTIVE" ? "Active" : "Retired",
  })),
];

/**
 * The asset register. The API decides what is in reach and whether each action is
 * allowed. Assets are retired, never deleted.
 */
export function AssetsManager({
  canAssign,
  canEditCosts,
  canManage,
  initialPage,
  locations,
  people,
  teams,
}: {
  canAssign: boolean;
  canEditCosts: boolean;
  canManage: boolean;
  initialPage: AssetPage;
  locations: NamedOption[];
  people: PersonOption[];
  teams: NamedOption[];
}) {
  // Explicit tenant context: see BUG-4789 (server and browser must format dates alike).
  const formattingContext = useFormattingContext();
  const [status, setStatus] = useState<AssetStatus | "">("ACTIVE");
  const [rows, setRows] = useState<WorkAsset[]>(initialPage.items ?? []);
  const [total, setTotal] = useState(initialPage.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<AssetPending | null>(null);
  const [view, setView] = useState<"all" | "unconfirmed">("all");
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedAsset[]>([]);

  const loadUnconfirmed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<UnconfirmedPage>("work-assets", "/unacknowledged?take=100");
      setUnconfirmed(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPage = useCallback(async (next: AssetStatus | "", skip: number) => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<AssetPage>(
        "work-assets",
        `?${buildAssetsQuery({ status: next, skip })}`,
      );
      setRows((current) => (skip ? [...current, ...page.items] : page.items));
      setTotal(page.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const endAssignment = async (asset: WorkAsset) => {
    if (!asset.currentAssignment) return;
    setLoading(true);
    setError(null);
    try {
      await workRequest(
        "work-assets",
        `/${asset.id}/assignments/${asset.currentAssignment.id}/end`,
        { method: "POST", body: {} },
      );
      await fetchPage(status, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      setLoading(false);
    }
  };

  const columns: DataTableColumn<WorkAsset>[] = [
    {
      key: "asset",
      header: "Asset",
      sortable: true,
      sortAccessor: (row) => row.key,
      searchAccessor: (row) =>
        `${row.key} ${row.name} ${row.category ?? ""} ${row.serialNumber ?? ""}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.name}</span>
          <span className="text-xs text-muted">
            {row.serialNumber ? `${row.key} / ${row.serialNumber}` : row.key}
          </span>
        </div>
      ),
    },
    {
      key: "category",
      header: "Kind",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>
            {row.kind ? ASSET_KIND_LABELS[row.kind] : (row.category ?? <span className="text-muted">None</span>)}
          </span>
          {row.condition ? (
            <span className="text-xs text-muted">{ASSET_CONDITION_LABELS[row.condition]}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "site",
      header: "Site",
      render: (row) => row.locationName ?? <span className="text-muted">No site</span>,
    },
    {
      key: "assignment",
      header: "Assigned",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{assigneeLabel(row.currentAssignment)}</span>
          {row.currentAssignment ? (
            <span className="text-xs text-muted">{`Since ${formatDate(row.currentAssignment.startsAt, formattingContext)}`}</span>
          ) : null}
          {row.currentAssignment?.assigneeKind === "EMPLOYEE" && holderState(row) !== "CONFIRMED" ? (
            <StatusPill tone={holderStateTone(holderState(row))}>
              {HOLDER_STATE_LABELS[holderState(row)]}
            </StatusPill>
          ) : null}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusPill tone={assetStatusTone(row.status)}>
          {row.status === "ACTIVE" ? "Active" : "Retired"}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <Button
            aria-label={`Maintenance: ${row.name}`}
            disabled={loading}
            onClick={() => setPending({ kind: "maintenance", asset: row })}
            size="xs"
            variant="outline"
          >
            Maintenance
          </Button>
          <Button
            aria-label={`History: ${row.name}`}
            disabled={loading}
            onClick={() => setPending({ kind: "history", asset: row })}
            size="xs"
            variant="outline"
          >
            History
          </Button>
          {canAssign && row.status === "ACTIVE" ? (
            row.currentAssignment ? (
              <>
                <Button
                  aria-label={`Return asset: ${row.name}`}
                  disabled={loading}
                  onClick={() => setPending({ kind: "return", asset: row })}
                  size="xs"
                  variant="primary"
                >
                  Return
                </Button>
                <Button
                  aria-label={`Transfer asset: ${row.name}`}
                  disabled={loading}
                  onClick={() => setPending({ kind: "transfer", asset: row })}
                  size="xs"
                  variant="outline"
                >
                  Transfer
                </Button>
                <Button
                  aria-label={`End assignment: ${row.name}`}
                  disabled={loading}
                  onClick={() => void endAssignment(row)}
                  size="xs"
                  variant="outline"
                >
                  Release
                </Button>
              </>
            ) : (
              <Button
                aria-label={`Assign asset: ${row.name}`}
                disabled={loading}
                onClick={() => setPending({ kind: "assign", asset: row })}
                size="xs"
                variant="primary"
              >
                Assign
              </Button>
            )
          ) : null}
          {canManage && row.status === "ACTIVE" ? (
            <>
              <Button
                aria-label={`Edit asset: ${row.name}`}
                disabled={loading}
                onClick={() => setPending({ kind: "edit", asset: row })}
                size="xs"
                variant="outline"
              >
                Edit
              </Button>
              <Button
                aria-label={`Retire asset: ${row.name}`}
                disabled={loading}
                onClick={() => setPending({ kind: "retire", asset: row })}
                size="xs"
                variant="danger-soft"
              >
                Retire
              </Button>
            </>
          ) : null}
        </div>
      ),
    },
  ];

  const unconfirmedColumns: DataTableColumn<UnconfirmedAsset>[] = [
    {
      key: "asset",
      header: "Asset",
      sortable: true,
      sortAccessor: (row) => row.assetKey,
      searchAccessor: (row) => `${row.assetKey} ${row.assetName} ${row.holderName ?? ""}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.assetName}</span>
          <span className="text-xs text-muted">{row.assetKey}</span>
        </div>
      ),
    },
    {
      key: "holder",
      header: "Holder",
      render: (row) => row.holderName ?? <span className="text-muted">Not in your reach</span>,
    },
    {
      key: "issued",
      header: "Issued",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{formatDate(row.issuedAt, formattingContext)}</span>
          <span className="text-xs text-muted">{`${row.daysSinceIssue} days ago`}</span>
        </div>
      ),
    },
  ];

  if (view === "unconfirmed") {
    return (
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <SelectField
            label="Show"
            onChange={(value) => {
              const next = value as "all" | "unconfirmed";
              setView(next);
              setError(null);
              if (next === "all") void fetchPage(status, 0);
            }}
            options={VIEW_OPTIONS}
            value={view}
          />
        </div>
        {error ? (
          <div className="grid gap-3" role="alert">
            <p className="text-sm text-danger">{error}</p>
            <div>
              <Button onClick={() => void loadUnconfirmed()} variant="secondary">
                Retry
              </Button>
            </div>
          </div>
        ) : null}
        <div aria-busy={loading}>
          <DataTable
            columns={unconfirmedColumns}
            emptyState={
              <EmptyState
                description="Every issued asset has been confirmed by its holder."
                title="Nothing unconfirmed"
              />
            }
            entityLogicalName="work-assets-unconfirmed"
            getRowKey={(row) => row.assignmentId}
            pagination={{ page: 1, pageSize: 10, total: unconfirmed.length }}
            rows={unconfirmed}
            searchPlaceholder="Search unconfirmed assets"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-end gap-4">
        {canManage ? (
          <SelectField
            label="Show"
            onChange={(value) => {
              const next = value as "all" | "unconfirmed";
              setView(next);
              if (next === "unconfirmed") void loadUnconfirmed();
            }}
            options={VIEW_OPTIONS}
            value={view}
          />
        ) : null}
        <SelectField
          label="Status"
          onChange={(value) => {
            const next = value as AssetStatus | "";
            setStatus(next);
            void fetchPage(next, 0);
          }}
          options={STATUS_OPTIONS}
          value={status}
        />
        {canManage ? (
          <Button onClick={() => setPending({ kind: "create" })} variant="primary">
            Register asset
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void fetchPage(status, 0)} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <div aria-busy={loading}>
        <DataTable
          columns={columns}
          emptyState={
            <EmptyState
              description="Registered assets appear here."
              title="No assets to show"
            />
          }
          entityLogicalName="work-assets"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search assets"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted" role="status">
          {`Showing ${rows.length} of ${total} assets`}
        </p>
        {rows.length < total ? (
          <Button loading={loading} onClick={() => void fetchPage(status, rows.length)} variant="secondary">
            Load more assets
          </Button>
        ) : null}
      </div>

      <AssetDialogs
        canAssign={canAssign}
        canEditCosts={canEditCosts}
        canManage={canManage}
        locations={locations}
        onClose={() => setPending(null)}
        onDone={() => void fetchPage(status, 0)}
        pending={pending}
        people={people}
        teams={teams}
      />
    </div>
  );
}
