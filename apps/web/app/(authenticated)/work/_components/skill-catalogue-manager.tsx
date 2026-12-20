"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import type {
  LegacySkills,
  ScaleLevel,
  SkillCatalogue,
  SkillDefinition,
  SkillScale,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";
import { SkillCatalogueDialogs, type CataloguePending } from "./skill-catalogue-dialogs";

/**
 * The tenant skill catalogue, its proficiency scale and the audited mapping of legacy
 * free-text skills. Everyone with skills.read sees the catalogue; the actions need
 * skills.manage and the API refuses them otherwise.
 */
export function SkillCatalogueManager({ canManage }: { canManage: boolean }) {
  const [showArchived, setShowArchived] = useState(false);
  const [catalogue, setCatalogue] = useState<SkillDefinition[] | null>(null);
  const [scale, setScale] = useState<ScaleLevel[]>([]);
  const [legacy, setLegacy] = useState<LegacySkills | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<CataloguePending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [list, levels] = await Promise.all([
        workRequest<SkillCatalogue>(
          "skills",
          showArchived && canManage ? "?includeArchived=true" : "",
        ),
        workRequest<SkillScale>("skills", "/scale"),
      ]);
      setCatalogue(list.skills);
      setScale(levels.levels);
      if (canManage) setLegacy(await workRequest<LegacySkills>("skills", "/legacy"));
    } catch (e) {
      setCatalogue(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage, showArchived]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const columns: DataTableColumn<SkillDefinition>[] = [
    {
      key: "name",
      header: "Skill",
      sortable: true,
      sortAccessor: (row) => row.name,
      searchAccessor: (row) => `${row.name} ${row.category ?? ""}`,
      render: (row) => <span className="font-medium text-foreground">{row.name}</span>,
    },
    {
      key: "category",
      header: "Category",
      sortable: true,
      sortAccessor: (row) => row.category ?? "",
      render: (row) => row.category ?? "",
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
    ...(canManage
      ? [
          {
            key: "held",
            header: "Held",
            sortable: true,
            sortAccessor: (row: SkillDefinition) => row.heldCount ?? 0,
            render: (row: SkillDefinition) => row.heldCount ?? 0,
          },
          {
            key: "actions",
            header: "Actions",
            render: (row: SkillDefinition) => (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => setPending({ kind: "edit", definition: row })}
                  size="xs"
                  variant="outline"
                >
                  {`Edit ${row.name}`}
                </Button>
                <Button
                  onClick={() => setPending({ kind: "archive", definition: row })}
                  size="xs"
                  variant="outline"
                >
                  {`${row.isArchived ? "Restore" : "Archive"} ${row.name}`}
                </Button>
              </div>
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

      <SectionCard title="Skills">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div className="flex flex-wrap items-end gap-4">
              <Button onClick={() => setPending({ kind: "create" })}>Add skill</Button>
              <CheckboxField
                checked={showArchived}
                label="Show archived"
                onChange={setShowArchived}
              />
            </div>
          ) : null}
          {!catalogue && !error ? (
            <div
              aria-busy="true"
              aria-label="Loading skills"
              className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
              role="status"
            />
          ) : null}
          {catalogue ? (
            <div className="min-w-0">
              <DataTable
                columns={columns}
                emptyState={
                  <EmptyState description="No skill is defined." title="No skills" />
                }
                entityLogicalName="skill-definitions"
                getRowKey={(row) => row.id}
                pagination={{ page: 1, pageSize: 10, total: catalogue.length }}
                rows={catalogue}
                searchPlaceholder="Search skills"
              />
            </div>
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Proficiency scale">
        <div className="grid gap-4">
          <ol className="grid gap-2">
            {scale.map((level) => (
              <li className="text-sm text-foreground" key={level.rank}>
                {`${level.rank}. ${level.label}`}
              </li>
            ))}
          </ol>
          {canManage && scale.length > 0 ? (
            <div>
              <Button onClick={() => setPending({ kind: "scale" })} variant="outline">
                Edit scale
              </Button>
            </div>
          ) : null}
        </div>
      </SectionCard>

      {canManage && legacy ? (
        <SectionCard title="Legacy free-text skills">
          <div className="grid gap-4">
            {legacy.unmapped.length === 0 ? (
              <EmptyState description="Every held skill is in the catalogue." title="Nothing to map" />
            ) : (
              <ul className="grid gap-2">
                {legacy.unmapped.map((item) => (
                  <li className="flex flex-wrap items-center gap-3 text-sm" key={item.legacyKey}>
                    <span className="font-medium text-foreground">{item.legacyKey}</span>
                    <span>{`${item.count} held`}</span>
                    <Button
                      onClick={() => setPending({ kind: "map", legacyKey: item.legacyKey })}
                      size="xs"
                      variant="outline"
                    >
                      {`Map ${item.legacyKey}`}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {legacy.batches.length ? (
              <ul className="grid gap-2">
                {legacy.batches.map((batch) => (
                  <li className="flex flex-wrap items-center gap-3 text-sm" key={batch.id}>
                    <span>{`${batch.legacyKey} to ${batch.skillName}, ${batch.rows} rows`}</span>
                    <Button
                      onClick={() => setPending({ kind: "reverse", batch })}
                      size="xs"
                      variant="outline"
                    >
                      {`Reverse ${batch.legacyKey}`}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      <SkillCatalogueDialogs
        catalogue={catalogue ?? []}
        onClose={() => setPending(null)}
        onDone={() => void load()}
        pending={pending}
        scale={scale}
      />
    </div>
  );
}
