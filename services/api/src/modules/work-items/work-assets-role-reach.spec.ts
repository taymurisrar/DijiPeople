import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkAssetsController } from './work-assets.controller';

/*
 * DP-MASTER WP-14.S1. The asset register has its own work-assets.read / manage / assign
 * keys (it no longer borrows work-downtime.*). Evaluated through the guard's own decision
 * function against what provisioning really grants each of the nine system roles:
 *
 *   read    every role that signs in (an employee-level role then sees only what it holds)
 *   manage  the administrators, HR and managers (not the CEO)
 *   assign  the same set: putting equipment in someone's hands is part of keeping it
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const KEEPERS: string[] = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.MANAGER,
];

const READ_ROUTES = ['list', 'findOne', 'listAssignments', 'listMaintenance'];
const ASSIGN_ROUTES = ['assign', 'endAssignment', 'returnAsset', 'transfer'];
// WP-14.S2: the holder confirms receipt and asks for a return; every role is an employee.
const HOLDER_ROUTES = ['acknowledge', 'requestReturn'];
const MANAGE_ROUTES = [
  'create',
  'update',
  'retire',
  'recordMaintenance',
  'updateMaintenance',
  'completeMaintenance',
  'voidMaintenance',
  'unacknowledged',
] as const;

describe('who reaches the asset register', () => {
  it('covers every handler the controller declares', () => {
    const declared = Object.getOwnPropertyNames(
      WorkAssetsController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(declared.sort()).toEqual(
      [
        ...READ_ROUTES,
        ...ASSIGN_ROUTES,
        ...HOLDER_ROUTES,
        ...MANAGE_ROUTES,
      ].sort(),
    );
  });

  it.each(READ_ROUTES)('%s is reachable by every role', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkAssetsController, handler),
      }).toEqual({ role, reaches: true });
    }
  });

  it.each([...MANAGE_ROUTES, ...ASSIGN_ROUTES])(
    '%s is for the people who keep the register',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkAssetsController, handler),
        }).toEqual({ role, reaches: KEEPERS.includes(role) });
      }
    },
  );

  it.each(HOLDER_ROUTES)(
    '%s is open to every role: each is an employee',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkAssetsController, handler),
        }).toEqual({ role, reaches: true });
      }
    },
  );

  it('never lets the CEO or an employee keep or issue equipment', () => {
    for (const role of [ROLE_KEYS.CEO, ROLE_KEYS.EMPLOYEE]) {
      expect(roleCanReach(role, WorkAssetsController, 'create')).toBe(false);
      expect(roleCanReach(role, WorkAssetsController, 'assign')).toBe(false);
      expect(roleCanReach(role, WorkAssetsController, 'transfer')).toBe(false);
    }
  });
});
