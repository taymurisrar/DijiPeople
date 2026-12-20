"use client";

import { useState, type ReactNode } from "react";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  DateField,
  SelectField,
  TextField,
} from "@/app/components/ui/form-control";
import { calendarDateLabel } from "../_lib/calendar-date";
import { personSelectOptions, type PersonOption } from "../_lib/people";
import {
  SKILL_PROFICIENCIES,
  SKILL_PROFICIENCY_LABELS,
  buildCreateSkillPayload,
  buildUpdateSkillPayload,
  type EmployeeSkill,
  type SkillProficiency,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";

export type SkillPending =
  | { kind: "create" }
  | { kind: "edit"; skill: EmployeeSkill }
  | { kind: "delete"; skill: EmployeeSkill };

const PROFICIENCY_OPTIONS = SKILL_PROFICIENCIES.map((value) => ({
  value,
  label: SKILL_PROFICIENCY_LABELS[value],
}));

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
}: {
  defaultEmployeeId: string;
  onClose: () => void;
  onDone: () => void;
  pending: SkillPending | null;
  people: readonly PersonOption[];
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
      />
    );
  }
  if (pending.kind === "edit") {
    return <EditSkillDialog onClose={onClose} onDone={done} skill={pending.skill} />;
  }
  return <DeleteSkillDialog onClose={onClose} onDone={done} skill={pending.skill} />;
}

function CreateSkillDialog({
  defaultEmployeeId,
  onClose,
  onDone,
  people,
}: {
  defaultEmployeeId: string;
  onClose: () => void;
  onDone: () => void;
  people: readonly PersonOption[];
}) {
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId);
  const [skill, setSkill] = useState("");
  const [proficiency, setProficiency] = useState<SkillProficiency>("INTERMEDIATE");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");

  return (
    <ActionDialog
      confirmLabel="Save skill"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildCreateSkillPayload({
          employeeId,
          skill,
          proficiency,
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
      <TextField label="Skill" maxLength={60} onChange={setSkill} required value={skill} />
      <SelectField
        label="Proficiency"
        onChange={(value) => setProficiency(value as SkillProficiency)}
        options={PROFICIENCY_OPTIONS}
        required
        value={proficiency}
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
  skill,
}: {
  onClose: () => void;
  onDone: () => void;
  skill: EmployeeSkill;
}) {
  const [proficiency, setProficiency] = useState<SkillProficiency>(skill.proficiency);
  const [effectiveTo, setEffectiveTo] = useState(skill.effectiveTo ?? "");

  return (
    <ActionDialog
      confirmLabel="Save changes"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildUpdateSkillPayload({ original: skill, proficiency, effectiveTo });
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
        onChange={(value) => setProficiency(value as SkillProficiency)}
        options={PROFICIENCY_OPTIONS}
        required
        value={proficiency}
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
