"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  GAP_LABELS,
  TARGET_LABELS,
  blankLevels,
  buildCompetencyPayload,
  buildLevels,
  buildProfilePayload,
  describeGap,
  formFromLevels,
  type Choice,
  type Competency,
  type CompetencyVersion,
  type GapRow,
  type GapStatus,
  type GapView,
  type LevelForm,
  type RoleProfile,
} from "../_lib/competencies";
import type { PersonOption } from "../_lib/people";
import { workRequest } from "../_lib/work-client";

type Tone = "good" | "warning" | "danger" | "muted";
const GAP_TONE: Record<GapStatus, Tone> = { MET: "good", BELOW: "warning", NOT_EVIDENCED: "muted" };
const toOptions = (items: readonly Choice[]) => items.map((i) => ({ value: i.id, label: i.name }));
const failure = (e: unknown) => (e instanceof Error ? e.message : "The request failed.");

type Pending =
  | { kind: "create" }
  | { kind: "levels"; competency: Competency }
  | { kind: "profile" }
  | { kind: "profile-rank"; profile: RoleProfile };

/**
 * The competency framework: what each competency looks like at each level, what a role
 * expects, and where a person stands against it. A gap is an input to a conversation, never a
 * rating; the API keeps it inside the caller's reach and a person with no evidence reads as
 * "not evidenced", not as zero.
 */
export function CompetenciesManager({
  canManage,
  levels,
  people,
  skills,
  workProfiles,
}: {
  canManage: boolean;
  levels: readonly Choice[];
  people: readonly PersonOption[];
  skills: readonly Choice[];
  workProfiles: readonly Choice[];
}) {
  const [competencies, setCompetencies] = useState<Competency[] | null>(null);
  const [profiles, setProfiles] = useState<RoleProfile[] | null>(null);
  const [gap, setGap] = useState<GapView | null>(null);
  const [person, setPerson] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const flag = canManage ? "?includeArchived=true" : "";
      setCompetencies((await workRequest<{ competencies: Competency[] }>("competencies", flag)).competencies);
      setProfiles((await workRequest<{ profiles: RoleProfile[] }>("competencies", `/profiles${flag}`)).profiles);
      const query = person ? `?employeeId=${encodeURIComponent(person)}` : "";
      setGap(await workRequest<GapView>("competencies", `/gap${query}`, { inline: true }).catch(() => null));
    } catch (e) {
      setError(failure(e));
    }
  }, [canManage, person]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string, method: "POST" | "PUT" | "PATCH" = "POST", body: object = {}) => {
    setError(null);
    try {
      await workRequest("competencies", path, { method, body });
      await load();
    } catch (e) {
      setError(failure(e));
    }
  };

  const gapColumns: DataTableColumn<GapRow>[] = [
    {
      key: "name",
      header: "Competency",
      sortable: true,
      sortAccessor: (r) => r.competencyName,
      searchAccessor: (r) => r.competencyName,
      render: (r) => <span className="font-medium text-foreground">{r.competencyName}</span>,
    },
    {
      key: "expected",
      header: "Expected",
      render: (r) => (
        <div className="grid gap-1">
          <span>{r.requiredLabel}</span>
          {r.requiredDescriptor ? <span className="text-sm text-muted">{r.requiredDescriptor}</span> : null}
        </div>
      ),
    },
    { key: "held", header: "Evidence", render: (r) => describeGap(r) },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusPill tone={GAP_TONE[r.status]}>{GAP_LABELS[r.status]}</StatusPill>,
    },
  ];

  const competencyColumns: DataTableColumn<Competency>[] = [
    {
      key: "name",
      header: "Competency",
      sortable: true,
      sortAccessor: (c) => c.name,
      searchAccessor: (c) => `${c.name} ${c.skillName ?? ""}`,
      render: (c) => <span className="font-medium text-foreground">{c.name}</span>,
    },
    { key: "skill", header: "Skill", render: (c) => c.skillName ?? "" },
    { key: "version", header: "Version", render: (c) => String(c.currentVersion) },
    {
      key: "status",
      header: "Status",
      render: (c) => <StatusPill tone={c.isArchived ? "muted" : "good"}>{c.isArchived ? "Archived" : "Active"}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (c) => (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setPending({ kind: "levels", competency: c })} variant="secondary">
            Levels
          </Button>
          {canManage ? (
            <Button onClick={() => void act(`/${c.id}/${c.isArchived ? "restore" : "archive"}`)} variant="secondary">
              {c.isArchived ? "Restore" : "Archive"}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const profileColumns: DataTableColumn<RoleProfile>[] = [
    {
      key: "competency",
      header: "Competency",
      sortable: true,
      sortAccessor: (p) => p.competencyName,
      searchAccessor: (p) => `${p.competencyName} ${p.targetName ?? ""}`,
      render: (p) => p.competencyName,
    },
    { key: "target", header: "Applies to", render: (p) => `${TARGET_LABELS[p.targetType]}: ${p.targetName ?? ""}` },
    { key: "rank", header: "Expected level", render: (p) => levelName(competencies, p) },
    {
      key: "status",
      header: "Status",
      render: (p) => <StatusPill tone={p.isArchived ? "muted" : "good"}>{p.isArchived ? "Archived" : "Active"}</StatusPill>,
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "Actions",
            render: (p: RoleProfile) => (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setPending({ kind: "profile-rank", profile: p })} variant="secondary">
                  Change level
                </Button>
                <Button onClick={() => void act(`/profiles/${p.id}/${p.isArchived ? "restore" : "archive"}`)} variant="secondary">
                  {p.isArchived ? "Restore" : "Archive"}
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

      <SectionCard title={gap && !gap.employee.isSelf ? `Gap: ${gap.employee.name}` : "My gap"}>
        <div className="grid min-w-0 gap-4">
          {people.length > 1 ? (
            <SelectField
              label="Person"
              onChange={setPerson}
              options={toOptions(people.map((p) => ({ id: p.id, name: p.name })))}
              placeholder="Me"
              value={person}
            />
          ) : null}
          {gap ? (
            <DataTable
              columns={gapColumns}
              emptyState={<EmptyState description="" title="No expectations set for this role." />}
              entityLogicalName="competency-gap"
              getRowKey={(r) => r.competencyId}
              rows={gap.rows}
            />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading gap" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Competency framework">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div>
              <Button onClick={() => setPending({ kind: "create" })}>New competency</Button>
            </div>
          ) : null}
          {competencies ? (
            <DataTable
              columns={competencyColumns}
              emptyState={<EmptyState description="" title="No competencies yet." />}
              entityLogicalName="competencies"
              getRowKey={(c) => c.id}
              rows={competencies}
            />
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Role profiles">
        <div className="grid min-w-0 gap-4">
          {canManage ? (
            <div>
              <Button onClick={() => setPending({ kind: "profile" })}>Add expectation</Button>
            </div>
          ) : null}
          {profiles ? (
            <DataTable
              columns={profileColumns}
              emptyState={<EmptyState description="" title="No role profiles yet." />}
              entityLogicalName="role-competency-profiles"
              getRowKey={(p) => p.id}
              rows={profiles}
            />
          ) : null}
        </div>
      </SectionCard>

      {pending?.kind === "create" ? (
        <CompetencyDialog
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          skills={skills}
        />
      ) : null}
      {pending?.kind === "levels" ? (
        <LevelsDialog
          canManage={canManage}
          competency={pending.competency}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
        />
      ) : null}
      {pending?.kind === "profile" ? (
        <ProfileDialog
          competencies={(competencies ?? []).filter((c) => !c.isArchived)}
          levels={levels}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          workProfiles={workProfiles}
        />
      ) : null}
      {pending?.kind === "profile-rank" ? (
        <RankDialog
          competency={(competencies ?? []).find((c) => c.id === pending.profile.competencyId) ?? null}
          onClose={() => setPending(null)}
          onDone={async () => {
            setPending(null);
            await load();
          }}
          profile={pending.profile}
        />
      ) : null}
    </div>
  );
}

function levelName(competencies: readonly Competency[] | null, p: RoleProfile): string {
  const found = competencies?.find((c) => c.id === p.competencyId)?.levels.find((l) => l.rank === p.requiredRank);
  return found ? found.label : String(p.requiredRank);
}

function useSubmit(onDone: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const problem = await task();
      if (problem) setError(problem);
      else await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

function LevelFields({ levels, onChange }: { levels: LevelForm[]; onChange: (next: LevelForm[]) => void }) {
  const patch = (index: number, change: Partial<LevelForm>) =>
    onChange(levels.map((l, i) => (i === index ? { ...l, ...change } : l)));
  return (
    <>
      {levels.map((l, i) => (
        <fieldset className="grid gap-3 rounded-2xl border border-border p-3" key={i}>
          <legend className="px-1 text-sm font-semibold">{`Level ${i + 1}`}</legend>
          <TextField label={`Level ${i + 1} name`} onChange={(v) => patch(i, { label: v })} required value={l.label} />
          <TextAreaField label={`Level ${i + 1} description`} onChange={(v) => patch(i, { descriptor: v })} required value={l.descriptor} />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onChange([...levels, { label: "", descriptor: "" }])} variant="secondary">
          Add level
        </Button>
        {levels.length > 2 ? (
          <Button onClick={() => onChange(levels.slice(0, -1))} variant="secondary">
            Remove last level
          </Button>
        ) : null}
      </div>
    </>
  );
}

function FormDialog({
  busy,
  children,
  confirm,
  error,
  onClose,
  onSubmit,
  title,
}: {
  busy: boolean;
  children: React.ReactNode;
  confirm: string | null;
  error: string | null;
  onClose: () => void;
  onSubmit: () => void;
  title: string;
}) {
  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            {confirm ? "Cancel" : "Close"}
          </Button>
          {confirm ? (
            <Button loading={busy} onClick={onSubmit}>
              {confirm}
            </Button>
          ) : null}
        </>
      }
      onClose={onClose}
      open
      title={title}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {children}
      </div>
    </Dialog>
  );
}

function CompetencyDialog({
  onClose,
  onDone,
  skills,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
  skills: readonly Choice[];
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [skillId, setSkillId] = useState("");
  const [levels, setLevels] = useState<LevelForm[]>(blankLevels(3));
  const { busy, error, run } = useSubmit(onDone);
  const submit = () =>
    run(async () => {
      const built = buildCompetencyPayload({ name, description, skillId, levels });
      if (!built.ok) return built.message;
      await workRequest("competencies", "", { method: "POST", body: built.payload });
      return null;
    });
  return (
    <FormDialog busy={busy} confirm="Create" error={error} onClose={onClose} onSubmit={() => void submit()} title="New competency">
      <TextField label="Name" onChange={setName} required value={name} />
      <TextAreaField label="Description" onChange={setDescription} value={description} />
      <SelectField label="Skill" onChange={setSkillId} options={toOptions(skills)} placeholder="No skill" value={skillId} />
      <LevelFields levels={levels} onChange={setLevels} />
    </FormDialog>
  );
}

function LevelsDialog({
  canManage,
  competency,
  onClose,
  onDone,
}: {
  canManage: boolean;
  competency: Competency;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [versions, setVersions] = useState<CompetencyVersion[]>([]);
  const [levels, setLevels] = useState<LevelForm[]>(formFromLevels(competency.levels));
  const { busy, error, run, setError } = useSubmit(onDone);

  useEffect(() => {
    void workRequest<{ versions: CompetencyVersion[] }>("competencies", `/${competency.id}`, { inline: true })
      .then((r) => setVersions(r.versions))
      .catch((e) => setError(failure(e)));
  }, [competency.id, setError]);

  const editable = canManage && !competency.isArchived;
  const submit = () =>
    run(async () => {
      const built = buildLevels(levels);
      if (!built.ok) return built.message;
      await workRequest("competencies", `/${competency.id}/levels`, { method: "PUT", body: { levels: built.levels } });
      return null;
    });
  return (
    <FormDialog
      busy={busy}
      confirm={editable ? "Publish new version" : null}
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      title={`${competency.name}, version ${competency.currentVersion}`}
    >
      {editable ? (
        <LevelFields levels={levels} onChange={setLevels} />
      ) : (
        <ol className="grid gap-2 text-sm">
          {competency.levels.map((l) => (
            <li key={l.rank}>
              <span className="font-medium text-foreground">{l.label}</span>
              {`: ${l.descriptor}`}
            </li>
          ))}
        </ol>
      )}
      {versions.filter((v) => !v.isCurrent).map((v) => (
        <section aria-label={`Version ${v.version}`} className="grid gap-1 text-sm" key={v.version}>
          <h4 className="font-semibold text-foreground">{`Version ${v.version}`}</h4>
          <ol className="grid gap-1">
            {v.levels.map((l) => (
              <li key={l.rank}>{`${l.label}: ${l.descriptor}`}</li>
            ))}
          </ol>
        </section>
      ))}
    </FormDialog>
  );
}

function ProfileDialog({
  competencies,
  levels,
  onClose,
  onDone,
  workProfiles,
}: {
  competencies: readonly Competency[];
  levels: readonly Choice[];
  onClose: () => void;
  onDone: () => Promise<void>;
  workProfiles: readonly Choice[];
}) {
  const [competencyId, setCompetencyId] = useState("");
  const [targetType, setTargetType] = useState("EMPLOYEE_LEVEL");
  const [targetId, setTargetId] = useState("");
  const [requiredRank, setRequiredRank] = useState("");
  const { busy, error, run } = useSubmit(onDone);
  const chosen = competencies.find((c) => c.id === competencyId);
  const submit = () =>
    run(async () => {
      const built = buildProfilePayload({ competencyId, targetType, targetId, requiredRank });
      if (!built.ok) return built.message;
      await workRequest("competencies", "/profiles", { method: "POST", body: built.payload });
      return null;
    });
  return (
    <FormDialog busy={busy} confirm="Save" error={error} onClose={onClose} onSubmit={() => void submit()} title="Add expectation">
      <SelectField
        label="Competency"
        onChange={(v) => {
          setCompetencyId(v);
          setRequiredRank("");
        }}
        options={competencies.map((c) => ({ value: c.id, label: c.name }))}
        required
        value={competencyId}
      />
      <SelectField
        label="Applies to"
        onChange={(v) => {
          setTargetType(v);
          setTargetId("");
        }}
        options={Object.entries(TARGET_LABELS).map(([value, label]) => ({ value, label }))}
        required
        value={targetType}
      />
      <SelectField
        label={targetType === "WORK_PROFILE" ? "Work profile" : "Employee level"}
        onChange={setTargetId}
        options={toOptions(targetType === "WORK_PROFILE" ? workProfiles : levels)}
        required
        value={targetId}
      />
      <SelectField
        label="Expected level"
        onChange={setRequiredRank}
        options={(chosen?.levels ?? []).map((l) => ({ value: String(l.rank), label: l.label }))}
        required
        value={requiredRank}
      />
    </FormDialog>
  );
}

function RankDialog({
  competency,
  onClose,
  onDone,
  profile,
}: {
  competency: Competency | null;
  onClose: () => void;
  onDone: () => Promise<void>;
  profile: RoleProfile;
}) {
  const [rank, setRank] = useState(String(profile.requiredRank));
  const { busy, error, run } = useSubmit(onDone);
  const submit = () =>
    run(async () => {
      await workRequest("competencies", `/profiles/${profile.id}`, {
        method: "PATCH",
        body: { requiredRank: Number(rank) },
      });
      return null;
    });
  return (
    <FormDialog
      busy={busy}
      confirm="Save"
      error={error}
      onClose={onClose}
      onSubmit={() => void submit()}
      title={`${profile.competencyName}: ${profile.targetName ?? ""}`}
    >
      <SelectField
        label="Expected level"
        onChange={setRank}
        options={(competency?.levels ?? []).map((l) => ({ value: String(l.rank), label: l.label }))}
        required
        value={rank}
      />
    </FormDialog>
  );
}
