import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import {
  AccessRequestsController,
  AccessResourcesController,
} from './access-requests.controller';

/*
 * DP-MASTER WP-14.S3. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles. Taking part (read, request,
 * decide, provision) is open to every role because WHO may decide or provision is a property
 * of the request (its resource owner, its named provisioner) which the service enforces and
 * the e2e suite proves; keeping the catalogue is for HR and the administrators only.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const CATALOGUE_KEEPERS: string[] = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
];

const PARTICIPATION = {
  list: 'read',
  detail: 'read',
  create: 'request',
  cancel: 'request',
  approve: 'approve',
  reject: 'approve',
  requestRevoke: 'approve',
  startProvisioning: 'provision',
  confirmProvisioned: 'provision',
  reportFailure: 'provision',
  confirmRevoked: 'provision',
} as const;
const CATALOGUE_READ = ['list', 'detail'];
const CATALOGUE_MANAGE = ['create', 'update', 'archive'];

describe('who reaches access requests', () => {
  it('covers every handler the controllers declare', () => {
    const requests = Object.getOwnPropertyNames(
      AccessRequestsController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(requests.sort()).toEqual(Object.keys(PARTICIPATION).sort());
    const resources = Object.getOwnPropertyNames(
      AccessResourcesController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(resources.sort()).toEqual(
      [...CATALOGUE_READ, ...CATALOGUE_MANAGE].sort(),
    );
  });

  it.each(Object.keys(PARTICIPATION))(
    '%s is reachable by every role',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, AccessRequestsController, handler),
        }).toEqual({ role, reaches: true });
      }
    },
  );

  it.each(CATALOGUE_READ)(
    'catalogue %s is reachable by every role',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, AccessResourcesController, handler),
        }).toEqual({ role, reaches: true });
      }
    },
  );

  it.each(CATALOGUE_MANAGE)(
    'catalogue %s is for HR and the administrators only',
    (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, AccessResourcesController, handler),
        }).toEqual({ role, reaches: CATALOGUE_KEEPERS.includes(role) });
      }
    },
  );
});
