"use client";

import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextAreaField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  REPORT_KIND_LABELS,
  REPORT_OUTCOME_LABELS,
  REPORT_SEVERITY_LABELS,
  buildClosePayload,
  outcomeOptionsFor,
  reportStatusTone,
  type AssetReport,
  type AssetReportPage,
  type ReportOutcome,
} from "../_lib/asset-care";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

/**
 * Loss and damage reports. The reporter sees their own; the people who keep the register see
 * all and decide what became of the asset. Closing a report as written off retires the asset.
 */
export function AssetReports({
  canClose,
  initial,
}: {
  canClose: boolean;
  initial: AssetReportPage;
}) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<AssetReport[]>(initial.items ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState<AssetReport | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<AssetReportPage>("work-asset-reports", "?take=100");
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const columns: DataTableColumn<AssetReport>[] = [
    {
      key: "asset",
      header: "Asset",
      sortable: true,
      sortAccessor: (row) => row.asset.name,
      searchAccessor: (row) => `${row.asset.key} ${row.asset.name} ${row.description}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.asset.name}</span>
          <span className="text-xs text-muted">{row.asset.key}</span>
        </div>
      ),
    },
    {
      key: "what",
      header: "Report",
      render: (row) => (
        <div className="grid gap-1 text-sm">
          <span>{`${REPORT_KIND_LABELS[row.kind]}, ${REPORT_SEVERITY_LABELS[row.severity].toLowerCase()}`}</span>
          <span className="text-xs text-muted">{formatDate(row.occurredOn, formattingContext)}</span>
          <span className="text-xs text-muted">{row.description}</span>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusPill tone={reportStatusTone(row)}>
          {row.status === "CLOSED" && row.outcome ? REPORT_OUTCOME_LABELS[row.outcome] : "Open"}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        canClose && row.status === "OPEN" ? (
          <Button
            aria-label={`Close report: ${row.asset.name}`}
            onClick={() => setClosing(row)}
            size="xs"
            variant="outline"
          >
            Close report
          </Button>
        ) : null,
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
              description="Loss and damage reports appear here."
              title="No reports"
            />
          }
          entityLogicalName="asset-reports"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search reports"
        />
      </div>
      {closing ? (
        <CloseDialog
          report={closing}
          onClose={() => setClosing(null)}
          onDone={async () => {
            setClosing(null);
            await reload();
          }}
        />
      ) : null}
    </div>
  );
}

function CloseDialog({
  report,
  onClose,
  onDone,
}: {
  report: AssetReport;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [outcome, setOutcome] = useState<ReportOutcome | "">("");
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Close report"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildClosePayload({ expectedVersion: report.version, outcome, note }),
          (body) =>
            workRequest("work-asset-reports", `/${report.id}/close`, { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={`Close report: ${report.asset.name}`}
    >
      <SelectField
        label="What became of it"
        onChange={(v) => setOutcome(v as ReportOutcome)}
        options={[{ value: "", label: "Choose an outcome" }, ...outcomeOptionsFor(report.kind)]}
        value={outcome}
      />
      <TextAreaField label="Note" onChange={setNote} required rows={3} value={note} />
    </ActionDialog>
  );
}
