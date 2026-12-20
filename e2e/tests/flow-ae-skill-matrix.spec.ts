import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, field, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow AE - DP-MASTER WP-12.S2. Skill requirements and the skills matrix (/work/skills/matrix)
 * driven through the real UI of apps/web, with the persisted outcome asserted beside every
 * visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Roles: hr defines requirements on a level, reads the matrix and exports it; an employee sees
 * only their own row and no requirement management. Every page is checked at 390, 768 and
 * 1280 px for sideways scroll and critical/serious axe violations (twice in a row) and fails on
 * a console error.
 *
 * REPEATABILITY: the level, skill, requirement and held rows carry RUN or are removed by id;
 * afterAll restores the employee's level and removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const SKILL = `Rigging ${RUN}`;
const LEVEL = `Lvl ${RUN}`;
const state = { levelId: '', previousLevelId: null as string | null, skillId: '', requirementId: '' };

async function openAs(role: 'employee' | 'manager' | 'hr' | 'admin', path: string) {
  const page = await ws.a.open(role, path);
  page.on('console', (message) => {
    if (message.type() === 'error' && !EXPECTED_REFUSAL.test(message.text())) {
      consoleProblems.push(`${role} ${path}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => consoleProblems.push(`${role} ${path}: uncaught ${error.message}`));
  return page;
}

async function checkWidths(page: Page, what: string, settle: () => Promise<unknown>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await settle();
    const sideways = await scrollsSideways(page);
    const offenders = sideways
      ? await page.evaluate(() =>
          Array.from(document.querySelectorAll('body *'))
            .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
            .slice(0, 8)
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)}`),
        )
      : [];
    expect(sideways, `${what} scrolls sideways at ${width}px: ${offenders.join(' | ')}`).toBe(false);
    const serious = blocking(await auditPage(page));
    expect(serious, `${what} at ${width}px: ${describeViolations(serious)}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function dialogOf(page: Page, name: RegExp | string) {
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

/** The lists hydrate after first paint and an early click is dropped: retry until the dialog is there. */
async function clickOpening(page: Page, button: Locator, name: RegExp | string) {
  await expect(async () => {
    if (!(await page.getByRole('dialog', { name }).isVisible())) await button.click();
    await expect(page.getByRole('dialog', { name })).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  return dialogOf(page, name);
}

/** A combobox opened before its list hydrates never opens: retry until the option is there. */
async function chooseSettled(page: Page, scope: Page | Locator, label: string, option: string | RegExp) {
  await expect(async () => {
    await scope.getByRole('combobox', { name: new RegExp(`^${label}`) }).click();
    await page.getByRole('option', { name: option }).first().click({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
}

function noConsoleProblems(what: string) {
  expect(consoleProblems.splice(0), `${what}: console errors`).toEqual([]);
}


type Cell = { skillName: string; status: string; gap: number | null; heldLabel: string };
type Row = { employeeId: string; name: string; requirements: Cell[] };
const matrixFor = async (role: 'hr' | 'employee') =>
  (await ws.a.api(role, 'GET', `/api/skill-requirements/matrix?employeeLevelId=${state.levelId}&pageSize=100`)) as {
    rows: Row[];
    total: number;
  };

test.describe('Flow AE - skill requirements and the skills matrix', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: the plan is written through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');
    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr', 'admin']);
    await withGuiDb(async (db) => {
      const tenant = await db.query('select id from "Tenant" where slug = $1', [A_SLUG]);
      const made = await db.query(
        'insert into "EmployeeLevel" (id, "tenantId", code, name, rank, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, 900, now()) returning id',
        [tenant.rows[0].id, `L${RUN}`, LEVEL],
      );
      state.levelId = made.rows[0].id as string;
      const emp = await db.query('select "employeeLevelId" from "Employee" where id = $1', [ws.a.employeeIds.employee]);
      state.previousLevelId = (emp.rows[0]?.employeeLevelId as string | null) ?? null;
      await db.query('update "Employee" set "employeeLevelId" = $1 where id = $2', [state.levelId, ws.a.employeeIds.employee]);
    });
    const defined = (await ws.a.api('hr', 'POST', '/api/skills', { name: SKILL })) as { skill: { id: string } };
    state.skillId = defined.skill.id;
    const warm = await ws.a.contexts.hr.newPage();
    await warm.goto(`${WEB}/work/skills/matrix`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    await warm.close();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      let n = 0;
      for (const page of ws.a?.pages ?? []) {
        n += 1;
        await page.screenshot({ path: testInfo.outputPath(`failure-page-${n}.png`), fullPage: true }).catch(() => undefined);
      }
    }
    await ws.a?.releaseAll();
  });

  test.afterAll(async () => {
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        cleanupFailures.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    if (HAVE_DB && A_SLUG && state.skillId) {
      await attempt('flow AE rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "SkillRequirement" where "skillId" = $1', [state.skillId]);
          await db.query('delete from "EmployeeSkill" where "skillId" = $1', [state.skillId]);
          await db.query('delete from "SkillDefinition" where id = $1', [state.skillId]);
          await db.query('update "Employee" set "employeeLevelId" = $1 where id = $2', [state.previousLevelId, ws.a.employeeIds.employee]);
          await db.query('delete from "EmployeeLevel" where id = $1', [state.levelId]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AE CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR defines a requirement on a level; the matrix shows the person as missing', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', '/work/skills/matrix');
    await expect(page.getByRole('heading', { name: 'Skills matrix', level: 2 })).toBeVisible({ timeout: 60_000 });
    const create = await clickOpening(page, page.getByRole('button', { name: 'Add requirement', exact: true }), 'Add requirement');
    await create.getByRole('button', { name: 'Add requirement', exact: true }).click();
    await expect(create.getByRole('alert')).toBeVisible();
    await chooseSettled(page, create, 'Skill', SKILL);
    await chooseSettled(page, create, 'Applies to', 'Level');
    await chooseSettled(page, create, 'Target', LEVEL);
    await chooseSettled(page, create, 'Minimum level', 'Competent');
    await create.getByRole('button', { name: 'Add requirement', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: SKILL }).filter({ hasText: `Level: ${LEVEL}` });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText(`Level: ${LEVEL}`);
    await expect(row).toContainText('Competent');
    const listed = (await ws.a.api('hr', 'GET', '/api/skill-requirements')) as {
      requirements: Array<{ id: string; skillId: string; minRank: number }>;
    };
    const mine = listed.requirements.find((r) => r.skillId === state.skillId);
    expect(mine).toMatchObject({ minRank: 3 });
    state.requirementId = mine?.id ?? '';

    await chooseSettled(page, page, 'Level', LEVEL);
    const person = page.getByRole('row').filter({ hasText: 'Missing: no record' });
    await expect(person.first()).toBeVisible({ timeout: 30_000 });
    const m = await matrixFor('hr');
    expect(m.rows.find((r) => r.employeeId === ws.a.employeeIds.employee)?.requirements[0]).toMatchObject({
      skillName: SKILL,
      status: 'MISSING',
    });
    noConsoleProblems('requirement create');
  });

  test('a lower held level reads as below, a raised requirement edit is audited, and meeting it reads as met', async () => {
    test.setTimeout(420_000);
    const made = await ws.a.raw('hr', 'POST', '/api/employee-skills', {
      employeeId: ws.a.employeeIds.employee,
      skillId: state.skillId,
      proficiencyRank: 2,
      effectiveFrom: '2026-01-01',
    });
    expect(made.status).toBe(201);
    const page = await openAs('hr', '/work/skills/matrix');
    await chooseSettled(page, page, 'Level', LEVEL);
    await expect(page.getByText('Below: Basic, 1 short', { exact: false }).first()).toBeVisible({ timeout: 60_000 });
    expect((await matrixFor('hr')).rows[0].requirements[0]).toMatchObject({ status: 'BELOW', gap: 1, heldLabel: 'Basic' });

    const edit = await clickOpening(page, page.getByRole('button', { name: `Edit ${SKILL} requirement` }), /^Edit requirement/);
    await chooseSettled(page, edit, 'Minimum level', 'Basic');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('Met: Basic', { exact: false }).first()).toBeVisible({ timeout: 60_000 });
    expect((await matrixFor('hr')).rows[0].requirements[0]).toMatchObject({ status: 'MET', gap: 0 });
    noConsoleProblems('requirement edit');
  });

  test('HR exports the matrix to a file', async () => {
    test.setTimeout(240_000);
    const page = await openAs('hr', '/work/skills/matrix');
    await chooseSettled(page, page, 'Level', LEVEL);
    await expect(page.getByText('Met: Basic', { exact: false }).first()).toBeVisible({ timeout: 60_000 });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/i);
    noConsoleProblems('matrix export');
  });

  test('an employee sees only their own row and cannot manage or export', async () => {
    test.setTimeout(240_000);
    const page = await openAs('employee', '/work/skills/matrix');
    await expect(page.getByRole('heading', { name: 'Skills matrix', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Add requirement|Export CSV|Archive /i })).toHaveCount(0);
    const m = await matrixFor('employee');
    expect(m.total).toBe(1);
    expect(m.rows[0].employeeId).toBe(ws.a.employeeIds.employee);
    expect((await ws.a.raw('employee', 'POST', '/api/skill-requirements', { skillId: state.skillId, targetType: 'EMPLOYEE_LEVEL', targetId: state.levelId, minRank: 1 })).status).toBe(403);
    noConsoleProblems('matrix employee');
  });

  test('HR archives the requirement; it leaves the matrix and stays on record', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', '/work/skills/matrix');
    const archive = await clickOpening(page, page.getByRole('button', { name: `Archive ${SKILL} requirement` }), 'Archive requirement');
    await archive.getByRole('button', { name: 'Archive requirement' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect.poll(async () => ((await matrixFor('hr')).rows[0]?.requirements ?? []).length, { timeout: 30_000 }).toBe(0);
    const all = (await ws.a.api('hr', 'GET', '/api/skill-requirements?includeArchived=true')) as {
      requirements: Array<{ id: string; isArchived: boolean }>;
    };
    expect(all.requirements.find((r) => r.id === state.requirementId)?.isArchived).toBe(true);
    noConsoleProblems('requirement archive');
  });

  test('widths and axe hold on the matrix for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      const page = await openAs(role, '/work/skills/matrix');
      const heading = page.getByRole('heading', { level: 2 }).first();
      await expect(heading).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `/work/skills/matrix (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`matrix ${role}`);
    }
  });
});
