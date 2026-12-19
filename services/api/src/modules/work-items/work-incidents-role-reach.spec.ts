import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkIncidentsController } from './work-incidents.controller';

/*
 * DP-MASTER WP-37.S2. Evaluated through the guard's own decision function against what
 * provisioning really grants each of the nine system roles, so a role that "should not"
 * reach a route is proven not to.
 *
 *   report      every role (any employee may report; the administrators hold everything)
 *   read        administrators, CEO, HR, managers (the service narrows the rows)
 *   investigate administrators, HR, managers (an assigned investigator acts)
 *   manage      administrators and HR only: a manager can read and investigate but cannot
 *               assign, verify, close or void, so the line manager of a reporter never
 *               holds the power to make a report go away.
 */
const ALL_ROLES = Object.values(ROLE_KEYS);
const ADMINS = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN];
const REPORT = ALL_ROLES;
const READ = [...ADMINS, ROLE_KEYS.CEO, ROLE_KEYS.HR, ROLE_KEYS.MANAGER];
const INVESTIGATE = [...ADMINS, ROLE_KEYS.HR, ROLE_KEYS.MANAGER];
const MANAGE = [...ADMINS, ROLE_KEYS.HR];

const REPORT_ROUTES = [
  'report',
  'mine',
  'findMine',
  'withdraw',
  'myActions',
  'completeAction',
  'recordFeedback',
  'myFeedback',
];
const READ_ROUTES = [
  'listActions',
  'listFeedback',
  'summary',
  'list',
  'findOne',
];
const INVESTIGATE_ROUTES = [
  'recordInvestigation',
  'createAction',
  'updateAction',
];
const MANAGE_ROUTES = [
  'acknowledgeFeedback',
  'assignInvestigator',
  'close',
  'reopen',
  'voidIncident',
  'verifyAction',
  'closeAction',
  'cancelAction',
  'reopenAction',
];

describe('who reaches the incident routes', () => {
  it('covers every handler the controller declares', () => {
    const declared = Object.getOwnPropertyNames(
      WorkIncidentsController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(declared.sort()).toEqual(
      [
        ...REPORT_ROUTES,
        ...READ_ROUTES,
        ...INVESTIGATE_ROUTES,
        ...MANAGE_ROUTES,
      ].sort(),
    );
  });

  const prove = (routes: string[], allowed: string[], label: string) =>
    it.each(routes)(`%s: ${label}`, (handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, WorkIncidentsController, handler),
        }).toEqual({ role, reaches: allowed.includes(role) });
      }
    });

  prove(REPORT_ROUTES, REPORT, 'every role');
  prove(READ_ROUTES, READ, 'read roles only');
  prove(INVESTIGATE_ROUTES, INVESTIGATE, 'investigating roles only');
  prove(MANAGE_ROUTES, MANAGE, 'administrators and HR only');

  it('never gives a manager, the CEO or an employee the power to void or close', () => {
    for (const role of [ROLE_KEYS.MANAGER, ROLE_KEYS.CEO, ROLE_KEYS.EMPLOYEE]) {
      for (const handler of ['voidIncident', 'close', 'verifyAction']) {
        expect(roleCanReach(role, WorkIncidentsController, handler)).toBe(
          false,
        );
      }
    }
  });
});
