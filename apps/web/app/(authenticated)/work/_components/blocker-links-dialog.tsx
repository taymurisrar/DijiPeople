"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextAreaField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDate } from "@/lib/formatting-context";
import {
  actionStatusLabel,
  actionStatusTone,
  buildResolveByDecisionPayload,
  decisionStatusLabel,
  decisionStatusTone,
  notVisibleLabel,
  openActionsLabel,
  resolvingDecisions,
  type BlockerLinks,
  type LinkedAction,
  type LinkedDecision,
} from "../_lib/blocker-accountability";
import {
  blockerStatusLabel,
  blockerStatusTone,
  isOpenBlocker,
  type WorkBlocker,
} from "../_lib/blockers";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

const NO_DECISION = "";

function ActionRow({ action }: { action: LinkedAction }) {
  const formattingContext = useFormattingContext();
  return (
    <li className="grid gap-1 rounded-xl border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">{action.title}</span>
        <StatusPill tone={actionStatusTone(action.status, action.overdue)}>
          {action.overdue
            ? `${actionStatusLabel(action.status)}, overdue`
            : actionStatusLabel(action.status)}
        </StatusPill>
      </div>
      <p className="text-xs text-muted">
        {`Owner: ${action.ownerName ?? "No owner"}`}
        {` | Due: ${action.dueAt ? formatDate(action.dueAt, formattingContext) : "No due date"}`}
      </p>
    </li>
  );
}

function DecisionCard({ decision }: { decision: LinkedDecision }) {
  const formattingContext = useFormattingContext();
  return (
    <li className="grid gap-3 rounded-[20px] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">{decision.title}</h4>
        <StatusPill tone={decisionStatusTone(decision.status)}>
          {decisionStatusLabel(decision.status)}
        </StatusPill>
      </div>
      <p className="text-sm text-foreground">{decision.decision}</p>
      <p className="text-xs text-muted">
        {`Owner: ${decision.ownerName ?? "No owner"} | Decided: ${formatDate(decision.decidedAt, formattingContext)}`}
      </p>
      <p className="text-xs font-medium text-foreground">{openActionsLabel(decision)}</p>
      {decision.actions.length ? (
        <ul aria-label={`Actions from ${decision.title}`} className="grid gap-2">
          {decision.actions.map((action) => (
            <ActionRow action={action} key={action.workItemId} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * A blocker's detail panel: the decisions recorded against it and the actions that
 * came out of them, as far as the viewer may see, with what is hidden counted and
 * not named. Resolving by a decision is offered only for a decided one linked to
 * THIS blocker; whether its actions are all done is the API's to say, and its
 * refusal is shown on the decision field.
 */
export function BlockerLinksDialog({
  blocker,
  canWrite,
  onClose,
  onDone,
}: {
  blocker: WorkBlocker;
  canWrite: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [links, setLinks] = useState<BlockerLinks | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decisionId, setDecisionId] = useState(NO_DECISION);
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setLinks(
        await workRequest<BlockerLinks>("work-blockers", `/${blocker.id}/links`),
      );
    } catch (e) {
      setLinks(null);
      setLoadError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [blocker.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const deciders = resolvingDecisions(links);
  const canResolve = canWrite && isOpenBlocker(blocker);

  const resolve = async () => {
    setBusy(true);
    setDecisionError(undefined);
    setFormError(null);
    try {
      const built = buildResolveByDecisionPayload({ resolution, decisionId });
      if (!built.ok) {
        setFormError(built.message);
        return;
      }
      await workRequest("work-blockers", `/${blocker.id}/resolve`, {
        method: "POST",
        body: built.body,
      });
      onDone();
    } catch (e) {
      const message = e instanceof Error ? e.message : "The request failed.";
      // A refusal about the decision belongs on the decision field.
      if (decisionId) setDecisionError(message);
      else setFormError(message);
      // The decision's actions may have moved since this panel loaded.
      void load();
    } finally {
      setBusy(false);
    }
  };

  const hiddenDecisions = links ? notVisibleLabel(links.hiddenDecisions, "decision") : null;
  const hiddenActions = links ? notVisibleLabel(links.hiddenActions, "action") : null;

  return (
    <Dialog
      busy={busy}
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title="Linked decisions and actions"
    >
      <div className="grid gap-4">
        <div className="grid gap-1">
          <p className="text-sm font-medium text-foreground">{blocker.reason}</p>
          <div>
            <StatusPill tone={blockerStatusTone(blocker.status)}>
              {blockerStatusLabel(blocker.status)}
            </StatusPill>
          </div>
        </div>

        {loadError ? (
          <div className="grid gap-3" role="alert">
            <p className="text-sm text-danger">{loadError}</p>
            <div>
              <Button onClick={() => void load()} variant="secondary">
                Retry
              </Button>
            </div>
          </div>
        ) : null}

        {loading && !links ? (
          <div
            aria-busy="true"
            aria-label="Loading linked decisions"
            className="h-24 animate-pulse rounded-[20px] bg-surface-strong"
            role="status"
          />
        ) : null}

        {links ? (
          <div aria-busy={loading} className="grid gap-3">
            {links.decisions.length ? (
              <ul aria-label="Linked decisions" className="grid gap-3">
                {links.decisions.map((decision) => (
                  <DecisionCard decision={decision} key={decision.id} />
                ))}
              </ul>
            ) : (
              <EmptyState
                description="No decision you can see is recorded against this blocker."
                title="No decisions to show"
              />
            )}
            {hiddenDecisions || hiddenActions ? (
              <p className="text-sm text-muted" role="status">
                {[hiddenDecisions, hiddenActions].filter(Boolean).join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}

        {canResolve && links ? (
          <form
            className="grid gap-3 border-t border-border pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              void resolve();
            }}
          >
            <SelectField
              error={decisionError}
              label="Resolved by decision"
              onChange={(value) => {
                setDecisionId(value);
                setDecisionError(undefined);
              }}
              options={[
                { value: NO_DECISION, label: "No decision" },
                ...deciders.map((d) => ({ value: d.id, label: d.title })),
              ]}
              value={decisionId}
            />
            <TextAreaField
              label="Resolution"
              onChange={setResolution}
              required
              rows={3}
              value={resolution}
            />
            {formError ? (
              <p className="text-sm text-danger" role="alert">
                {formError}
              </p>
            ) : null}
            <div>
              <Button loading={busy} type="submit">
                Resolve blocker
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </Dialog>
  );
}
