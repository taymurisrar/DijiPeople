import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import { roleCanReach } from '../../common/testing/provisioned-role-user';
import { LaborRatesController } from './labor-rates.controller';
import { WorkLaborCostController } from './work-labor-cost.controller';
import { WorkUtilizationController } from './work-utilization.controller';

/*
 * DP-MASTER WP-15.S1. Labor rates are confidential: they are read by HR, the CEO and
 * the administrators, and managed by HR and the administrators. Evaluated through
 * the guard's own decision function against what provisioning really grants each of
 * the nine system roles, so a role that "should not" reach a route is proven not to.
 *
 * global-admin and system-admin hold the full matrix by definition (as for every
 * other entity), which is why they reach everything here.
 */
const READ = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.CEO,
];
const MANAGE = [ROLE_KEYS.GLOBAL_ADMIN, ROLE_KEYS.SYSTEM_ADMIN, ROLE_KEYS.HR];
const ALL_ROLES = Object.values(ROLE_KEYS);

const READ_ROUTES: Array<[string, { prototype: object }, string]> = [
  ['list rates', LaborRatesController, 'list'],
];
// ITEM-0251 (ADR-0033): a project's cost is its own privilege. HR holds the rates but
// NOT project cost; the CEO and the administrators hold both.
const PROJECT_COST_READ = [
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.CEO,
];
const MANAGE_ROUTES: Array<[string, { prototype: object }, string]> = [
  ['create rate', LaborRatesController, 'create'],
  ['end rate', LaborRatesController, 'end'],
];

describe('who reaches the confidential labor-rate routes', () => {
  it.each(READ_ROUTES)('%s: read roles only', (_name, controller, handler) => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, controller, handler),
      }).toEqual({ role, reaches: READ.includes(role) });
    }
  });

  it.each(MANAGE_ROUTES)(
    '%s: manage roles only',
    (_name, controller, handler) => {
      for (const role of ALL_ROLES) {
        expect({
          role,
          reaches: roleCanReach(role, controller, handler),
        }).toEqual({ role, reaches: MANAGE.includes(role) });
      }
    },
  );

  it('project cost: project-costs.read holders only, and HR is not one', () => {
    for (const role of ALL_ROLES) {
      expect({
        role,
        reaches: roleCanReach(role, WorkLaborCostController, 'project'),
      }).toEqual({ role, reaches: PROJECT_COST_READ.includes(role) });
    }
    expect(roleCanReach(ROLE_KEYS.HR, LaborRatesController, 'list')).toBe(true);
    expect(roleCanReach(ROLE_KEYS.HR, LaborRatesController, 'create')).toBe(
      true,
    );
    expect(roleCanReach(ROLE_KEYS.HR, WorkLaborCostController, 'project')).toBe(
      false,
    );
  });

  it('gives the CEO read but not manage, and employee, manager and customizer nothing', () => {
    expect(roleCanReach(ROLE_KEYS.CEO, LaborRatesController, 'list')).toBe(
      true,
    );
    expect(roleCanReach(ROLE_KEYS.CEO, LaborRatesController, 'create')).toBe(
      false,
    );
    for (const role of [
      ROLE_KEYS.EMPLOYEE,
      ROLE_KEYS.MANAGER,
      ROLE_KEYS.SYSTEM_CUSTOMIZER,
      ROLE_KEYS.RECRUITER,
      ROLE_KEYS.PAYROLL_MANAGER,
    ]) {
      expect(roleCanReach(role, LaborRatesController, 'list')).toBe(false);
      expect(roleCanReach(role, WorkLaborCostController, 'project')).toBe(
        false,
      );
    }
  });

  it('lets employees and managers reach basic utilization like the workload route', () => {
    for (const role of [ROLE_KEYS.EMPLOYEE, ROLE_KEYS.MANAGER, ROLE_KEYS.HR]) {
      expect(roleCanReach(role, WorkUtilizationController, 'list')).toBe(true);
      expect(roleCanReach(role, WorkUtilizationController, 'sources')).toBe(
        true,
      );
    }
  });
});

/*
 * "Rates NEVER appear in any other response." The structural half: no source file
 * outside the labor-rate and project-cost code even names the LaborRate model, so no
 * employee profile, workload, utilization or sources query can select a rate. The
 * behavioural half (the real responses carry no rate field) is in
 * test/work-intelligence.e2e-spec.ts.
 */
describe('only the labor-rate code reads the LaborRate model', () => {
  const srcRoot = resolve(__dirname, '..', '..');
  const allowed = new Set([
    'modules/work-intelligence/labor-rates.service.ts',
    'modules/work-intelligence/work-labor-cost.service.ts',
    // Tenant offboarding must erase every tenant-owned row.
    'modules/tenant-control-plane/tenant-erasure.constants.ts',
  ]);

  function walk(dir: string, acc: string[] = []) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, acc);
      else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts'))
        acc.push(full);
    }
    return acc;
  }

  it('names the model nowhere else', () => {
    const offenders = walk(srcRoot)
      .map((file) => relative(srcRoot, file).replace(/\\/g, '/'))
      .filter((file) => !allowed.has(file))
      .filter((file) =>
        /\blaborRate\b|\bLaborRate\b/.test(
          readFileSync(join(srcRoot, file), 'utf8'),
        ),
      )
      .filter((file) => !file.startsWith('modules/work-intelligence/dto/'));
    expect(offenders).toEqual([]);
  });
});
