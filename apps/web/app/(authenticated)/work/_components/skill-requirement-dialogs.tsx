"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { CheckboxField, SelectField, TextField } from "@/app/components/ui/form-control";
import {
  REQUIREMENT_TARGET_LABELS,
  buildRequirementPayload,
  type LookupChoice,
  type ScaleLevel,
  type SkillCatalogue,
  type SkillDefinition,
  type SkillRequirement,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";

export type RequirementPending =
  | { kind: "create" }
  | { kind: "edit"; requirement: SkillRequirement }
  | { kind: "archive"; requirement: SkillRequirement };

function ActionDialog({
  children,
  confirmLabel,
  onClose,
  onSubmit,
  title,
}: {
  children: ReactNode;
  confirmLabel: string;
  onClose: () => void;
  onSubmit: () => Promise<string | null>;
  title: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const problem = await onSubmit();
      if (problem) setError(problem);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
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

const TARGET_OPTIONS = Object.entries(REQUIREMENT_TARGET_LABELS).map(([value, label]) => ({
  value,
  label,
}));

export function RequirementDialogs({
  levels,
  onClose,
  onDone,
  pending,
  profiles,
  titles,
}: {
  levels: readonly LookupChoice[];
  onClose: () => void;
  onDone: () => void;
  pending: RequirementPending | null;
  profiles: readonly LookupChoice[];
  titles: readonly LookupChoice[];
}) {
  const [catalogue, setCatalogue] = useState<SkillDefinition[]>([]);
  const [scale, setScale] = useState<ScaleLevel[]>([]);
  useEffect(() => {
    if (!pending) return;
    void workRequest<SkillCatalogue>("skills", "", { inline: true })
      .then((r) => setCatalogue(r.skills))
      .catch(() => setCatalogue([]));
    void workRequest<{ levels: ScaleLevel[] }>("skills", "/scale", { inline: true })
      .then((r) => setScale(r.levels))
      .catch(() => setScale([]));
  }, [pending]);
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  if (pending.kind === "archive") {
    const row = pending.requirement;
    const restoring = row.isArchived;
    return (
      <ActionDialog
        confirmLabel={restoring ? "Restore requirement" : "Archive requirement"}
        onClose={onClose}
        onSubmit={async () => {
          await workRequest("skill-requirements", `/${encodeURIComponent(row.id)}/${restoring ? "restore" : "archive"}`, {
            method: "POST",
          });
          done();
          return null;
        }}
        title={`${restoring ? "Restore" : "Archive"} requirement`}
      >
        <p className="text-sm text-foreground">{`${row.skillName}, ${row.targetName ?? ""}`}</p>
      </ActionDialog>
    );
  }
  return (
    <RequirementForm
      catalogue={catalogue}
      levels={levels}
      onClose={onClose}
      onDone={done}
      profiles={profiles}
      requirement={pending.kind === "edit" ? pending.requirement : undefined}
      scale={scale}
      titles={titles}
    />
  );
}

function RequirementForm({
  catalogue,
  levels,
  onClose,
  onDone,
  profiles,
  requirement,
  scale,
  titles,
}: {
  catalogue: readonly SkillDefinition[];
  levels: readonly LookupChoice[];
  onClose: () => void;
  onDone: () => void;
  profiles: readonly LookupChoice[];
  requirement?: SkillRequirement;
  scale: readonly ScaleLevel[];
  titles: readonly LookupChoice[];
}) {
  const [skillId, setSkillId] = useState(requirement?.skillId ?? "");
  const [targetType, setTargetType] = useState<string>(requirement?.targetType ?? "");
  const [targetId, setTargetId] = useState(requirement?.targetId ?? "");
  const [minRank, setMinRank] = useState(requirement ? String(requirement.minRank) : "");
  const [isMandatory, setMandatory] = useState(requirement?.isMandatory ?? true);
  const [graceDays, setGraceDays] = useState(requirement ? String(requirement.graceDays) : "0");
  const targets =
    targetType === "EMPLOYEE_LEVEL" ? levels : targetType === "JOB_TITLE" ? titles : targetType === "WORK_PROFILE" ? profiles : [];
  return (
    <ActionDialog
      confirmLabel={requirement ? "Save changes" : "Add requirement"}
      onClose={onClose}
      onSubmit={async () => {
        const built = buildRequirementPayload({ skillId, targetType, targetId, minRank, isMandatory, graceDays });
        if (!built.ok) return built.message;
        if (requirement) {
          await workRequest("skill-requirements", `/${encodeURIComponent(requirement.id)}`, {
            method: "PATCH",
            body: {
              minRank: built.payload.minRank,
              isMandatory: built.payload.isMandatory,
              graceDays: built.payload.graceDays,
            },
          });
        } else {
          await workRequest("skill-requirements", "", { method: "POST", body: built.payload });
        }
        onDone();
        return null;
      }}
      title={requirement ? `Edit requirement: ${requirement.skillName}` : "Add requirement"}
    >
      <SelectField
        disabled={Boolean(requirement)}
        label="Skill"
        onChange={setSkillId}
        options={catalogue.filter((d) => !d.isArchived).map((d) => ({ value: d.id, label: d.name }))}
        placeholder="Select a skill"
        required
        value={skillId}
      />
      <SelectField
        disabled={Boolean(requirement)}
        label="Applies to"
        onChange={(value) => {
          setTargetType(value);
          setTargetId("");
        }}
        options={TARGET_OPTIONS}
        placeholder="Select a kind"
        required
        value={targetType}
      />
      <SelectField
        disabled={Boolean(requirement)}
        label="Target"
        onChange={setTargetId}
        options={targets.map((t) => ({ value: t.id, label: t.name }))}
        placeholder="Select one"
        required
        value={targetId}
      />
      <SelectField
        label="Minimum level"
        onChange={setMinRank}
        options={scale.map((l) => ({ value: String(l.rank), label: l.label }))}
        placeholder="Select a level"
        required
        value={minRank}
      />
      <CheckboxField checked={isMandatory} label="Mandatory" onChange={setMandatory} />
      <TextField label="Grace period in days" onChange={setGraceDays} value={graceDays} />
    </ActionDialog>
  );
}
