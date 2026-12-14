import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { WorkItemsController } from '../work-items/work-items.controller';
import { WorkDigestsController } from './work-digests.controller';

/*
 * WP-29.S1. The digests reuse the work-items permissions (no new key): who may call
 * a handler is whoever may call the work-items handler of the same privilege, asked
 * of the SHIPPED role definitions through the guard's own decision function. Whether
 * a caller may hold a given audience is decided in the service by reach, and is
 * proved against real roles in test/work-digests.e2e-spec.ts.
 */
const ROLES = Object.values(ROLE_KEYS);

const READ = [
  'listSubscriptions',
  'listRuns',
  'getRun',
  'customerOptions',
  'createSubscription',
  'updateSubscription',
  'removeSubscription',
  'retryRun',
  'generateNow',
];
const WRITE = ['disableManagedSubscription', 'approveRun'];

describe('digest handler reach by role', () => {
  it('covers every handler of the controller', () => {
    const all = Object.getOwnPropertyNames(
      WorkDigestsController.prototype,
    ).filter((n) => n !== 'constructor');
    expect(all.sort()).toEqual([...READ, ...WRITE].sort());
  });

  it.each(ROLES)('reads follow work-items read: %s', (role) => {
    const expected = roleCanReach(role, WorkItemsController, 'list');
    for (const handler of READ) {
      expect([
        role,
        handler,
        roleCanReach(role, WorkDigestsController, handler),
      ]).toEqual([role, handler, expected]);
    }
  });

  it.each(ROLES)('writes follow work-items write: %s', (role) => {
    const expected = roleCanReach(role, WorkItemsController, 'create');
    for (const handler of WRITE) {
      expect([
        role,
        handler,
        roleCanReach(role, WorkDigestsController, handler),
      ]).toEqual([role, handler, expected]);
    }
  });

  it('is reachable by the employee, the manager and HR, the people who use it', () => {
    for (const role of [ROLE_KEYS.EMPLOYEE, ROLE_KEYS.MANAGER, ROLE_KEYS.HR]) {
      expect(roleCanReach(role, WorkDigestsController, 'listRuns')).toBe(true);
      expect(roleCanReach(role, WorkDigestsController, 'generateNow')).toBe(
        true,
      );
    }
  });
});

describe('digests read no private evidence', () => {
  const dir = __dirname;
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
    .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));

  it.each([
    ['labor rates', /\bprisma\.laborRate\b/],
    ['daily-update bodies', /\bprisma\.dailyUpdate\w*\b/],
    ['contribution evidence', /\bprisma\.contribution\w*\b/],
    ['meeting notes', /\bprisma\.meetingRecord\b/],
    ['timesheet entries', /\bprisma\.timesheetEntry\b/],
    ['employee profile details', /\bprisma\.employee(?:Profile|Document)\w*\b/],
  ])('no source names %s', (_what, pattern) => {
    expect(
      sources.filter((s) => pattern.test(s.text)).map((s) => s.file),
    ).toEqual([]);
  });
});
