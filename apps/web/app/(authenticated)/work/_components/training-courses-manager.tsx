"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import type { TrainingCourseList, TrainingCourseSummary } from "../_lib/training";
import { workRequest } from "../_lib/work-client";
import {
  TrainingDialogs,
  type TrainingOptions,
  type TrainingPending,
} from "./training-dialogs";

const PAGE_SIZE = 20;

/**
 * The training catalogue. Everyone with training.read sees the courses offered to them; the
 * API narrows the list to their audience. Authoring needs training.manage.
 */
export function TrainingCoursesManager({
  canManage,
  options,
}: {
  canManage: boolean;
  options: TrainingOptions;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TrainingCourseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<TrainingPending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (showArchived && canManage) query.set("includeArchived", "true");
      setData(await workRequest<TrainingCourseList>("training-courses", `?${query.toString()}`));
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage, page, showArchived]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const titleOf = (row: TrainingCourseSummary) =>
    row.publishedVersion?.title ?? row.latestVersion?.title ?? row.key;

  const columns: DataTableColumn<TrainingCourseSummary>[] = [
    {
      key: "title",
      header: "Course",
      sortable: true,
      sortAccessor: (row) => titleOf(row),
      searchAccessor: (row) => `${titleOf(row)} ${row.category ?? ""}`,
      render: (row) => (
        <Link className="font-medium text-accent underline" href={`/work/training/${row.id}`}>
          {titleOf(row)}
        </Link>
      ),
    },
    {
      key: "category",
      header: "Category",
      sortable: true,
      sortAccessor: (row) => row.category ?? "",
      render: (row) => row.category ?? "",
    },
    {
      key: "version",
      header: "Version",
      render: (row) =>
        row.publishedVersion ? `v${row.publishedVersion.versionNumber}` : "Not published",
    },
    ...(canManage
      ? [
          {
            key: "status",
            header: "Status",
            render: (row: TrainingCourseSummary) => (
              <StatusPill
                tone={row.isArchived ? "muted" : row.publishedVersion ? "good" : "warning"}
              >
                {row.isArchived ? "Archived" : row.publishedVersion ? "Published" : "Draft"}
              </StatusPill>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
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

      <SectionCard title="Courses">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div className="flex flex-wrap items-end gap-4">
              <Button onClick={() => setPending({ kind: "create" })}>New course</Button>
              <CheckboxField
                checked={showArchived}
                label="Show archived"
                onChange={(v) => {
                  setShowArchived(v);
                  setPage(1);
                }}
              />
            </div>
          ) : null}
          {!data && !error ? (
            <div
              aria-busy="true"
              aria-label="Loading courses"
              className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
              role="status"
            />
          ) : null}
          {data ? (
            <div className="min-w-0">
              <DataTable
                columns={columns}
                emptyState={
                  <EmptyState
                    description={
                      canManage ? "No course has been created." : "No course is offered to you."
                    }
                    title="No courses"
                  />
                }
                entityLogicalName="training-courses"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: PAGE_SIZE, total: data.courses.length }}
                rows={data.courses}
                searchPlaceholder="Search courses"
              />
              {data.total > PAGE_SIZE ? (
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <Button
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    size="xs"
                    variant="outline"
                  >
                    Previous page
                  </Button>
                  <span>{`Page ${data.page} of ${Math.max(1, Math.ceil(data.total / data.pageSize))}`}</span>
                  <Button
                    disabled={data.page * data.pageSize >= data.total}
                    onClick={() => setPage((p) => p + 1)}
                    size="xs"
                    variant="outline"
                  >
                    Next page
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </SectionCard>

      <TrainingDialogs
        onClose={() => setPending(null)}
        onDone={() => {
          setPending(null);
          void load();
        }}
        options={options}
        pending={pending}
      />
    </div>
  );
}
