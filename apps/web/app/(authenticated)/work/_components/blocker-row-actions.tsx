"use client";

import { Button } from "@/app/components/ui/button";
import {
  blockerName,
  canEscalate,
  isOpenBlocker,
  type WorkBlocker,
} from "../_lib/blockers";
import type { BlockerPending } from "./blocker-dialogs";

/**
 * The actions on one blocker. Closed blockers have none: they stay in history.
 * "Set cause" is a reviewer's judgement and the API refuses it for the person
 * the blocker waits on and for people doing the delayed work, so once it has
 * said no for a blocker the control is not offered again for it.
 */
export function BlockerRowActions({
  blocker,
  canWrite,
  causeRefused,
  disabled,
  onAction,
}: {
  blocker: WorkBlocker;
  canWrite: boolean;
  causeRefused: boolean;
  disabled?: boolean;
  onAction: (pending: BlockerPending) => void;
}) {
  const name = blockerName(blocker);
  const links = (
    <Button
      aria-label={`Linked decisions and actions: ${name}`}
      disabled={disabled}
      onClick={() => onAction({ kind: "links", blocker })}
      size="xs"
      variant="outline"
    >
      Decisions and actions
    </Button>
  );
  // A closed blocker keeps its history, and so keeps its linked decisions.
  if (!canWrite || !isOpenBlocker(blocker)) return links;

  return (
    <>
      {links}
      <Button
        aria-label={`Assign owner: ${name}`}
        disabled={disabled}
        onClick={() => onAction({ kind: "assign", blocker })}
        size="xs"
        variant="outline"
      >
        Assign owner
      </Button>
      <Button
        aria-label={`Route blocker: ${name}`}
        disabled={disabled}
        onClick={() => onAction({ kind: "route", blocker })}
        size="xs"
        variant="outline"
      >
        Route
      </Button>
      {canEscalate(blocker) ? (
        <Button
          aria-label={`Escalate blocker: ${name}`}
          disabled={disabled}
          onClick={() => onAction({ kind: "escalate", blocker })}
          size="xs"
          variant="outline"
        >
          Escalate
        </Button>
      ) : null}
      {causeRefused ? null : (
        <Button
          aria-label={`Set cause: ${name}`}
          disabled={disabled}
          onClick={() => onAction({ kind: "cause", blocker })}
          size="xs"
          variant="outline"
        >
          Set cause
        </Button>
      )}
      <Button
        aria-label={`Resolve blocker: ${name}`}
        disabled={disabled}
        onClick={() => onAction({ kind: "resolve", blocker })}
        size="xs"
        variant="primary"
      >
        Resolve
      </Button>
      <Button
        aria-label={`Cancel blocker: ${name}`}
        disabled={disabled}
        onClick={() => onAction({ kind: "cancel", blocker })}
        size="xs"
        variant="danger-soft"
      >
        Cancel
      </Button>
    </>
  );
}
