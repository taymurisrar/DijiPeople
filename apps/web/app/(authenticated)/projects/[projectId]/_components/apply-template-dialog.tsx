"use client";

import { useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { DateField, SelectField } from "@/app/components/ui/form-control";
import {
  personSelectOptions,
  type PersonOption,
} from "../../../work/_lib/people";
import { lifecycleRequest, projectLifecycleUrl } from "../../_lib/lifecycle-client";
import {
  buildApplyPayload,
  newRunKey,
  type ProjectTemplate,
} from "../../_lib/project-lifecycle";

/** Creates a project's phases and tasks from a template, once per opening. */
export function ApplyTemplateDialog({
  onApplied,
  onClose,
  people,
  projectId,
}: {
  onApplied: () => void;
  onClose: () => void;
  people: PersonOption[];
  projectId: string;
}) {
  const [templates, setTemplates] = useState<ProjectTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [ownerId, setOwnerId] = useState("");
  // One key for this opening: pressing the button twice cannot apply twice.
  const [runKey] = useState(newRunKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    lifecycleRequest<{ items: ProjectTemplate[] }>("/api/project-templates")
      .then((page) => {
        if (!cancelled) setTemplates(page.items);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setTemplates([]);
          setError(e instanceof Error ? e.message : "The request failed.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const apply = async () => {
    if (!templateId) {
      setError("Choose a template.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await lifecycleRequest(projectLifecycleUrl(projectId, "apply-template"), {
        method: "POST",
        body: buildApplyPayload({
          templateId,
          runKey,
          startDate,
          ownerEmployeeId: ownerId,
        }),
      });
      onApplied();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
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
          <Button loading={saving} onClick={() => void apply()}>
            Create from template
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Create from template"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {templates === null ? (
          <div
            aria-busy="true"
            aria-label="Loading templates"
            className="h-16 animate-pulse rounded-2xl bg-surface-strong"
            role="status"
          />
        ) : (
          <SelectField
            label="Template"
            onChange={setTemplateId}
            options={templates.map((t) => ({ value: t.id, label: t.name }))}
            required
            value={templateId}
          />
        )}
        <DateField label="Start date" onChange={setStartDate} value={startDate} />
        <SelectField
          label="Owner"
          onChange={setOwnerId}
          options={[{ value: "", label: "Unassigned" }, ...personSelectOptions(people)]}
          value={ownerId}
        />
      </div>
    </Dialog>
  );
}
