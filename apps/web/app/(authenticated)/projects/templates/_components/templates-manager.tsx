"use client";

import { Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import { lifecycleRequest } from "../../_lib/lifecycle-client";
import type { ProjectTemplate } from "../../_lib/project-lifecycle";
import { TemplateEditorDialog } from "./template-editor-dialog";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/** The tenant's project templates: list, create, edit and deactivate. */
export function TemplatesManager({
  canCreate,
  canUpdate,
  initial,
}: {
  canCreate: boolean;
  canUpdate: boolean;
  initial: ProjectTemplate[];
}) {
  const formattingContext = useFormattingContext();
  const [templates, setTemplates] = useState(initial);
  const [editing, setEditing] = useState<ProjectTemplate | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const page = await lifecycleRequest<{ items: ProjectTemplate[] }>(
        "/api/project-templates?includeInactive=true",
      );
      setTemplates(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, []);

  const setActive = async (template: ProjectTemplate, isActive: boolean) => {
    setBusyId(template.id);
    setError(null);
    try {
      await lifecycleRequest(`/api/project-templates/${template.id}`, {
        method: "PATCH",
        body: { isActive },
      });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusyId(null);
    }
  };

  const columns: DataTableColumn<ProjectTemplate>[] = [
    {
      key: "name",
      header: "Template",
      sortable: true,
      sortAccessor: (row) => row.name,
      searchAccessor: (row) => `${row.name} ${row.key}`,
      render: (row) => (
        <div>
          <p className="font-medium text-foreground">{row.name}</p>
          <p className="text-xs text-muted">{row.key}</p>
        </div>
      ),
    },
    {
      key: "shape",
      header: "Phases and tasks",
      render: (row) =>
        `${row.definition.phases.length} phases, ${row.definition.phases.reduce(
          (total, phase) => total + phase.tasks.length,
          0,
        )} tasks`,
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      sortAccessor: (row) => (row.isActive ? "a" : "b"),
      render: (row) => (
        <StatusPill tone={row.isActive ? "good" : "muted"}>
          {row.isActive ? "Active" : "Inactive"}
        </StatusPill>
      ),
    },
    {
      key: "updated",
      header: "Updated",
      sortable: true,
      sortAccessor: (row) => row.updatedAt,
      render: (row) => formatDate(row.updatedAt, formattingContext),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        canUpdate && row.canEdit === true ? (
          <div className="flex flex-wrap gap-2">
            <Button
              aria-label={`Edit ${row.name}`}
              onClick={() => setEditing(row)}
              size="xs"
              variant="outline"
            >
              Edit
            </Button>
            <Button
              aria-label={`${row.isActive ? "Deactivate" : "Activate"} ${row.name}`}
              disabled={busyId !== null}
              loading={busyId === row.id}
              onClick={() => void setActive(row, !row.isActive)}
              size="xs"
              variant="outline"
            >
              {row.isActive ? "Deactivate" : "Activate"}
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <SectionCard title="Project templates">
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button href="/projects" variant="outline">
            Projects
          </Button>
          {canCreate ? (
            <Button
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setEditing("new")}
            >
              New template
            </Button>
          ) : null}
        </div>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <DataTable
          columns={columns}
          emptyState={
            <EmptyState
              action={
                canCreate ? (
                  <Button onClick={() => setEditing("new")}>New template</Button>
                ) : undefined
              }
              description="Templates you create appear here."
              title="No templates"
            />
          }
          entityLogicalName="project-templates"
          getRowKey={(row) => row.id}
          rows={templates}
          searchPlaceholder="Search templates"
        />
      </div>
      {editing ? (
        <TemplateEditorDialog
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      ) : null}
    </SectionCard>
  );
}
