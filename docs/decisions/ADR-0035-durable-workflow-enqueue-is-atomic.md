---
ID: ADR-0035
aliases: [ADR-0035]
Title: Durable workflow enqueue is atomic with the domain transaction
Status: ACCEPTED
CreatedAt: 2026-12-20
UpdatedAt: 2026-12-20
---
# ADR-0035 - Durable workflow enqueue is atomic with the domain transaction

## Status

Accepted - 2026-12-20. Owner decision in the DP-MASTER session (WP-03.S6).

## Context

With `WORKFLOW_EXECUTION_MODE=durable`, a producer used to commit its business change and then
enqueue the workflow event, so a crash between the two lost the event. WP-03.S6 (partial)
moved leave, loan submit, claim reject and the recruitment stage move to write the event in
their own transaction and left the question of what a failed enqueue should do open.
Recruitment had been written best-effort by WP-04.S1 (a delivery problem must never undo or
block the stage move).

## Decision

1. The workflow event is written in the producer's own transaction. A failure to write it
   rolls the business change back: record, approval state and audit are unchanged.
2. A failure after commit (outbox worker, workflow run, send) never rolls anything back; the
   event is durable and retried or surfaced in the failure queue.
3. This applies to every producer, recruitment included, and supersedes the WP-04.S1
   best-effort behaviour for workflow events only. In-app and email notification rows stay
   best-effort after commit.
4. Inline mode (the default) is unchanged. A transition without a stable id is not enqueued
   under an invented identity.
5. Workflow event codes and action types are named once, in
   `services/api/src/modules/workflows/workflow-registry.ts`. `enqueueWorkflowEventInTransaction`
   accepts only events registered as WIRED (compile-time). PENDING events name the reason they
   are still raised after commit. `workflow-registry.spec.ts` ties the registry to the source.

## Consequences

- A transient outbox failure now fails the user's request in durable mode instead of silently
  dropping the event; the retry is safe because the transition id is stable.
- Converted since: attendance corrections, timesheets (returned, submitted, rejected, reopened, payroll exported), onboarding task assignment and employee document upload. Five events stay PENDING in the registry, each with a concrete reason (sweeps with no domain write, or no stable transaction seam).
