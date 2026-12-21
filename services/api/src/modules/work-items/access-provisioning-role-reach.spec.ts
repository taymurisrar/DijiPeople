import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { AccessProvisioningController } from './access-provisioning.controller';

/*
 * DP-MASTER WP-14.S6. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles. Sending to a provider is open to
 * every role at the route because WHO may send is a property of the request (the named
 * provisioner, or HR when none is named), which the service enforces and the e2e suite
 * proves. The signing credentials belong to HR and the administrators only.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const KEEPERS: string[] = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
];
const OPEN = ['providers', 'attempts', 'dispatch'];
const KEPT = ['credentials', 'createCredential', 'revokeCredential'];

describe('who reaches access provisioning', () => {
  it('covers every handler the controller declares', () => {
    const names = Object.getOwnPropertyNames(
      AccessProvisioningController.prototype,
    )
      .filter((name) => name !== 'constructor')
      .sort();
    expect(names).toEqual([...OPEN, ...KEPT].sort());
  });

  it.each(OPEN)('%s is reachable by every role', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, AccessProvisioningController, handler),
      }).toEqual({ role, reaches: true });
    }
  });

  it.each(KEPT)('%s is for HR and the administrators only', (handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, AccessProvisioningController, handler),
      }).toEqual({ role, reaches: KEEPERS.includes(role) });
    }
  });
});
