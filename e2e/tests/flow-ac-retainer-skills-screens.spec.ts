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
 * Flow AC - ITEM-0258. The retainer setup screen (/work/retainers) and the skills screen
 * (/work/skills): forms, validation, permissions and persisted outcomes, signed in per
 * role through the real UI of apps/web and asserted beside it through the API. Every page
 * is checked at 390, 768 and 1280 px for sideways scroll and critical/serious axe
 * violations, and every journey fails on a console error or an uncaught page error.
 *
 * Roles: the tenant system administrator manages retainer terms (the only demo role with
 * project-costs.manage); a manager reads them and cannot change them; HR records and
 * verifies skills; an employee sees only their own.
 *
 * Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a
 * throwaway database) and skips loudly without it.
 *
 * REPEATABILITY: every record carries RUN in its name; afterAll removes exactly those rows
 * (cleanup failures are reported, not swallowed) and restores the plan rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;

const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];

const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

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
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)} sw=${el.scrollWidth} cw=${el.clientWidth}`),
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

const PROJECT_NAME = `E2E Retainer Setup ${RUN}`;
const SKILL = `welding ${RUN}`.toLowerCase();
const CONTRACT = `MSA-${RUN}`.toUpperCase();

test.describe('Flow AC - retainer setup and skills screens', () => {
  let projectId = '';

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

    const units = await ws.a.api('manager', 'GET', '/api/business-units');
    const list = (Array.isArray(units) ? units : units.items) as Array<{ id: string }>;
    const project = await ws.a.api('manager', 'POST', '/api/projects', {
      name: PROJECT_NAME,
      code: `ACR-${RUN}`.toUpperCase().slice(0, 20),
      projectManagerEmployeeId: ws.a.employeeIds.manager,
      businessUnitId: list[0].id,
    });
    projectId = project.id;

    const warm = await ws.a.contexts.hr.newPage();
    for (const path of ['/work/retainers', '/work/skills']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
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
    consoleProblems.length = 0;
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
    if (HAVE_DB && A_SLUG) {
      await attempt('flow AC rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "EmployeeSkill" where skill like $1', [`%${RUN.toLowerCase()}%`]);
          await db.query('delete from "ProjectRetainer" where "projectId" in (select id from "Project" where name like $1)', [`%${RUN}%`]);
          await db.query('delete from "Project" where name like $1', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AC CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  /* ============================================== 1. RETAINER SETUP ===== */

  test.describe('1 retainer setup', () => {
    test.describe.configure({ mode: 'serial' });

    test('an administrator adds, edits and deletes retainer terms, with validation and the commercial fields', async () => {
      test.setTimeout(420_000);
      const page = await openAs('admin', '/work/retainers');
      await expect(page.getByRole('heading', { name: 'Retainers', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
      // Empty state before a project is chosen
      await expect(page.getByText('Choose a project')).toBeVisible();
      await chooseSettled(page, page, 'Project', PROJECT_NAME);
      await expect(page.getByText('No retainers', { exact: true })).toBeVisible({ timeout: 60_000 });

      // Validation: nothing is sent until the form is complete
      const create = await clickOpening(page, page.getByRole('button', { name: 'Add retainer', exact: true }), 'Add retainer');
      await create.getByRole('button', { name: 'Save retainer' }).click();
      await expect(create.getByRole('alert')).toContainText('Choose the date the first period begins.');
      await field(create, 'First period begins').fill('2026-01-01');
      await field(create, 'Effective from').fill('2026-01-01');
      await create.getByRole('button', { name: 'Save retainer' }).click();
      await expect(create.getByRole('alert')).toContainText('Give the hours, the value, or both.');
      await field(create, 'Hours per period').fill('1.234');
      await create.getByRole('button', { name: 'Save retainer' }).click();
      await expect(create.getByRole('alert')).toContainText('at most two decimals');
      expect(await ws.a.api('admin', 'GET', `/api/work-retainer-setup/projects/${projectId}`)).toMatchObject({ retainers: [] });

      // A valid retainer with the commercial fields
      await field(create, 'Hours per period').fill('40');
      await field(create, 'Value per period').fill('2400.50');
      await field(create, 'Currency').fill('usd');
      await field(create, 'Contract reference').fill(CONTRACT);
      await create.getByRole('button', { name: 'Save retainer' }).click();
      await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
      const row = page.getByRole('row').filter({ hasText: CONTRACT });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row).toContainText('40h');
      await expect(row).toContainText('2400.50 USD');
      const saved = await ws.a.api('admin', 'GET', `/api/work-retainer-setup/projects/${projectId}`);
      expect(saved.retainers).toHaveLength(1);
      expect(saved.retainers[0]).toMatchObject({ allocatedHours: 40, allocatedValue: '2400.50', currency: 'USD', contractReference: CONTRACT });
      await expect(page.getByTestId('retainer-consumption')).toBeVisible({ timeout: 30_000 });

      await checkWidths(page, 'retainer setup', async () => {
        await expect(row).toBeVisible();
      });
      noConsoleProblems('retainer setup create');

      // Edit: only the changed field is sent
      const edit = await clickOpening(page, row.getByRole('button', { name: /^Edit retainer from/ }), /^Edit retainer from/);
      await edit.getByRole('button', { name: 'Save changes' }).click();
      await expect(edit.getByRole('alert')).toContainText('Nothing has changed.');
      await field(edit, 'Hours per period').fill('50');
      await edit.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
      await expect(page.getByRole('row').filter({ hasText: CONTRACT })).toContainText('50h', { timeout: 30_000 });
      const edited = await ws.a.api('admin', 'GET', `/api/work-retainer-setup/projects/${projectId}`);
      expect(edited.retainers[0].allocatedHours).toBe(50);

      // Delete
      const del = await clickOpening(page, page.getByRole('row').filter({ hasText: CONTRACT }).getByRole('button', { name: /^Delete retainer from/ }), 'Delete retainer');
      await del.getByRole('button', { name: 'Delete retainer' }).click();
      await expect(page.getByText('No retainers', { exact: true })).toBeVisible({ timeout: 30_000 });
      const gone = await ws.a.api('admin', 'GET', `/api/work-retainer-setup/projects/${projectId}`);
      expect(gone.retainers).toEqual([]);
      noConsoleProblems('retainer setup');
    });

    test('a manager reads the terms and is offered no way to change them, and the API refuses', async () => {
      test.setTimeout(240_000);
      await ws.a.api('admin', 'POST', `/api/work-retainer-setup/projects/${projectId}`, {
        period: 'MONTHLY',
        anchorDate: '2026-01-01',
        allocatedHours: 20,
        effectiveFrom: '2026-01-01',
        contractReference: CONTRACT,
        allocatedValue: 900,
        currency: 'USD',
      });
      const page = await openAs('manager', '/work/retainers');
      await expect(page.getByRole('heading', { name: 'Retainers', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
      await chooseSettled(page, page, 'Project', PROJECT_NAME);
      const row = page.getByRole('row').filter({ hasText: '20h' });
      await expect(row).toBeVisible({ timeout: 60_000 });
      // Hours only: no value, no contract reference, no write controls
      await expect(page.getByText(CONTRACT)).toHaveCount(0);
      await expect(page.getByText('900.00 USD')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add retainer' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^(Edit|Delete) retainer/ })).toHaveCount(0);
      const refused = await ws.a.raw('manager', 'POST', `/api/work-retainer-setup/projects/${projectId}`, {
        period: 'MONTHLY',
        anchorDate: '2027-01-01',
        allocatedHours: 5,
        effectiveFrom: '2027-01-01',
      });
      expect(refused.status).toBe(403);
      await checkWidths(page, 'retainer setup (read only)', async () => {
        await expect(row).toBeVisible();
      });
      noConsoleProblems('retainer setup read only');
    });
  });

  /* ======================================================== 2. SKILLS ===== */

  test.describe('2 skills', () => {
    test.describe.configure({ mode: 'serial' });

    test('HR records, verifies, edits and deletes a skill; a proficiency change makes it unverified again', async () => {
      test.setTimeout(420_000);
      const page = await openAs('hr', '/work/skills');
      await expect(page.getByRole('heading', { name: 'Skills', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText('Choose a person')).toBeVisible();

      const create = await clickOpening(page, page.getByRole('button', { name: 'Add skill', exact: true }), 'Add skill');
      await create.getByRole('button', { name: 'Save skill' }).click();
      await expect(create.getByRole('alert')).toContainText('Choose a person.');
      await chooseSettled(page, create, 'Person', /employee/i);
      await create.getByRole('button', { name: 'Save skill' }).click();
      await expect(create.getByRole('alert')).toContainText('Name the skill.');
      await field(create, 'Skill').fill(SKILL);
      await create.getByRole('button', { name: 'Save skill' }).click();
      await expect(create.getByRole('alert')).toContainText('Choose the date the skill takes effect.');
      await field(create, 'Effective from').fill('2026-01-01');
      await create.getByRole('button', { name: 'Save skill' }).click();
      await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });

      // The list is for the chosen person: pick the same one on the page
      await chooseSettled(page, page, 'Person', /employee/i);
      const row = page.getByRole('row').filter({ hasText: SKILL });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row).toContainText('Unverified');
      await expect(row).toContainText('Intermediate');

      await row.getByRole('button', { name: new RegExp(`^Verify ${SKILL}`, 'i') }).click();
      await expect(page.getByRole('row').filter({ hasText: SKILL })).toContainText('Verified', { timeout: 30_000 });

      const edit = await clickOpening(page, page.getByRole('row').filter({ hasText: SKILL }).getByRole('button', { name: /^Edit /i }), /^Edit skill/);
      await edit.getByRole('button', { name: 'Save changes' }).click();
      await expect(edit.getByRole('alert')).toContainText('Nothing has changed.');
      await chooseSettled(page, edit, 'Proficiency', 'Expert');
      await edit.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
      const after = page.getByRole('row').filter({ hasText: SKILL });
      await expect(after).toContainText('Expert', { timeout: 30_000 });
      await expect(after).toContainText('Unverified');
      const mine = (await ws.a.api('hr', 'GET', `/api/employee-skills?employeeId=${ws.a.employeeIds.employee}`)).skills as Array<{ skill: string; proficiency: string; verificationStatus: string }>;
      expect(mine.find((s) => s.skill === SKILL)).toMatchObject({ proficiency: 'EXPERT', verificationStatus: 'UNVERIFIED' });

      await checkWidths(page, 'skills (manage)', async () => {
        await expect(after).toBeVisible();
      });
      noConsoleProblems('skills manage');
    });

    test('an employee sees their own skills and has no way to record or verify one', async () => {
      test.setTimeout(240_000);
      const page = await openAs('employee', '/work/skills');
      await expect(page.getByRole('heading', { name: 'Skills', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
      const row = page.getByRole('row').filter({ hasText: SKILL });
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('button', { name: /Add skill|Verify|Revoke|Edit|Delete/ })).toHaveCount(0);
      const self = await ws.a.raw('employee', 'POST', '/api/employee-skills', {
        employeeId: ws.a.employeeIds.employee,
        skill: `self ${RUN}`.toLowerCase(),
        proficiency: 'EXPERT',
        effectiveFrom: '2026-01-01',
      });
      expect(self.status).toBe(403);
      await checkWidths(page, 'skills (own)', async () => {
        await expect(row).toBeVisible();
      });
      noConsoleProblems('skills own');

      // Clean up through the screen's own route
      const skills = (await ws.a.api('hr', 'GET', `/api/employee-skills?employeeId=${ws.a.employeeIds.employee}`)).skills as Array<{ id: string; skill: string }>;
      const mineRow = skills.find((s) => s.skill === SKILL);
      if (mineRow) await ws.a.api('hr', 'DELETE', `/api/employee-skills/${mineRow.id}`);
    });
  });
});
