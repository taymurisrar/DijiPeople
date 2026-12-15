import { SecurityAccessLevel } from '@prisma/client';
import {
  DAY_MS,
  STALE_EVIDENCE_DAYS,
  ageBands,
  allowedRoles,
  basisExplanation,
  defaultRole,
  utilizationStanding,
  type EvidenceFacts,
} from './dashboard-tiles';

const now = new Date('2026-12-15T12:00:00.000Z');
const fresh = new Date(now.getTime() - 1 * DAY_MS);

function facts(over: Partial<EvidenceFacts> = {}): EvidenceFacts {
  return {
    people: 4,
    capacityMinutes: 4000,
    recognisedMinutes: 3000,
    unscheduled: 0,
    truncated: false,
    latestEvidenceAt: fresh,
    now,
    ...over,
  };
}

describe('role views by reach', () => {
  it('offers every role the reach allows, highest first', () => {
    expect(allowedRoles(SecurityAccessLevel.TENANT)).toEqual([
      'EXECUTIVE',
      'MANAGER',
      'EMPLOYEE',
    ]);
    for (const level of [
      SecurityAccessLevel.TEAM,
      SecurityAccessLevel.BUSINESS_UNIT,
      SecurityAccessLevel.ORGANIZATION,
    ]) {
      expect(allowedRoles(level)).toEqual(['MANAGER', 'EMPLOYEE']);
    }
    for (const level of [
      SecurityAccessLevel.SELF,
      SecurityAccessLevel.USER,
      SecurityAccessLevel.NONE,
      null,
      undefined,
    ]) {
      expect(allowedRoles(level)).toEqual(['EMPLOYEE']);
    }
  });

  it('defaults to the highest allowed view', () => {
    expect(defaultRole(allowedRoles(SecurityAccessLevel.TENANT))).toBe(
      'EXECUTIVE',
    );
    expect(defaultRole(allowedRoles(SecurityAccessLevel.TEAM))).toBe('MANAGER');
    expect(defaultRole(allowedRoles(SecurityAccessLevel.SELF))).toBe(
      'EMPLOYEE',
    );
  });
});

describe('utilization standing', () => {
  it('is OK with a value when the evidence is current and complete', () => {
    expect(utilizationStanding(facts())).toEqual({ state: 'OK', value: 75 });
  });

  it('is UNAVAILABLE, never zero, when nobody is in reach or there is no capacity', () => {
    const nobody = utilizationStanding(facts({ people: 0 }));
    expect(nobody.state).toBe('UNAVAILABLE');
    expect(nobody.value).toBeNull();
    expect(nobody.reason).toMatch(/no people/i);
    const noCapacity = utilizationStanding(facts({ capacityMinutes: 0 }));
    expect(noCapacity.state).toBe('UNAVAILABLE');
    expect(noCapacity.value).toBeNull();
    expect(noCapacity.reason).toMatch(/no scheduled capacity/i);
  });

  it('is STALE when the newest evidence is older than the threshold, or absent', () => {
    const edge = new Date(now.getTime() - STALE_EVIDENCE_DAYS * DAY_MS);
    // Exactly at the threshold is still current; one millisecond older is stale.
    expect(utilizationStanding(facts({ latestEvidenceAt: edge })).state).toBe(
      'OK',
    );
    const old = new Date(edge.getTime() - 1);
    const stale = utilizationStanding(facts({ latestEvidenceAt: old }));
    expect(stale.state).toBe('STALE');
    expect(stale.value).toBe(75);
    expect(stale.reason).toMatch(/older than 7 days/);
    const none = utilizationStanding(facts({ latestEvidenceAt: null }));
    expect(none.state).toBe('STALE');
    expect(none.reason).toMatch(/no recognised evidence/i);
  });

  it('is PARTIAL when some people have no schedule or the report is cut short', () => {
    const partial = utilizationStanding(facts({ unscheduled: 1 }));
    expect(partial.state).toBe('PARTIAL');
    expect(partial.reason).toBe(
      '1 of 4 people have no schedule or an assumed one.',
    );
    expect(utilizationStanding(facts({ truncated: true })).state).toBe(
      'PARTIAL',
    );
    expect(
      utilizationStanding(facts({ people: 1, unscheduled: 1 })).reason,
    ).toBe('1 of 1 person has no schedule or an assumed one.');
  });

  it('reports STALE ahead of PARTIAL and keeps both reasons', () => {
    const both = utilizationStanding(
      facts({ latestEvidenceAt: null, unscheduled: 2 }),
    );
    expect(both.state).toBe('STALE');
    expect(both.reason).toMatch(/no recognised evidence/i);
    expect(both.reason).toMatch(/2 of 4/);
  });

  it('can exceed 100 percent: overtime is not capped', () => {
    expect(utilizationStanding(facts({ recognisedMinutes: 5000 })).value).toBe(
      125,
    );
  });
});

describe('age bands', () => {
  it('partition the backlog at explicit instants a list filter can reproduce', () => {
    const [recent, middle, old] = ageBands(now);
    const sevenDays = new Date(now.getTime() - 7 * DAY_MS).toISOString();
    const thirtyDays = new Date(now.getTime() - 30 * DAY_MS).toISOString();
    expect(recent.filter).toEqual({ createdAfter: sevenDays });
    expect(middle.filter).toEqual({
      createdAfter: thirtyDays,
      createdBefore: sevenDays,
    });
    expect(old.filter).toEqual({ createdBefore: thirtyDays });
  });
});

describe('basis explanations', () => {
  it('states how each basis of capacity was decided, without a figure', () => {
    expect(basisExplanation('SCHEDULE')).toMatch(/your own schedule/);
    expect(basisExplanation('PARTLY_ASSUMED')).toMatch(/assumed/);
    expect(basisExplanation('NO_SCHEDULE')).toMatch(
      /standard Monday to Friday/,
    );
    for (const basis of [
      'SCHEDULE',
      'PARTLY_ASSUMED',
      'NO_SCHEDULE',
    ] as const) {
      expect(basisExplanation(basis)).not.toMatch(/\d/);
    }
  });
});
