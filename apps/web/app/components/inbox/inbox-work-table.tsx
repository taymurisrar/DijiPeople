"use client";

import Link from "next/link";
import { useMemo } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { EmptyState } from "@/app/components/ui/empty-state";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import type { InboxWorkItem, InboxWorkKind, InboxWorkResponse } from "./inbox-types";

const KIND_LABELS: Record<InboxWorkKind, string> = {
  approval: "Approval",
  task: "Task",
  "work-item": "Work item",
};

/**
 * The unified work queue. Everything shown is already scoped by the API to what
 * the caller is assigned and entitled to, so this only renders it. Pagination
 * is the API's (`mode="server"`), and the link in each row is the owning
 * module's own screen, which enforces its own access.
 */
export function InboxWorkTable({ response }: { response: InboxWorkResponse }) {
  // Explicit tenant context: see BUG-4789 (server and browser must format dates alike).
  const formattingContext = useFormattingContext();

  const columns = useMemo<DataTableColumn<InboxWorkItem>[]>(
    () => [
      {
        key: "title",
        header: "Item",
        render: (row) => (
          <div className="max-w-md">
            <p className="font-semibold text-foreground">{row.title}</p>
            {row.summary ? (
              <p className="mt-1 line-clamp-2 text-sm text-muted">{row.summary}</p>
            ) : null}
          </div>
        ),
      },
      {
        key: "kind",
        header: "Type",
        render: (row) => <StatusPill tone="neutral">{KIND_LABELS[row.kind]}</StatusPill>,
      },
      {
        key: "state",
        header: "State",
        render: (row) => (
          <StatusPill tone={row.unread ? "info" : "muted"}>
            {row.unread ? "Unread" : "Seen"}
          </StatusPill>
        ),
      },
      {
        key: "createdAtUtc",
        header: "Waiting since",
        render: (row) => formatDateTime(row.createdAtUtc, formattingContext),
      },
      {
        key: "open",
        header: "Open",
        render: (row) => (
          <Link
            className="font-medium text-accent hover:underline"
            href={row.href}
            aria-label={`Open ${KIND_LABELS[row.kind].toLowerCase()}: ${row.title}`}
          >
            Open
          </Link>
        ),
      },
    ],
    [formattingContext],
  );

  return (
    <DataTable
      columns={columns}
      emptyState={
        <EmptyState
          title="Nothing is waiting on you"
          description="Approvals and assigned work will appear here."
        />
      }
      enableSearch={false}
      entityLogicalName="work items"
      getRowKey={(row) => row.key}
      mode="server"
      pagination={response}
      rows={response.items}
    />
  );
}
