import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { CertificationTypesController } from './certification-types.controller';
import { CertificationsController } from './certifications.controller';

/*
 * DP-MASTER WP-12.S6. Who reaches certificates, proven on the nine shipped system roles through
 * the guard's own decision function. Every role reads and submits its own (the service narrows
 * reading to the caller's reach); defining types, verifying and revoking are HR and the
 * administrators.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const MANAGERS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];

describe('certification role reach', () => {
  it.each([
    [CertificationsController, 'list'],
    [CertificationsController, 'get'],
    [CertificationsController, 'create'],
    [CertificationsController, 'renew'],
    [CertificationTypesController, 'list'],
  ])('%p.%s is reachable by every role', (controller, h) => {
    for (const role of ALL_ROLES) {
      expect({ role, ok: roleCanReach(role, controller, h) }).toEqual({
        role,
        ok: true,
      });
    }
  });

  it.each([
    [CertificationsController, 'verify'],
    [CertificationsController, 'revoke'],
    [CertificationTypesController, 'create'],
    [CertificationTypesController, 'update'],
    [CertificationTypesController, 'archive'],
    [CertificationTypesController, 'restore'],
  ])('%p.%s is for certification managers only', (controller, h) => {
    for (const role of ALL_ROLES) {
      expect({ role, ok: roleCanReach(role, controller, h) }).toEqual({
        role,
        ok: MANAGERS.includes(role),
      });
    }
  });
});
