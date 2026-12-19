---
ID: BUG-4785
aliases: [BUG-4785]
Title: Utilization page: a slow default-period load overwrote the period the person chose
Status: OPEN
Severity: MEDIUM
Priority: P2
Type: BUG
Source: QA_RUN
DetectedDate: 2026-12-18
DetectedInSha: 14dd7a1a
AffectedModules: [apps/web/app/(authenticated)/work]
OwnerAgent: architect
ArchitectDisposition: TRIAGE_REQUIRED
QAReport: 
RegressionId: 
RelatedBacklogItem:
RelatedDecision:
RelatedImplementation:
CreatedAt: 2026-12-18
UpdatedAt: 2026-12-18
ResolvedAt:
---

# BUG-4785 — Utilization page: a slow default-period load overwrote the period the person chose

## Summary

The utilization page loads a default period on mount. A person who chose dates and pressed Show utilization before that first response arrived could have the default-period response land last and replace both the table and the period the sources dialog opens for.

## Expected Behavior

The table and the sources dialog always reflect the period the person last asked for.

## Actual Behavior

Intermittently the sources dialog showed Recognised 0m for a person whose table row showed 6h, because it fetched sources for the default period.

## Reproduction

1. Open /work/utilization on a cold server.
2. Fill Period start/end and press Show utilization before the first load returns.
3. Open Sources for a person: figures are for the default period.

## Evidence

Flow W run on the isolated stack (API 4160 / web 3160), 2026-12-18: test "a manager sees the team" failed with group Recognised = "Recognised0m" while the API returned 360.

## Root Cause

`load()` in utilization-manager.tsx had no ordering guard: whichever of two concurrent requests resolved last wrote `data` and `loadedQuery`.

## Impact

Wrong period in an evidence drill-through; also the cause of ITEM-0257 flakiness in Flow W.

## Affected Areas

apps/web/app/(authenticated)/work/_components/utilization-manager.tsx

## Proposed Resolution

Only the newest request may write state (request-id ref).

## Acceptance Criteria

A response for an older request never replaces the table or loadedQuery.

## Regression Coverage

The test that must fail without the fix, and its `REG-nnn` entry once it exists.

## Dependencies

Other records, decisions or infrastructure this waits on.

## Related Items

Wikilinks to related bugs, items, modules and decisions — for the Obsidian graph.

## Resolution

What was actually changed, with the commit or branch. Filled at fix time.

## QA Retest

Which QA run verified the fix, and the scenario ids.

## History

- 2026-12-18 — created from qa run at `14dd7a1a`.
