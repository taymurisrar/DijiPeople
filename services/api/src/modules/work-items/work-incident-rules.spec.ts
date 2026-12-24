import {
  canTransitionAction,
  incidentCloseBlockers,
  isActionOverdue,
  isSelfVerification,
  managerMayVoid,
  startOfUtcDay,
} from './work-incident-rules';

describe('corrective action lifecycle', () => {
  it('walks OPEN -> COMPLETED -> VERIFIED -> CLOSED and no shortcut', () => {
    expect(canTransitionAction('OPEN', 'COMPLETED')).toBe(true);
    expect(canTransitionAction('COMPLETED', 'VERIFIED')).toBe(true);
    expect(canTransitionAction('VERIFIED', 'CLOSED')).toBe(true);
    expect(canTransitionAction('OPEN', 'VERIFIED')).toBe(false);
    expect(canTransitionAction('OPEN', 'CLOSED')).toBe(false);
    expect(canTransitionAction('COMPLETED', 'CLOSED')).toBe(false);
  });

  it('lets a closed action leave only through an (audited) reopen, and a cancelled one never', () => {
    expect(canTransitionAction('CLOSED', 'OPEN')).toBe(true);
    expect(canTransitionAction('CLOSED', 'CANCELLED')).toBe(false);
    expect(canTransitionAction('CANCELLED', 'OPEN')).toBe(false);
  });
});

describe('overdue', () => {
  const due = new Date('2026-12-20T00:00:00.000Z');
  it('is not overdue on the due day itself, even late in the day', () => {
    expect(isActionOverdue('OPEN', due, new Date('2026-12-20T23:59:00Z'))).toBe(
      false,
    );
  });
  it('is overdue from the first instant of the next day', () => {
    expect(isActionOverdue('OPEN', due, new Date('2026-12-21T00:00:00Z'))).toBe(
      true,
    );
  });
  it('is never overdue once the owner has completed it', () => {
    const late = new Date('2027-01-31T00:00:00Z');
    for (const s of ['COMPLETED', 'VERIFIED', 'CLOSED', 'CANCELLED'] as const) {
      expect(isActionOverdue(s, due, late)).toBe(false);
    }
  });
  it('truncates to the UTC day', () => {
    expect(startOfUtcDay(new Date('2026-12-20T17:45:10Z')).toISOString()).toBe(
      '2026-12-20T00:00:00.000Z',
    );
  });
});

describe('closing an incident', () => {
  it('names every blocker at once', () => {
    expect(
      incidentCloseBlockers({
        hasFindings: false,
        hasRootCause: false,
        actionStatuses: ['OPEN', 'VERIFIED'],
      }),
    ).toEqual([
      'FINDINGS_MISSING',
      'ROOT_CAUSE_MISSING',
      'ACTIONS_NOT_CLOSED',
      'NO_CLOSED_ACTION_OR_JUSTIFICATION',
    ]);
  });
  it('closes with one closed action and cancelled ones ignored', () => {
    expect(
      incidentCloseBlockers({
        hasFindings: true,
        hasRootCause: true,
        actionStatuses: ['CLOSED', 'CANCELLED'],
      }),
    ).toEqual([]);
  });
  it('needs a justification when no action was raised, and rejects a blank one', () => {
    const base = { hasFindings: true, hasRootCause: true, actionStatuses: [] };
    expect(incidentCloseBlockers(base)).toEqual([
      'NO_CLOSED_ACTION_OR_JUSTIFICATION',
    ]);
    expect(
      incidentCloseBlockers({ ...base, noActionJustification: '   ' }),
    ).toEqual(['NO_CLOSED_ACTION_OR_JUSTIFICATION']);
    expect(
      incidentCloseBlockers({
        ...base,
        noActionJustification: 'Spill cleaned, no systemic cause.',
      }),
    ).toEqual([]);
  });
  it('a cancelled-only set still needs a justification', () => {
    expect(
      incidentCloseBlockers({
        hasFindings: true,
        hasRootCause: true,
        actionStatuses: ['CANCELLED'],
      }),
    ).toEqual(['NO_CLOSED_ACTION_OR_JUSTIFICATION']);
  });
});

describe('suppression protections', () => {
  it('lets a manager void only an uninvestigated LOW or MEDIUM report', () => {
    expect(managerMayVoid('REPORTED', 'LOW')).toBe(true);
    expect(managerMayVoid('REPORTED', 'MEDIUM')).toBe(true);
    expect(managerMayVoid('REPORTED', 'HIGH')).toBe(false);
    expect(managerMayVoid('REPORTED', 'CRITICAL')).toBe(false);
    expect(managerMayVoid('INVESTIGATING', 'LOW')).toBe(false);
    expect(managerMayVoid('CLOSED', 'LOW')).toBe(false);
  });
  it('treats the owner or the completer as unable to verify', () => {
    expect(isSelfVerification('u1', 'u1', 'u1')).toBe(true);
    expect(isSelfVerification('u1', 'u2', 'u2')).toBe(true);
    expect(isSelfVerification('u1', 'u1', 'u3')).toBe(false);
    expect(isSelfVerification(null, null, 'u3')).toBe(false);
  });
});
