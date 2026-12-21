import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { DevelopmentController } from './development.controller';

/*
 * DP-MASTER WP-12.S8. Who reaches development plans and opportunities, proven on the nine
 * shipped system roles through the guard's own decision function. Every role reads and submits
 * its own (the service narrows reading to the caller's reach and decides who may review);
 * publishing and closing opportunities is HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('development role reach', () => {
  it.each([
    'listPlans',
    'getPlan',
    'createPlan',
    'updatePlan',
    'submitPlan',
    'reviewPlan',
    'archivePlan',
    'listOpportunities',
    'apply',
    'listApplications',
    'withdraw',
    'reviewApplication',
  ])('%s is reachable by every role', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, DevelopmentController, h),
      }).toEqual({ role, ok: true });
    }
  });

  it.each(['createOpportunity', 'closeOpportunity', 'reopenOpportunity'])(
    '%s is for development managers only',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, DevelopmentController, h),
        }).toEqual({ role, ok: MANAGERS.includes(role) });
      }
    },
  );
});
