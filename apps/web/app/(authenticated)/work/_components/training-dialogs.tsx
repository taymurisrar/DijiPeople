"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  MultiSelectField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/components/ui/form-control";
import {
  MAX_COURSE_TITLE,
  TRAINING_CONTENT_KINDS,
  TRAINING_CONTENT_KIND_LABELS,
  buildDraftPayload,
  emptyDraftForm,
  formFromVersion,
  type DraftForm,
  type TrainingContentKind,
  type TrainingCourseSummary,
  type TrainingVersion,
} from "../_lib/training";
import { workRequest } from "../_lib/work-client";

export type Choice = { id: string; name: string };

/** The pickers a draft needs, loaded once by the page for someone who manages training. */
export type TrainingOptions = {
  roles: Choice[];
  levels: Choice[];
  teams: Choice[];
  locations: Choice[];
  skills: Choice[];
  documents: Choice[];
  scale: { rank: number; label: string }[];
};

export type TrainingPending =
  | { kind: "create" }
  | { kind: "edit"; courseId: string; version: TrainingVersion }
  | { kind: "publish"; courseId: string; version: TrainingVersion }
  | { kind: "newVersion"; courseId: string }
  | { kind: "archive"; course: TrainingCourseSummary };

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

const asOptions = (list: readonly Choice[]) =>
  list.map((c) => ({ value: c.id, label: c.name }));

export function TrainingDialogs({
  onClose,
  onDone,
  options,
  pending,
}: {
  onClose: () => void;
  onDone: (courseId?: string) => void;
  options: TrainingOptions;
  pending: TrainingPending | null;
}) {
  if (!pending) return null;
  switch (pending.kind) {
    case "create":
      return (
        <DraftDialog
          onClose={onClose}
          onDone={onDone}
          options={options}
          title="New course"
        />
      );
    case "edit":
      return (
        <DraftDialog
          courseId={pending.courseId}
          initial={formFromVersion(pending.version)}
          onClose={onClose}
          onDone={onDone}
          options={options}
          title={`Edit draft version ${pending.version.versionNumber}`}
          versionId={pending.version.id}
        />
      );
    case "publish":
      return (
        <ActionDialog
          confirmLabel="Publish version"
          onClose={onClose}
          onSubmit={async () => {
            await workRequest(
              "training-courses",
              `/${encodeURIComponent(pending.courseId)}/versions/${encodeURIComponent(pending.version.id)}/publish`,
              { method: "POST" },
            );
            onDone(pending.courseId);
            return null;
          }}
          title={`Publish version ${pending.version.versionNumber}`}
        >
          <p className="text-sm text-foreground">
            {`${pending.version.title}. Once published it cannot be changed; a revision is a new version.`}
          </p>
        </ActionDialog>
      );
    case "newVersion":
      return (
        <ActionDialog
          confirmLabel="Create draft"
          onClose={onClose}
          onSubmit={async () => {
            await workRequest(
              "training-courses",
              `/${encodeURIComponent(pending.courseId)}/versions`,
              { method: "POST" },
            );
            onDone(pending.courseId);
            return null;
          }}
          title="New version"
        >
          <p className="text-sm text-foreground">
            A draft is copied from the latest version. People already taking the current version stay on it.
          </p>
        </ActionDialog>
      );
    case "archive": {
      const restoring = pending.course.isArchived;
      return (
        <ActionDialog
          confirmLabel={restoring ? "Restore course" : "Archive course"}
          onClose={onClose}
          onSubmit={async () => {
            await workRequest(
              "training-courses",
              `/${encodeURIComponent(pending.course.id)}/${restoring ? "restore" : "archive"}`,
              { method: "POST" },
            );
            onDone(pending.course.id);
            return null;
          }}
          title={`${restoring ? "Restore" : "Archive"} course`}
        >
          <p className="text-sm text-foreground">
            {pending.course.latestVersion?.title ?? pending.course.key}
          </p>
        </ActionDialog>
      );
    }
  }
}

function DraftDialog({
  courseId,
  initial,
  onClose,
  onDone,
  options,
  title,
  versionId,
}: {
  courseId?: string;
  initial?: DraftForm;
  onClose: () => void;
  onDone: (courseId?: string) => void;
  options: TrainingOptions;
  title: string;
  versionId?: string;
}) {
  const [form, setForm] = useState<DraftForm>(initial ?? emptyDraftForm());
  const [category, setCategory] = useState("");
  const patch = (next: Partial<DraftForm>) => setForm((f) => ({ ...f, ...next }));
  const kindOptions = TRAINING_CONTENT_KINDS.map((value) => ({
    value,
    label: TRAINING_CONTENT_KIND_LABELS[value],
  }));
  const rankOptions = options.scale.map((l) => ({
    value: String(l.rank),
    label: `${l.rank}. ${l.label}`,
  }));
  return (
    <ActionDialog
      confirmLabel={versionId ? "Save draft" : "Create course"}
      onClose={onClose}
      onSubmit={async () => {
        const built = buildDraftPayload(form);
        if (!built.ok) return built.message;
        if (versionId && courseId) {
          await workRequest(
            "training-courses",
            `/${encodeURIComponent(courseId)}/versions/${encodeURIComponent(versionId)}`,
            { method: "PATCH", body: built.payload },
          );
          onDone(courseId);
        } else {
          const created = await workRequest<{ id: string }>("training-courses", "", {
            method: "POST",
            body: { ...built.payload, ...(category.trim() ? { category: category.trim() } : {}) },
          });
          onDone(created.id);
        }
        return null;
      }}
      title={title}
    >
      <TextField
        label="Title"
        maxLength={MAX_COURSE_TITLE}
        onChange={(v) => patch({ title: v })}
        required
        value={form.title}
      />
      {versionId ? null : (
        <TextField label="Category" maxLength={60} onChange={setCategory} value={category} />
      )}
      <TextAreaField label="Summary" onChange={(v) => patch({ summary: v })} value={form.summary} />
      <NumberField
        label="Duration in minutes"
        min={1}
        onChange={(v) => patch({ durationMinutes: v === null ? "" : String(v) })}
        value={form.durationMinutes ? Number(form.durationMinutes) : null}
      />

      <fieldset className="grid gap-3">
        <legend className="text-sm font-semibold text-foreground">Audience</legend>
        <MultiSelectField
          label="Roles"
          onChange={(v) => patch({ roleKeys: v })}
          options={asOptions(options.roles)}
          value={form.roleKeys}
        />
        <MultiSelectField
          label="Levels"
          onChange={(v) => patch({ levelIds: v })}
          options={asOptions(options.levels)}
          value={form.levelIds}
        />
        <MultiSelectField
          label="Teams"
          onChange={(v) => patch({ teamIds: v })}
          options={asOptions(options.teams)}
          value={form.teamIds}
        />
        <MultiSelectField
          label="Sites"
          onChange={(v) => patch({ locationIds: v })}
          options={asOptions(options.locations)}
          value={form.locationIds}
        />
      </fieldset>

      <fieldset className="grid gap-3">
        <legend className="text-sm font-semibold text-foreground">Content</legend>
        {form.content.map((item, index) => (
          <div className="grid gap-3 rounded-[16px] border border-border p-3" key={index}>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField
                label={`Item ${index + 1} type`}
                onChange={(v) =>
                  patch({
                    content: form.content.map((c, i) =>
                      i === index ? { ...c, kind: v as TrainingContentKind } : c,
                    ),
                  })
                }
                options={kindOptions}
                value={item.kind}
              />
              <TextField
                label={`Item ${index + 1} title`}
                maxLength={120}
                onChange={(v) =>
                  patch({
                    content: form.content.map((c, i) => (i === index ? { ...c, title: v } : c)),
                  })
                }
                value={item.title}
              />
            </div>
            {item.kind === "DOCUMENT" ? (
              <SelectField
                label={`Item ${index + 1} document`}
                onChange={(v) =>
                  patch({
                    content: form.content.map((c, i) => (i === index ? { ...c, documentId: v } : c)),
                  })
                }
                options={asOptions(options.documents)}
                value={item.documentId}
              />
            ) : (
              <TextField
                label={`Item ${index + 1} address`}
                maxLength={500}
                onChange={(v) =>
                  patch({
                    content: form.content.map((c, i) => (i === index ? { ...c, url: v } : c)),
                  })
                }
                value={item.url}
              />
            )}
            <div>
              <Button
                onClick={() => patch({ content: form.content.filter((_, i) => i !== index) })}
                size="xs"
                variant="outline"
              >
                {`Remove item ${index + 1}`}
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button
            onClick={() =>
              patch({
                content: [
                  ...form.content,
                  { kind: "DOCUMENT", title: "", documentId: "", url: "" },
                ],
              })
            }
            size="xs"
            variant="outline"
          >
            Add content item
          </Button>
        </div>
      </fieldset>

      <fieldset className="grid gap-3">
        <legend className="text-sm font-semibold text-foreground">Skills it teaches</legend>
        {form.skillOutcomes.map((outcome, index) => (
          <div className="grid gap-3 sm:grid-cols-2" key={index}>
            <SelectField
              label={`Skill ${index + 1}`}
              onChange={(v) =>
                patch({
                  skillOutcomes: form.skillOutcomes.map((s, i) =>
                    i === index ? { ...s, skillId: v } : s,
                  ),
                })
              }
              options={asOptions(options.skills)}
              value={outcome.skillId}
            />
            <SelectField
              label={`Skill ${index + 1} level`}
              onChange={(v) =>
                patch({
                  skillOutcomes: form.skillOutcomes.map((s, i) =>
                    i === index ? { ...s, targetRank: v } : s,
                  ),
                })
              }
              options={rankOptions}
              value={outcome.targetRank}
            />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              patch({ skillOutcomes: [...form.skillOutcomes, { skillId: "", targetRank: "" }] })
            }
            size="xs"
            variant="outline"
          >
            Add skill
          </Button>
          {form.skillOutcomes.length ? (
            <Button
              onClick={() => patch({ skillOutcomes: form.skillOutcomes.slice(0, -1) })}
              size="xs"
              variant="outline"
            >
              Remove last skill
            </Button>
          ) : null}
        </div>
      </fieldset>
    </ActionDialog>
  );
}
