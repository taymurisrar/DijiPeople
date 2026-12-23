import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { KpiAssignmentsController } from './kpi-assignments.controller';

/*
 * DP-MASTER WP-31.S2. Who reaches KPI assignment, proven on the nine shipped system roles
 * through the guard's own decision function. Every role lists assignments (the service narrows
 * everyone without kpi.assign to their own non-financial ones); putting KPIs on a scorecard
 * is HR and the administrators; eligibility rules are the KPI managers.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const ASSIGNERS = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
];

describe('KPI assignment role reach', () => {
  it('covers the nine system roles', () => {
    expect(ALL_ROLES).toHaveLength(9);
  });

  it('list is reachable by every role', () => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, KpiAssignmentsController, 'list'),
      }).toEqual({ role, ok: true });
    }
  });

  it.each(['save', 'bulk', 'end', 'getEligibility', 'setEligibility'])(
    '%s is for KPI assigners and managers only',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, KpiAssignmentsController, h),
        }).toEqual({ role, ok: ASSIGNERS.includes(role) });
      }
    },
  );
});
