"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  MultiSelectField,
  NumberField,
  TextField,
} from "@/app/components/ui/form-control";
import { lifecycleRequest } from "../../_lib/lifecycle-client";
import {
  buildCreateTemplatePayload,
  buildUpdateTemplatePayload,
  draftFromDefinition,
  emptyDraft,
  emptyPhase,
  emptyTask,
  flatTasks,
  keyFromName,
  removePhase,
  removeTask,
  validateDraft,
  type ProjectTemplate,
  type TemplateDraft,
  type TemplatePhaseDraft,
  type TemplateTaskDraft,
} from "../../_lib/project-lifecycle";

/**
 * A structured editor for a template: named phases, their tasks, an estimate per
 * task and which tasks each one waits for. There is no raw definition to type.
 */
export function TemplateEditorDialog({
  existing,
  onClose,
  onSaved,
}: {
  existing: ProjectTemplate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [key, setKey] = useState(existing?.key ?? "");
  const [draft, setDraft] = useState<TemplateDraft>(() =>
    existing ? draftFromDefinition(existing.definition) : emptyDraft(),
  );
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const patchPhase = (uid: string, patch: Partial<TemplatePhaseDraft>) =>
    setDraft((d) => ({
      phases: d.phases.map((p) => (p.uid === uid ? { ...p, ...patch } : p)),
    }));
  const patchTask = (uid: string, patch: Partial<TemplateTaskDraft>) =>
    setDraft((d) => ({
      phases: d.phases.map((p) => ({
        ...p,
        tasks: p.tasks.map((t) => (t.uid === uid ? { ...t, ...patch } : t)),
      })),
    }));

  const everyTask = flatTasks(draft);
  const labelOf = (task: TemplateTaskDraft) => {
    const phaseIndex = draft.phases.findIndex((p) =>
      p.tasks.some((t) => t.uid === task.uid),
    );
    return `${draft.phases[phaseIndex]?.name.trim() || `Phase ${phaseIndex + 1}`}: ${
      task.title.trim() || "Untitled task"
    }`;
  };

  const save = async () => {
    const found = [
      ...(name.trim() ? [] : ["Enter a name."]),
      ...(existing || key.trim() ? [] : ["Enter a key."]),
      ...validateDraft(draft),
    ];
    setProblems(found);
    if (found.length) return;
    setSaving(true);
    try {
      if (existing) {
        await lifecycleRequest(`/api/project-templates/${existing.id}`, {
          method: "PATCH",
          body: buildUpdateTemplatePayload({ name, draft }),
        });
      } else {
        await lifecycleRequest("/api/project-templates", {
          method: "POST",
          body: buildCreateTemplatePayload({ key, name, draft }),
        });
      }
      onSaved();
    } catch (e) {
      setProblems([e instanceof Error ? e.message : "The request failed."]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      busy={saving}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            {existing ? "Save template" : "Create template"}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit template" : "New template"}
    >
      <div className="grid gap-4">
        {problems.length ? (
          <ul className="grid gap-1 text-sm text-danger" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <TextField
          label="Name"
          maxLength={200}
          onChange={(value) => {
            setName(value);
            if (!existing) setKey(keyFromName(value));
          }}
          required
          value={name}
        />
        {existing ? null : (
          <TextField label="Key" maxLength={64} onChange={setKey} required value={key} />
        )}

        {draft.phases.map((phase, p) => (
          <fieldset
            className="grid gap-3 rounded-2xl border border-border p-4"
            key={phase.uid}
          >
            <legend className="px-2 text-sm font-semibold text-foreground">{`Phase ${p + 1}`}</legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
              <TextField
                label="Phase name"
                maxLength={200}
                onChange={(value) => patchPhase(phase.uid, { name: value })}
                required
                value={phase.name}
              />
              <NumberField
                label="Due after (days)"
                min={0}
                onChange={(value) => patchPhase(phase.uid, { offsetDays: value })}
                value={phase.offsetDays}
              />
              <Button
                aria-label={`Remove phase ${p + 1}`}
                disabled={draft.phases.length === 1}
                leftIcon={<Trash2 className="h-4 w-4" />}
                onClick={() => setDraft((d) => removePhase(d, phase.uid))}
                size="xs"
                variant="outline"
              >
                Remove
              </Button>
            </div>
            {phase.tasks.map((task, t) => (
              <div
                className="grid gap-3 rounded-xl border border-border bg-surface p-3"
                key={task.uid}
              >
                <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
                  <TextField
                    label={`Task ${t + 1} title`}
                    maxLength={200}
                    onChange={(value) => patchTask(task.uid, { title: value })}
                    required
                    value={task.title}
                  />
                  <NumberField
                    label="Estimate (minutes)"
                    min={1}
                    onChange={(value) => patchTask(task.uid, { estimateMinutes: value })}
                    value={task.estimateMinutes}
                  />
                  <Button
                    aria-label={`Remove task ${t + 1} of phase ${p + 1}`}
                    leftIcon={<Trash2 className="h-4 w-4" />}
                    onClick={() => setDraft((d) => removeTask(d, task.uid))}
                    size="xs"
                    variant="outline"
                  >
                    Remove
                  </Button>
                </div>
                {everyTask.length > 1 ? (
                  <MultiSelectField
                    label="Waits for"
                    onChange={(value) => patchTask(task.uid, { dependsOn: value })}
                    options={everyTask
                      .filter((other) => other.uid !== task.uid)
                      .map((other) => ({ value: other.uid, label: labelOf(other) }))}
                    value={task.dependsOn}
                  />
                ) : null}
              </div>
            ))}
            <div>
              <Button
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() =>
                  patchPhase(phase.uid, { tasks: [...phase.tasks, emptyTask()] })
                }
                size="xs"
                variant="outline"
              >
                Add task
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() =>
              setDraft((d) => ({ phases: [...d.phases, emptyPhase()] }))
            }
            variant="secondary"
          >
            Add phase
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
