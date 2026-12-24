"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import {
  MAX_DEFINITION_NAME,
  SKILL_PROFICIENCIES,
  SKILL_PROFICIENCY_LABELS,
  buildDefinitionPayload,
  buildScalePayload,
  type LegacySkills,
  type ScaleLevel,
  type SkillDefinition,
  type SkillProficiency,
} from "../_lib/skills";
import { workRequest } from "../_lib/work-client";

export type CataloguePending =
  | { kind: "create" }
  | { kind: "edit"; definition: SkillDefinition }
  | { kind: "archive"; definition: SkillDefinition }
  | { kind: "scale" }
  | { kind: "map"; legacyKey: string }
  | { kind: "reverse"; batch: LegacySkills["batches"][number] };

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

export function SkillCatalogueDialogs({
  catalogue,
  onClose,
  onDone,
  pending,
  scale,
}: {
  catalogue: readonly SkillDefinition[];
  onClose: () => void;
  onDone: () => void;
  pending: CataloguePending | null;
  scale: readonly ScaleLevel[];
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  switch (pending.kind) {
    case "create":
      return <DefinitionDialog onClose={onClose} onDone={done} />;
    case "edit":
      return <DefinitionDialog definition={pending.definition} onClose={onClose} onDone={done} />;
    case "archive":
      return <ArchiveDialog definition={pending.definition} onClose={onClose} onDone={done} />;
    case "scale":
      return <ScaleDialog onClose={onClose} onDone={done} scale={scale} />;
    case "map":
      return (
        <MapDialog
          catalogue={catalogue}
          legacyKey={pending.legacyKey}
          onClose={onClose}
          onDone={done}
        />
      );
    case "reverse":
      return <ReverseDialog batch={pending.batch} onClose={onClose} onDone={done} />;
  }
}

function DefinitionDialog({
  definition,
  onClose,
  onDone,
}: {
  definition?: SkillDefinition;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(definition?.name ?? "");
  const [category, setCategory] = useState(definition?.category ?? "");
  const [description, setDescription] = useState(definition?.description ?? "");
  return (
    <ActionDialog
      confirmLabel={definition ? "Save changes" : "Add skill"}
      onClose={onClose}
      onSubmit={async () => {
        const built = buildDefinitionPayload({ name, category, description });
        if (!built.ok) return built.message;
        await workRequest(
          "skills",
          definition ? `/${encodeURIComponent(definition.id)}` : "",
          { method: definition ? "PATCH" : "POST", body: built.payload },
        );
        onDone();
        return null;
      }}
      title={definition ? `Edit skill: ${definition.name}` : "Add skill"}
    >
      <TextField label="Name" maxLength={MAX_DEFINITION_NAME} onChange={setName} required value={name} />
      <TextField label="Category" maxLength={60} onChange={setCategory} value={category} />
      <TextAreaField
        label="Description"
        onChange={setDescription}
        value={description}
      />
    </ActionDialog>
  );
}

function ArchiveDialog({
  definition,
  onClose,
  onDone,
}: {
  definition: SkillDefinition;
  onClose: () => void;
  onDone: () => void;
}) {
  const restoring = definition.isArchived;
  return (
    <ActionDialog
      confirmLabel={restoring ? "Restore skill" : "Archive skill"}
      onClose={onClose}
      onSubmit={async () => {
        await workRequest(
          "skills",
          `/${encodeURIComponent(definition.id)}/${restoring ? "restore" : "archive"}`,
          { method: "POST" },
        );
        onDone();
        return null;
      }}
      title={`${restoring ? "Restore" : "Archive"} skill`}
    >
      <p className="text-sm text-foreground">{definition.name}</p>
    </ActionDialog>
  );
}

const MAPS_TO_OPTIONS = SKILL_PROFICIENCIES.map((value) => ({
  value,
  label: SKILL_PROFICIENCY_LABELS[value],
}));

function ScaleDialog({
  onClose,
  onDone,
  scale,
}: {
  onClose: () => void;
  onDone: () => void;
  scale: readonly ScaleLevel[];
}) {
  const [rows, setRows] = useState(
    scale.map((l) => ({ label: l.label, mapsTo: l.mapsTo as SkillProficiency })),
  );
  const change = (index: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <ActionDialog
      confirmLabel="Save scale"
      onClose={onClose}
      onSubmit={async () => {
        const built = buildScalePayload(rows);
        if (!built.ok) return built.message;
        await workRequest("skills", "/scale", { method: "PUT", body: built.payload });
        onDone();
        return null;
      }}
      title="Proficiency scale"
    >
      {rows.map((row, index) => (
        <div className="grid gap-3 sm:grid-cols-2" key={index}>
          <TextField
            label={`Level ${index + 1} name`}
            maxLength={40}
            onChange={(label) => change(index, { label })}
            required
            value={row.label}
          />
          <SelectField
            label={`Level ${index + 1} counts as`}
            onChange={(value) => change(index, { mapsTo: value as SkillProficiency })}
            options={MAPS_TO_OPTIONS}
            value={row.mapsTo}
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={rows.length >= 10}
          onClick={() => setRows((c) => [...c, { label: "", mapsTo: "EXPERT" }])}
          size="xs"
          variant="outline"
        >
          Add level
        </Button>
        <Button
          disabled={rows.length <= 2}
          onClick={() => setRows((c) => c.slice(0, -1))}
          size="xs"
          variant="outline"
        >
          Remove last level
        </Button>
      </div>
    </ActionDialog>
  );
}

function MapDialog({
  catalogue,
  legacyKey,
  onClose,
  onDone,
}: {
  catalogue: readonly SkillDefinition[];
  legacyKey: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [skillId, setSkillId] = useState("");
  return (
    <ActionDialog
      confirmLabel="Map skill"
      onClose={onClose}
      onSubmit={async () => {
        if (!skillId) return "Choose a skill.";
        await workRequest("skills", "/legacy/map", {
          method: "POST",
          body: { legacyKey, skillId },
        });
        onDone();
        return null;
      }}
      title={`Map ${legacyKey}`}
    >
      <SelectField
        label="Catalogue skill"
        onChange={setSkillId}
        options={catalogue
          .filter((d) => !d.isArchived)
          .map((d) => ({ value: d.id, label: d.name }))}
        placeholder="Select a skill"
        required
        value={skillId}
      />
    </ActionDialog>
  );
}

function ReverseDialog({
  batch,
  onClose,
  onDone,
}: {
  batch: LegacySkills["batches"][number];
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <ActionDialog
      confirmLabel="Reverse mapping"
      onClose={onClose}
      onSubmit={async () => {
        await workRequest("skills", `/legacy/${encodeURIComponent(batch.id)}/reverse`, {
          method: "POST",
        });
        onDone();
        return null;
      }}
      title="Reverse mapping"
    >
      <p className="text-sm text-foreground">{`${batch.legacyKey} to ${batch.skillName}, ${batch.rows} rows`}</p>
    </ActionDialog>
  );
}
