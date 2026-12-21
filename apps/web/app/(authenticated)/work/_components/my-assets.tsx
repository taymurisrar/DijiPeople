"use client";

import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { TextAreaField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  ASSET_CONDITION_LABELS,
  ASSET_KIND_LABELS,
  type AssetPage,
  type WorkAsset,
} from "../_lib/assets";
import {
  HOLDER_STATE_LABELS,
  buildReturnRequestPayload,
  canAcknowledge,
  canRequestReturn,
  holderState,
  holderStateTone,
} from "../_lib/my-assets";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";
import { AssetReportDialog } from "./asset-report-dialog";

/**
 * The equipment the signed-in person holds. They confirm receiving it and ask for it to be
 * collected; confirming the return itself is the keeper's act on the register. The API
 * decides whether the person really holds each asset.
 */
export function MyAssets({
  canAcknowledge: mayAcknowledge,
  initialItems,
}: {
  canAcknowledge: boolean;
  initialItems: WorkAsset[];
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<WorkAsset[]>(initialItems);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returning, setReturning] = useState<WorkAsset | null>(null);
  const [note, setNote] = useState("");
  const [reporting, setReporting] = useState<WorkAsset | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<AssetPage>(
        "work-assets",
        "?mine=true&status=ACTIVE&take=100",
      );
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const acknowledge = async (asset: WorkAsset) => {
    setLoading(true);
    setError(null);
    try {
      await workRequest("work-assets", `/${asset.id}/acknowledge`, {
        method: "POST",
        body: {},
      });
      await reload();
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
      sortAccessor: (row) => row.name,
      searchAccessor: (row) => `${row.key} ${row.name} ${row.serialNumber ?? ""}`,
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
      key: "kind",
      header: "Kind",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{row.kind ? ASSET_KIND_LABELS[row.kind] : (row.category ?? "")}</span>
          {row.condition ? (
            <span className="text-xs text-muted">{ASSET_CONDITION_LABELS[row.condition]}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "since",
      header: "Issued",
      render: (row) =>
        row.currentAssignment ? formatDate(row.currentAssignment.startsAt, formattingContext) : "",
    },
    {
      key: "state",
      header: "Status",
      render: (row) => {
        const state = holderState(row);
        return <StatusPill tone={holderStateTone(state)}>{HOLDER_STATE_LABELS[state]}</StatusPill>;
      },
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          {mayAcknowledge && canAcknowledge(row) ? (
            <Button
              aria-label={`Confirm receipt: ${row.name}`}
              disabled={loading}
              onClick={() => void acknowledge(row)}
              size="xs"
              variant="primary"
            >
              Confirm receipt
            </Button>
          ) : null}
          {mayAcknowledge && canRequestReturn(row) ? (
            <Button
              aria-label={`Request return: ${row.name}`}
              disabled={loading}
              onClick={() => {
                setNote("");
                setReturning(row);
              }}
              size="xs"
              variant="outline"
            >
              Request return
            </Button>
          ) : null}
          {mayAcknowledge ? (
            <Button
              aria-label={`Report a problem: ${row.name}`}
              disabled={loading}
              onClick={() => setReporting(row)}
              size="xs"
              variant="outline"
            >
              Report a problem
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void reload()} variant="secondary">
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
              description="Equipment issued to you appears here."
              title="You hold no assets"
            />
          }
          entityLogicalName="my-assets"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search my assets"
        />
      </div>
      {reporting ? (
        <AssetReportDialog
          asset={reporting}
          onClose={() => setReporting(null)}
          onDone={async () => {
            setReporting(null);
            await reload();
          }}
        />
      ) : null}
      {returning ? (
        <ActionDialog
          confirmLabel="Request return"
          onClose={() => setReturning(null)}
          onSubmit={async () => {
            const problem = await send(buildReturnRequestPayload(note), (body) =>
              workRequest("work-assets", `/${returning.id}/return-request`, {
                method: "POST",
                body,
              }),
            );
            if (!problem) {
              setReturning(null);
              await reload();
            }
            return problem;
          }}
          title={`Request return: ${returning.name}`}
        >
          <TextAreaField label="Note" onChange={setNote} rows={3} value={note} />
        </ActionDialog>
      ) : null}
    </div>
  );
}
