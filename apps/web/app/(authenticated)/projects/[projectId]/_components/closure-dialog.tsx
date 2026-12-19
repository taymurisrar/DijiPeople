"use client";

import { useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { SelectField, TextAreaField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  personSelectOptions,
  type PersonOption,
} from "../../../work/_lib/people";
import { lifecycleRequest, projectLifecycleUrl } from "../../_lib/lifecycle-client";
import {
  WBS_STATUS_LABELS,
  buildClosePayload,
  closeBlocker,
  wbsStatusTone,
  type ClosureSummary,
  type OpenWorkChoice,
} from "../../_lib/project-lifecycle";

type CloseResult = {
  reassignedItems: number;
  cancelledItems: number;
  warnings: { openTimesheetEntries: number };
};

/**
 * Reviews a project for closing: what is still open, what happens to it (given
 * to a person or cancelled, never silently dropped), a review note, then confirm.
 * Open timesheet time is shown as a warning and never blocks.
 */
export function ClosureDialog({
  onClosed,
  onClose,
  people,
  projectId,
}: {
  onClosed: () => void;
  onClose: () => void;
  people: PersonOption[];
  projectId: string;
}) {
  const [summary, setSummary] = useState<ClosureSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState<OpenWorkChoice>("NONE");
  const [reassignTo, setReassignTo] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CloseResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    lifecycleRequest<ClosureSummary>(projectLifecycleUrl(projectId, "closure"))
      .then((data) => {
        if (!cancelled) {
          setSummary(data);
          if (data.closure?.reviewNote) setReviewNote(data.closure.reviewNote);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : "The request failed.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const openCount = summary?.openItems.count ?? 0;
  // Two steps: a review is started (and its note saved), then the project is closed.
  const reviewing = summary?.closure?.status === "IN_REVIEW";
  const blocker = closeBlocker({ openCount, reviewNote, choice, reassignTo });

  const startReview = async () => {
    setSaving(true);
    setError(null);
    try {
      await lifecycleRequest(projectLifecycleUrl(projectId, "closure/start"), {
        method: "POST",
        body: reviewNote.trim() ? { reviewNote: reviewNote.trim() } : {},
      });
      setSummary(
        await lifecycleRequest<ClosureSummary>(
          projectLifecycleUrl(projectId, "closure"),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setSaving(false);
    }
  };

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const done = await lifecycleRequest<CloseResult>(
        projectLifecycleUrl(projectId, "closure/close"),
        {
          method: "POST",
          body: buildClosePayload({ reviewNote, choice, reassignTo }),
        },
      );
      if (done.warnings.openTimesheetEntries > 0) {
        // Shown once before the dialog goes away, so it is read, not missed.
        setResult(done);
      } else {
        onClosed();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setSaving(false);
    }
  };

  if (result) {
    return (
      <Dialog
        footer={<Button onClick={onClosed}>Done</Button>}
        onClose={onClosed}
        open
        title="Project closed"
      >
        <p className="text-sm text-foreground" role="status">
          {`${result.warnings.openTimesheetEntries} timesheet entr${
            result.warnings.openTimesheetEntries === 1 ? "y" : "ies"
          } on this project are not yet approved.`}
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog
      busy={saving}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          {reviewing ? (
            <Button
              disabled={!summary || blocker !== null}
              loading={saving}
              onClick={() => void confirm()}
            >
              Close project
            </Button>
          ) : (
            <Button
              disabled={!summary}
              loading={saving}
              onClick={() => void startReview()}
            >
              Start review
            </Button>
          )}
        </>
      }
      onClose={onClose}
      open
      title={reviewing ? "Close project" : "Review project"}
    >
      <div className="grid gap-4">
        {loadError ? (
          <p className="text-sm text-danger" role="alert">
            {loadError}
          </p>
        ) : null}
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {!summary && !loadError ? (
          <div
            aria-busy="true"
            aria-label="Loading open work"
            className="h-24 animate-pulse rounded-2xl bg-surface-strong"
            role="status"
          />
        ) : null}
        {summary ? (
          <>
            <section aria-label="Open work" className="grid gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                {`Open work: ${openCount}`}
              </h3>
              {openCount > 0 ? (
                <ul className="grid max-h-48 gap-1 overflow-y-auto">
                  {summary.openItems.items.map((item) => (
                    <li
                      className="flex flex-wrap items-center gap-2 text-sm text-foreground"
                      key={item.id}
                    >
                      <span>{item.title}</span>
                      <StatusPill tone={wbsStatusTone(item.status)}>
                        {WBS_STATUS_LABELS[item.status] ?? item.status}
                      </StatusPill>
                      <span className="text-xs text-muted">
                        {item.ownerName ?? "Unassigned"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {summary.openItems.truncated ? (
                <p className="text-xs text-muted" role="status">
                  {`Showing the first ${summary.openItems.items.length} of ${openCount}.`}
                </p>
              ) : null}
            </section>
            {summary.warnings.openTimesheetEntries > 0 ? (
              <p className="text-sm text-foreground" role="status">
                <StatusPill tone="warning">
                  {`${summary.warnings.openTimesheetEntries} open timesheet entries`}
                </StatusPill>
              </p>
            ) : null}
            {reviewing && openCount > 0 ? (
              <>
                <SelectField
                  label="Open work"
                  onChange={(value) => setChoice(value as OpenWorkChoice)}
                  options={[
                    { value: "NONE", label: "Choose" },
                    { value: "REASSIGN", label: "Reassign to a person" },
                    { value: "CANCEL", label: "Cancel it" },
                  ]}
                  value={choice}
                />
                {choice === "REASSIGN" ? (
                  <SelectField
                    label="Reassign to"
                    onChange={setReassignTo}
                    options={personSelectOptions(people)}
                    required
                    value={reassignTo}
                  />
                ) : null}
              </>
            ) : null}
            <TextAreaField
              label="Review note"
              onChange={setReviewNote}
              required
              value={reviewNote}
            />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
