import { ROLE_KEYS } from '../../../common/constants/rbac-matrix';
import { roleCanReach } from '../../../common/testing/provisioned-role-user';
import { RequisitionsController } from './requisitions.controller';

/*
 * DP-MASTER WP-07.S1. Who reaches hiring requisitions, proven on the nine shipped system roles
 * through the guard's own decision function. The service narrows reading to what the caller raised,
 * manages or can reach, and refuses a decision by the requester; this proves only the doors.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const only = (reach: string[]) => ({
  yes: reach,
  no: ALL.filter((r) => !reach.includes(r)),
});

const CASES: Array<[string, string[]]> = [
  [
    'options',
    [
      ...ADMINS,
      ROLE_KEYS.CEO,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.HR,
      ROLE_KEYS.RECRUITER,
    ],
  ],
  [
    'list',
    [
      ...ADMINS,
      ROLE_KEYS.CEO,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.HR,
      ROLE_KEYS.RECRUITER,
    ],
  ],
  [
    'get',
    [
      ...ADMINS,
      ROLE_KEYS.CEO,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.HR,
      ROLE_KEYS.RECRUITER,
    ],
  ],
  [
    'listBudgets',
    [
      ...ADMINS,
      ROLE_KEYS.CEO,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.HR,
      ROLE_KEYS.RECRUITER,
    ],
  ],
  ['create', [...ADMINS, ROLE_KEYS.MANAGER, ROLE_KEYS.HR, ROLE_KEYS.RECRUITER]],
  ['update', [...ADMINS, ROLE_KEYS.MANAGER, ROLE_KEYS.HR, ROLE_KEYS.RECRUITER]],
  ['submit', [...ADMINS, ROLE_KEYS.MANAGER, ROLE_KEYS.HR, ROLE_KEYS.RECRUITER]],
  ['cancel', [...ADMINS, ROLE_KEYS.MANAGER, ROLE_KEYS.HR, ROLE_KEYS.RECRUITER]],
  ['decide', [...ADMINS, ROLE_KEYS.CEO, ROLE_KEYS.MANAGER, ROLE_KEYS.HR]],
  ['upsertBudget', [...ADMINS, ROLE_KEYS.HR]],
];

describe('requisitions role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    const { yes, no } = only(reach);
    for (const role of yes) {
      expect({
        role,
        ok: roleCanReach(role, RequisitionsController, handler),
      }).toEqual({ role, ok: true });
    }
    for (const role of no) {
      expect({
        role,
        ok: roleCanReach(role, RequisitionsController, handler),
      }).toEqual({ role, ok: false });
    }
  });

  it('opening a position follows the existing recruitment create right (recruiter and administrators; HR holds none today)', () => {
    for (const role of [ROLE_KEYS.RECRUITER, ...ADMINS]) {
      expect(roleCanReach(role, RequisitionsController, 'createOpening')).toBe(
        true,
      );
    }
    expect(
      roleCanReach(ROLE_KEYS.EMPLOYEE, RequisitionsController, 'createOpening'),
    ).toBe(false);
  });
});
