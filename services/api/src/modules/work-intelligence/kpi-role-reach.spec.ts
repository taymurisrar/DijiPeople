import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { KpiDefinitionsController } from './kpi-definitions.controller';

/*
 * DP-MASTER WP-31.S1. Who reaches KPI definitions, proven on the nine shipped system roles
 * through the guard's own decision function. Every role reads the published, non-financial
 * definitions (the service narrows the rest); authoring, publishing, checking and previewing
 * formulas is HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('KPI definitions role reach', () => {
  it('covers the nine system roles', () => {
    expect(ALL_ROLES).toHaveLength(9);
  });

  it.each(['list', 'get'])('%s is reachable by every role', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, KpiDefinitionsController, h),
      }).toEqual({ role, ok: true });
    }
  });

  it.each([
    'metrics',
    'check',
    'create',
    'update',
    'startDraft',
    'saveDraft',
    'discardDraft',
    'publish',
    'preview',
    'archive',
    'restore',
  ])('%s is for KPI managers only', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, KpiDefinitionsController, h),
      }).toEqual({ role, ok: MANAGERS.includes(role) });
    }
  });
});
