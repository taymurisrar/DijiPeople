import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { TrainingAssignmentsController } from './training-assignments.controller';
import { TrainingRulesController } from './training-rules.controller';

/*
 * DP-MASTER WP-12.S4. Who reaches training assignment and rules, proven on the nine shipped
 * system roles through the guard's own decision function. Every role reaches its own
 * assignments (the service then narrows to the caller's own); assigning, reviewing and rules
 * are managers (their reporting line), HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const ASSIGNERS = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];

describe('training assignment role reach', () => {
  it.each(['mine', 'get', 'start', 'progress', 'submit'])(
    '%s is reachable by every role',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, TrainingAssignmentsController, h),
        }).toEqual({ role, ok: true });
      }
    },
  );

  it.each(['list', 'assign', 'approve', 'reject', 'cancel'])(
    'assignments.%s is for assigners only',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, TrainingAssignmentsController, h),
        }).toEqual({ role, ok: ASSIGNERS.includes(role) });
      }
    },
  );

  it.each(['list', 'create', 'update', 'archive', 'restore', 'apply'])(
    'rules.%s is for assigners only',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, TrainingRulesController, h),
        }).toEqual({ role, ok: ASSIGNERS.includes(role) });
      }
    },
  );
});
