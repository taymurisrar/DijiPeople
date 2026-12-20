"use client";

import { useState, type ReactNode } from "react";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import { calendarDateLabel } from "../_lib/calendar-date";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import {
  buildCreateSkillPayload,
  buildUpdateSkillPayload,
  type EmployeeSkill,
  type ScaleLevel,
  type SkillDefinition,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";

export type SkillPending =
  | { kind: "create" }
  | { kind: "edit"; skill: EmployeeSkill }
  | { kind: "expire"; skill: EmployeeSkill }
  | { kind: "delete"; skill: EmployeeSkill };

const levelOptions = (scale: readonly ScaleLevel[]) =>
  scale.map((level) => ({ value: String(level.rank), label: level.label }));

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
  /** Returns a message to show, or null when the change was accepted. */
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

/** Record, edit or remove a skill. Nobody records or edits their own: the API refuses it. */
export function SkillDialogs({
  defaultEmployeeId,
  onClose,
  onDone,
  pending,
  people,
  catalogue,
  scale,
}: {
  defaultEmployeeId: string;
  onClose: () => void;
  onDone: () => void;
  pending: SkillPending | null;
  people: readonly PersonOption[];
  catalogue: readonly SkillDefinition[];
  scale: readonly ScaleLevel[];
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  if (pending.kind === "create") {
    return (
      <CreateSkillDialog
        defaultEmployeeId={defaultEmployeeId}
        onClose={onClose}
        onDone={done}
        people={people}
        catalogue={catalogue}
        scale={scale}
      />
    );
  }
  if (pending.kind === "edit") {
    return (
      <EditSkillDialog onClose={onClose} onDone={done} scale={scale} skill={pending.skill} />
    );
  }
  if (pending.kind === "expire") {
    return <ExpireSkillDialog onClose={onClose} onDone={done} skill={pending.skill} />;
  }
  return <DeleteSkillDialog onClose={onClose} onDone={done} skill={pending.skill} />;
}

function CreateSkillDialog({
  defaultEmployeeId,
  onClose,
  onDone,
  people,
  catalogue,
  scale,
}: {
  defaultEmployeeId: string;
  onClose: () => void;
  onDone: () => void;
  people: readonly PersonOption[];
  catalogue: readonly SkillDefinition[];
  scale: readonly ScaleLevel[];
}) {
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId);
  const [skillId, setSkillId] = useState("");
  const [proficiencyRank, setProficiencyRank] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");

  return (
    <ActionDialog
      confirmLabel="Save skill"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildCreateSkillPayload({
          employeeId,
          skillId,
          proficiencyRank,
          effectiveFrom,
          effectiveTo,
        });
        if (!built.ok) return built.message;
        await workRequest("employee-skills", "", {
          method: "POST",
          body: built.payload,
        });
        onDone();
        return null;
      }}
      title="Add skill"
    >
      <SelectField
        label="Person"
        onChange={setEmployeeId}
        options={personSelectOptions(people)}
        placeholder="Select a person"
        required
        value={employeeId}
      />
      <SelectField
        label="Skill"
        onChange={setSkillId}
        options={catalogue
          .filter((definition) => !definition.isArchived)
          .map((definition) => ({ value: definition.id, label: definition.name }))}
        placeholder="Select a skill"
        required
        value={skillId}
      />
      <SelectField
        label="Proficiency"
        onChange={setProficiencyRank}
        options={levelOptions(scale)}
        placeholder="Select a level"
        required
        value={proficiencyRank}
      />
      <DateField label="Effective from" onChange={setEffectiveFrom} required value={effectiveFrom} />
      <DateField
        label="Effective to"
        min={effectiveFrom || undefined}
        onChange={setEffectiveTo}
        value={effectiveTo}
      />
    </ActionDialog>
  );
}

function EditSkillDialog({
  onClose,
  onDone,
  scale,
  skill,
}: {
  onClose: () => void;
  onDone: () => void;
  scale: readonly ScaleLevel[];
  skill: EmployeeSkill;
}) {
  const [proficiencyRank, setProficiencyRank] = useState(String(skill.proficiencyRank));
  const [effectiveTo, setEffectiveTo] = useState(skill.effectiveTo ?? "");

  return (
    <ActionDialog
      confirmLabel="Save changes"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildUpdateSkillPayload({
          original: skill,
          proficiencyRank: Number(proficiencyRank),
          effectiveTo,
        });
        if (!built.ok) return built.message;
        await workRequest("employee-skills", `/${encodeURIComponent(skill.id)}`, {
          method: "PATCH",
          body: built.payload,
        });
        onDone();
        return null;
      }}
      title={`Edit skill: ${skill.displayName}`}
    >
      <SelectField
        label="Proficiency"
        onChange={setProficiencyRank}
        options={levelOptions(scale)}
        required
        value={proficiencyRank}
      />
      <DateField
        label="Effective to"
        min={skill.effectiveFrom}
        onChange={setEffectiveTo}
        value={effectiveTo}
      />
    </ActionDialog>
  );
}

function ExpireSkillDialog({
  onClose,
  onDone,
  skill,
}: {
  onClose: () => void;
  onDone: () => void;
  skill: EmployeeSkill;
}) {
  const [effectiveTo, setEffectiveTo] = useState("");
  return (
    <ActionDialog
      confirmLabel="Expire skill"
      onClose={onClose}
      onSubmit={async () => {
        if (effectiveTo && effectiveTo < skill.effectiveFrom) {
          return "The end date is before the start date.";
        }
        await workRequest("employee-skills", `/${encodeURIComponent(skill.id)}/expire`, {
          method: "POST",
          body: effectiveTo ? { effectiveTo } : {},
        });
        onDone();
        return null;
      }}
      title={`Expire skill: ${skill.displayName}`}
    >
      <DateField
        label="Last day"
        min={skill.effectiveFrom}
        onChange={setEffectiveTo}
        value={effectiveTo}
      />
    </ActionDialog>
  );
}

function DeleteSkillDialog({
  onClose,
  onDone,
  skill,
}: {
  onClose: () => void;
  onDone: () => void;
  skill: EmployeeSkill;
}) {
  const context = useFormattingContext();
  return (
    <ActionDialog
      confirmLabel="Delete skill"
      onClose={onClose}
      onSubmit={async () => {
        await workRequest("employee-skills", `/${encodeURIComponent(skill.id)}`, {
          method: "DELETE",
        });
        onDone();
        return null;
      }}
      title="Delete skill"
    >
      <p className="text-sm text-foreground">
        {`${skill.displayName}, ${skill.employeeName}, from ${calendarDateLabel(skill.effectiveFrom, context)}`}
      </p>
    </ActionDialog>
  );
}
