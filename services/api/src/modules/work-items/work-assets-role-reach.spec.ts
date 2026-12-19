import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkAssetsController } from './work-assets.controller';
import { WorkDowntimeController } from './work-downtime.controller';

/*
 * DP-MASTER WP-38.S3 residual. The asset register reuses the work-downtime.* keys, so
 * it must be reachable by exactly the roles that reach the downtime routes: reading by
 * the administrators, the CEO, HR and managers; keeping the register by all of them but
 * the CEO. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);

const READ_ROUTES = ['list', 'findOne', 'listAssignments', 'listMaintenance'];
const MANAGE_ROUTES = [
  'create',
  'update',
  'retire',
  'assign',
  'endAssignment',
  'recordMaintenance',
  'updateMaintenance',
  'completeMaintenance',
  'voidMaintenance',
] as const;

describe('who reaches the asset register', () => {
  it('covers every handler the controller declares', () => {
    const declared = Object.getOwnPropertyNames(
      WorkAssetsController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(declared.sort()).toEqual([...READ_ROUTES, ...MANAGE_ROUTES].sort());
  });

  it.each(READ_ROUTES)('%s: the same roles that read downtime', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkAssetsController, handler),
      }).toEqual({
        role,
        reaches: roleCanReach(role, WorkDowntimeController, 'list'),
      });
    }
  });

  it.each(MANAGE_ROUTES)(
    '%s: the same roles that record downtime',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkAssetsController, handler),
        }).toEqual({
          role,
          reaches: roleCanReach(role, WorkDowntimeController, 'create'),
        });
      }
    },
  );

  it('gives the CEO read but not the register, and employees nothing', () => {
    expect(roleCanReach(ROLE_KEYS.CEO, WorkAssetsController, 'list')).toBe(
      true,
    );
    expect(roleCanReach(ROLE_KEYS.CEO, WorkAssetsController, 'create')).toBe(
      false,
    );
    for (const role of [
      ROLE_KEYS.EMPLOYEE,
      ROLE_KEYS.SYSTEM_CUSTOMIZER,
      ROLE_KEYS.RECRUITER,
      ROLE_KEYS.PAYROLL_MANAGER,
    ]) {
      expect(roleCanReach(role, WorkAssetsController, 'list')).toBe(false);
      expect(roleCanReach(role, WorkAssetsController, 'assign')).toBe(false);
    }
  });
});
