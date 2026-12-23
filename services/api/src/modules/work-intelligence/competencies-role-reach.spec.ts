import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { CompetenciesController } from './competencies.controller';

/*
 * DP-MASTER WP-11.S4. Who reaches the competency framework, proven on the nine shipped system
 * roles through the guard's own decision function. Every role reads the framework and its own
 * gap (the service narrows the gap to the caller's reach); defining competencies, publishing
 * descriptors and setting role profiles is HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('competencies role reach', () => {
  it('covers the nine system roles', () => {
    expect(ALL_ROLES).toHaveLength(9);
  });

  it.each(['list', 'get', 'gap', 'listProfiles'])(
    '%s is reachable by every role',
    (h) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          ok: roleCanReach(role, CompetenciesController, h),
        }).toEqual({ role, ok: true });
      }
    },
  );

  it.each([
    'create',
    'update',
    'publishLevels',
    'archive',
    'restore',
    'createProfile',
    'updateProfile',
    'archiveProfile',
    'restoreProfile',
  ])('%s is for competency managers only', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, CompetenciesController, h),
      }).toEqual({ role, ok: MANAGERS.includes(role) });
    }
  });
});
