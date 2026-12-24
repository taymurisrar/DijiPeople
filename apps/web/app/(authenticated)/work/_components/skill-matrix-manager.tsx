"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  GAP_STATUS_LABELS,
  REQUIREMENT_TARGET_LABELS,
  csvDownload,
  describeCell,
  matrixQuery,
  type LookupChoice,
  type MatrixRow,
  type SkillMatrix,
  type SkillRequirement,
  type SkillRequirementList,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";
import { RecordPager } from "./record-pager";
import {
  RequirementDialogs,
  type RequirementPending,
} from "./skill-requirement-dialogs";

const PAGE_SIZE = 25;
const TONES = {
  MET: "good",
  BELOW: "warning",
  MISSING: "danger",
  UNAVAILABLE: "muted",
} as const;

const toOptions = (items: readonly LookupChoice[]) =>
  items.map((item) => ({ value: item.id, label: item.name }));

/**
 * The skills matrix: each person in the caller's reach against what their level, job title
 * and work profile require. The page is cut in the database; people outside the caller's
 * reach are only counted. Someone who manages the catalogue also maintains the requirements.
 */
export function SkillMatrixManager({
  canExport,
  canManage,
  levels,
  profiles,
  teams,
  titles,
}: {
  canExport: boolean;
  canManage: boolean;
  levels: readonly LookupChoice[];
  profiles: readonly LookupChoice[];
  teams: readonly LookupChoice[];
  titles: readonly LookupChoice[];
}) {
  const [employeeLevelId, setLevel] = useState("");
  const [designationId, setTitle] = useState("");
  const [teamId, setTeam] = useState("");
  const [page, setPage] = useState(1);
  const [matrix, setMatrix] = useState<SkillMatrix | null>(null);
  const [requirements, setRequirements] = useState<SkillRequirement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pending, setPending] = useState<RequirementPending | null>(null);
  const [reload, setReload] = useState(0);

  const loadMatrix = useCallback(async () => {
    setError(null);
    try {
      setMatrix(
        await workRequest<SkillMatrix>(
          "skill-requirements",
          `/matrix${matrixQuery({ employeeLevelId, designationId, teamId, page, pageSize: PAGE_SIZE })}`,
        ),
      );
    } catch (e) {
      setMatrix(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [employeeLevelId, designationId, teamId, page]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void loadMatrix();
  }, [loadMatrix, reload]);

  useEffect(() => {
    if (!canManage) return;
    void workRequest<SkillRequirementList>("skill-requirements", "?includeArchived=true", { inline: true })
      .then((response) => setRequirements(response.requirements))
      .catch(() => setRequirements([]));
  }, [canManage, reload]);

  const exportCsv = async () => {
    setExportError(null);
    try {
      const file = await workRequest<{ filename: string; csv: string }>(
        "skill-requirements",
        `/matrix/export${matrixQuery({ employeeLevelId, designationId, teamId, page: 1, pageSize: PAGE_SIZE })}`,
      );
      csvDownload(file.filename, file.csv);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "The export failed.");
    }
  };

  const matrixColumns: DataTableColumn<MatrixRow>[] = [
    {
      key: "name",
      header: "Person",
      render: (row) => <span className="font-medium text-foreground">{row.name}</span>,
    },
    {
      key: "summary",
      header: "Summary",
      render: (row) =>
        row.requirements.length === 0
          ? "No requirements"
          : `${row.summary.met} met, ${row.summary.below} below, ${row.summary.missing} missing, ${row.summary.unavailable} unavailable`,
    },
    {
      key: "requirements",
      header: "Requirements",
      render: (row) => (
        <ul className="grid gap-1">
          {row.requirements.map((cell) => (
            <li className="flex flex-wrap items-center gap-2 text-sm" key={cell.requirementId}>
              <span className="font-medium text-foreground">{cell.skillName}</span>
              <StatusPill tone={TONES[cell.status]}>{GAP_STATUS_LABELS[cell.status]}</StatusPill>
              <span>{describeCell(cell)}</span>
            </li>
          ))}
        </ul>
      ),
    },
  ];

  const requirementColumns: DataTableColumn<SkillRequirement>[] = [
    {
      key: "skill",
      header: "Skill",
      sortable: true,
      sortAccessor: (row) => row.skillName,
      render: (row) => <span className="font-medium text-foreground">{row.skillName}</span>,
    },
    {
      key: "target",
      header: "Applies to",
      render: (row) =>
        `${REQUIREMENT_TARGET_LABELS[row.targetType]}: ${row.targetName ?? "Unknown"}`,
    },
    { key: "min", header: "Minimum", render: (row) => row.minLabel },
    {
      key: "kind",
      header: "Kind",
      render: (row) =>
        row.isMandatory ? `Mandatory, grace ${row.graceDays} days` : "Desired",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusPill tone={row.isArchived ? "muted" : "good"}>
          {row.isArchived ? "Archived" : "Active"}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setPending({ kind: "edit", requirement: row })} size="xs" variant="outline">
            {`Edit ${row.skillName} requirement`}
          </Button>
          <Button onClick={() => setPending({ kind: "archive", requirement: row })} size="xs" variant="outline">
            {`${row.isArchived ? "Restore" : "Archive"} ${row.skillName} requirement`}
          </Button>
        </div>
      ),
    },
  ];

  const shown = matrix?.rows.length ?? 0;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <SectionCard title="Matrix">
        <div className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <SelectField
              label="Level"
              onChange={(value) => {
                setLevel(value);
                setPage(1);
              }}
              options={toOptions(levels)}
              placeholder="All levels"
              value={employeeLevelId}
            />
            <SelectField
              label="Job title"
              onChange={(value) => {
                setTitle(value);
                setPage(1);
              }}
              options={toOptions(titles)}
              placeholder="All job titles"
              value={designationId}
            />
            <SelectField
              label="Team"
              onChange={(value) => {
                setTeam(value);
                setPage(1);
              }}
              options={toOptions(teams)}
              placeholder="All teams"
              value={teamId}
            />
            {canExport ? (
              <Button onClick={() => void exportCsv()} variant="outline">
                Export CSV
              </Button>
            ) : null}
          </div>
          {exportError ? (
            <p className="text-sm text-danger" role="alert">
              {exportError}
            </p>
          ) : null}
          {error ? (
            <div className="grid gap-3" role="alert">
              <p className="text-sm text-danger">{error}</p>
              <div>
                <Button onClick={() => setReload((n) => n + 1)} variant="secondary">
                  Retry
                </Button>
              </div>
            </div>
          ) : null}
          {!matrix && !error ? (
            <div
              aria-busy="true"
              aria-label="Loading matrix"
              className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
              role="status"
            />
          ) : null}
          {matrix ? (
            <div className="grid min-w-0 gap-3">
              {matrix.outOfScopeCount > 0 ? (
                <p className="text-sm" role="status">
                  {`${matrix.outOfScopeCount} more ${matrix.outOfScopeCount === 1 ? "person matches" : "people match"} outside your access.`}
                </p>
              ) : null}
              <DataTable
                columns={matrixColumns}
                emptyState={<EmptyState description="Nobody in your access matches." title="No people" />}
                entityLogicalName="skill-matrix"
                getRowKey={(row) => row.employeeId}
                pagination={{ page: 1, pageSize: Math.max(shown, 1), total: shown }}
                rows={matrix.rows}
              />
              <RecordPager
                label="People"
                onSkip={(skip) => setPage(Math.floor(skip / PAGE_SIZE) + 1)}
                pageSize={PAGE_SIZE}
                shown={shown}
                skip={(matrix.page - 1) * PAGE_SIZE}
                total={matrix.total}
              />
            </div>
          ) : null}
        </div>
      </SectionCard>

      {canManage ? (
        <SectionCard title="Requirements">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setPending({ kind: "create" })}>Add requirement</Button>
            </div>
            {requirements ? (
              <DataTable
                columns={requirementColumns}
                emptyState={<EmptyState description="No requirement is defined." title="No requirements" />}
                entityLogicalName="skill-requirements"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: 10, total: requirements.length }}
                rows={requirements}
                searchPlaceholder="Search requirements"
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      <RequirementDialogs
        levels={levels}
        onClose={() => setPending(null)}
        onDone={() => setReload((n) => n + 1)}
        pending={pending}
        profiles={profiles}
        titles={titles}
      />
    </div>
  );
}
