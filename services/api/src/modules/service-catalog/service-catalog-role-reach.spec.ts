import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { ServiceCatalogController } from './service-catalog.controller';

/*
 * DP-MASTER WP-13.S4. Who reaches the service catalogue, proven on the nine shipped system roles through
 * the guard's own decision function. Every role with an employee workspace reads the visible catalogue
 * and requests and cancels its own; shaping the catalogue and reading every request are HR and the two
 * administrators. The system customizer holds no employee workspace.
 */
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const ALL = Object.values(ROLE_KEYS);
const READERS = ALL.filter((r) => r !== ROLE_KEYS.SYSTEM_CUSTOMIZER);
const MANAGERS = [...ADMINS, ROLE_KEYS.HR];

const CASES: Array<[string, string[]]> = [
  ['items', READERS],
  ['item', READERS],
  ['type', READERS],
  ['submit', READERS],
  ['mine', READERS],
  ['mineGet', READERS],
  ['cancel', READERS],
  ['manageItems', MANAGERS],
  ['options', MANAGERS],
  ['manageRequests', MANAGERS],
  ['manageRequest', MANAGERS],
  ['createItem', MANAGERS],
  ['updateItem', MANAGERS],
  ['createType', MANAGERS],
  ['updateType', MANAGERS],
];

describe('service catalogue role reach', () => {
  it.each(CASES)('%s', (handler, reach) => {
    for (const role of ALL) {
      expect({
        role,
        ok: roleCanReach(role, ServiceCatalogController, handler),
      }).toEqual({ role, ok: reach.includes(role) });
    }
  });
});
