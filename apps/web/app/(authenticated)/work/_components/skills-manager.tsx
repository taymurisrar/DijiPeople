"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { calendarDateLabel } from "../_lib/calendar-date";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import {
  type EmployeeSkill,
  type EmployeeSkillList,
  type ScaleLevel,
  type SkillCatalogue,
  type SkillDefinition,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";
import { SkillDialogs, type SkillPending } from "./skill-dialogs";

/**
 * The skills people hold, effective-dated and verifiable. Someone who manages people
 * picks a person and records, edits, verifies or removes skills; everyone else sees
 * their own. The API refuses self-recording and self-verification whatever the screen
 * offers, and a proficiency change makes a verified skill unverified again.
 */
export function SkillsManager({
  canManage,
  people,
}: {
  canManage: boolean;
  people: readonly PersonOption[];
}) {
  const formattingContext = useFormattingContext();
  const [employeeId, setEmployeeId] = useState("");
  const [skills, setSkills] = useState<EmployeeSkill[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<SkillDefinition[]>([]);
  const [scale, setScale] = useState<ScaleLevel[]>([]);
  const [pending, setPending] = useState<SkillPending | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(
    async (id: string) => {
      if (canManage && !id) {
        setSkills(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const response = await workRequest<EmployeeSkillList>(
          "employee-skills",
          canManage ? `?employeeId=${encodeURIComponent(id)}` : "/me",
        );
        setSkills(response.skills);
        if (response.scale) setScale(response.scale);
      } catch (e) {
        setSkills(null);
        setError(e instanceof Error ? e.message : "The request failed.");
      } finally {
        setLoading(false);
      }
    },
    [canManage],
  );

  useEffect(() => {
    if (!canManage) void load("");
  }, [canManage, load]);

  useEffect(() => {
    if (!canManage) return;
    void workRequest<SkillCatalogue>("skills", "", { inline: true })
      .then((response) => setCatalogue(response.skills))
      .catch(() => setCatalogue([]));
    void workRequest<{ levels: ScaleLevel[] }>("skills", "/scale", { inline: true })
      .then((response) => setScale(response.levels))
      .catch(() => undefined);
  }, [canManage]);

  const verify = async (skill: EmployeeSkill, revoke: boolean) => {
    setActionError(null);
    try {
      await workRequest(
        "employee-skills",
        `/${encodeURIComponent(skill.id)}/${revoke ? "revoke" : "verify"}`,
        { method: "POST" },
      );
      await load(employeeId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const columns: DataTableColumn<EmployeeSkill>[] = [
    {
      key: "skill",
      header: "Skill",
      sortable: true,
      sortAccessor: (row) => row.displayName,
      searchAccessor: (row) => row.displayName,
      render: (row) => <span className="font-medium text-foreground">{row.displayName}</span>,
    },
    {
      key: "proficiency",
      header: "Proficiency",
      sortable: true,
      sortAccessor: (row) => row.proficiencyRank,
      render: (row) => row.proficiencyLabel,
    },
    {
      key: "verification",
      header: "Verification",
      render: (row) => (
        <StatusPill tone={row.verificationStatus === "VERIFIED" ? "good" : "muted"}>
          {row.verificationStatus === "VERIFIED"
            ? "Verified"
            : row.verificationStatus === "REVOKED"
              ? "Revoked"
              : "Unverified"}
        </StatusPill>
      ),
    },
    {
      key: "window",
      header: "Effective",
      sortable: true,
      sortAccessor: (row) => row.effectiveFrom,
      render: (row) =>
        `${calendarDateLabel(row.effectiveFrom, formattingContext)} to ${
          row.effectiveTo ? calendarDateLabel(row.effectiveTo, formattingContext) : "open"
        }`,
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "Actions",
            render: (row: EmployeeSkill) => (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => void verify(row, row.verificationStatus === "VERIFIED")}
                  size="xs"
                  variant="outline"
                >
                  {`${row.verificationStatus === "VERIFIED" ? "Revoke" : "Verify"} ${row.displayName}`}
                </Button>
                <Button
                  onClick={() => setPending({ kind: "edit", skill: row })}
                  size="xs"
                  variant="outline"
                >
                  {`Edit ${row.displayName}`}
                </Button>
                {row.effectiveTo === null ? (
                  <Button
                    onClick={() => setPending({ kind: "expire", skill: row })}
                    size="xs"
                    variant="outline"
                  >
                    {`Expire ${row.displayName}`}
                  </Button>
                ) : null}
                <Button
                  onClick={() => setPending({ kind: "delete", skill: row })}
                  size="xs"
                  variant="outline"
                >
                  {`Delete ${row.displayName}`}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <SectionCard title={canManage ? "Skills by person" : "My skills"}>
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div className="flex flex-wrap items-end gap-4">
              <SelectField
                label="Person"
                onChange={(id) => {
                  setEmployeeId(id);
                  void load(id);
                }}
                options={personSelectOptions(people)}
                placeholder="Select a person"
                value={employeeId}
              />
              <Button onClick={() => setPending({ kind: "create" })}>Add skill</Button>
            </div>
          ) : null}
          {error ? (
            <div className="grid gap-3" role="alert">
              <p className="text-sm text-danger">{error}</p>
              <div>
                <Button onClick={() => void load(employeeId)} variant="secondary">
                  Retry
                </Button>
              </div>
            </div>
          ) : null}
          {actionError ? (
            <p className="text-sm text-danger" role="alert">
              {actionError}
            </p>
          ) : null}
          {loading && !skills ? (
            <div
              aria-busy="true"
              aria-label="Loading skills"
              className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
              role="status"
            />
          ) : null}
          {canManage && !employeeId ? (
            <EmptyState title="Choose a person" description="Their skills appear here." />
          ) : null}
          {skills ? (
            <div aria-busy={loading} className="min-w-0">
              <DataTable
                columns={columns}
                emptyState={
                  <EmptyState
                    description="No skill is recorded."
                    title="No skills"
                  />
                }
                entityLogicalName="employee-skills"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: 10, total: skills.length }}
                rows={skills}
                searchPlaceholder="Search skills"
              />
            </div>
          ) : null}
        </div>
      </SectionCard>

      <SkillDialogs
        defaultEmployeeId={employeeId}
        onClose={() => setPending(null)}
        onDone={() => void load(employeeId)}
        pending={pending}
        people={people}
        catalogue={catalogue}
        scale={scale}
      />
    </div>
  );
}
