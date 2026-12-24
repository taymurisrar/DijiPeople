import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { TrainingCoursesController } from './training-courses.controller';

/*
 * DP-MASTER WP-12.S3. Who reaches the training catalogue, proven on the nine shipped system
 * roles through the guard's own decision function. Reading is open to every signed-in role
 * (the service then narrows a non-manager to their audience); authoring, versioning,
 * publishing and archiving are HR and the administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('training catalogue role reach', () => {
  it.each(['list', 'get'])('%s is readable by every role', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, TrainingCoursesController, h),
      }).toEqual({ role, ok: true });
    }
  });

  it.each([
    'create',
    'update',
    'newVersion',
    'updateDraft',
    'publish',
    'archive',
    'restore',
  ])('%s is for training managers only', (h) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        ok: roleCanReach(role, TrainingCoursesController, h),
      }).toEqual({ role, ok: MANAGERS.includes(role) });
    }
  });
});
