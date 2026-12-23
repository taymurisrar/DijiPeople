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
 * Flow AX - DP-MASTER WP-11.S4. The competency framework (/work/competencies) driven through the
 * real UI of apps/web, with the persisted outcome asserted beside every visible one.
 * Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a
 * throwaway database) and skips loudly without it.
 *
 * Journey: HR defines a competency linked to a catalogue skill (an empty name and an undescribed
 * level are refused with a reason) and publishes a second version of its descriptors, which keeps
 * the first readable; HR sets what an employee level expects of it; the employee sees the gap as
 * "Not evidenced" (never zero), then "Below the expectation" once a skill is on record, and the
 * employee cannot read a colleague's gap. Every page is checked at 390, 768 and 1280 px for
 * sideways scroll and critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every record carries RUN in its name; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const PATH = '/work/competencies';
const SKILL = `Empathy ${RUN}`;
const NAME = `Customer focus ${RUN}`;
const LEVEL = `Senior ${RUN}`;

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

test.describe('Flow AX - competency framework', () => {
  test.describe.configure({ mode: 'serial' });
  let skillId = '';
  let levelId = '';
  let competencyId = '';
  let originalLevel: string | null = null;

  const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: the setup is written through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');
    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr']);
    const skill = (await ws.a.api('hr', 'POST', '/api/skills', { name: SKILL })) as { id?: string; skill?: { id: string } };
    skillId = skill.id ?? skill.skill?.id ?? '';
    // The employee holds this level for the run; their own level is put back afterwards.
    await withGuiDb(async (db) => {
      const tenant = await db.query('select "tenantId", "employeeLevelId" from "Employee" where id = $1', [ws.a.employeeIds.employee]);
      originalLevel = (tenant.rows[0]?.employeeLevelId as string | null) ?? null;
      levelId = (
        await db.query(
          'insert into "EmployeeLevel" (id, "tenantId", code, name, rank, "updatedAt") values (gen_random_uuid(), $1, $2, $3, 90, now()) returning id',
          [tenant.rows[0].tenantId, `AX-${RUN}`.slice(0, 40), LEVEL],
        )
      ).rows[0].id as string;
      await db.query('update "Employee" set "employeeLevelId" = $2 where id = $1', [ws.a.employeeIds.employee, levelId]);
    });
    const warm = await ws.a.contexts.hr.newPage();
    await warm.goto(`${WEB}${PATH}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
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
    if (HAVE_DB && A_SLUG) {
      await attempt('flow AX rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          if (ws.a?.employeeIds?.employee) {
            await db.query('update "Employee" set "employeeLevelId" = $2 where id = $1', [ws.a.employeeIds.employee, originalLevel]);
            await db.query('delete from "EmployeeSkill" where "employeeId" = $1 and "displayName" ilike $2', [ws.a.employeeIds.employee, like]);
          }
          await db.query('delete from "RoleCompetencyProfile" where "competencyId" in (select id from "Competency" where name ilike $1)', [like]);
          await db.query('delete from "CompetencyLevel" where "competencyId" in (select id from "Competency" where name ilike $1)', [like]);
          await db.query('delete from "Competency" where name ilike $1', [like]);
          await db.query('delete from "SkillDefinition" where name ilike $1', [like]);
          await db.query('delete from "EmployeeLevel" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AX CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR defines a competency with a reason for every refusal, then publishes a second version', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Competencies', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New competency', exact: true }), 'New competency');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the competency a name.');
    await field(dialog, 'Name').fill(NAME);
    await chooseSettled(page, dialog, 'Skill', SKILL);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give level 1 a name.');
    for (const n of [1, 2, 3]) {
      await field(dialog, `Level ${n} name`).fill(`Rung ${n}`);
      if (n < 3) await field(dialog, `Level ${n} description`).fill(`Works at rung ${n}`);
    }
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Describe level 3.');
    await field(dialog, 'Level 3 description').fill('Works at rung 3');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = rowOf(page, NAME);
    await expect(row).toContainText('Active', { timeout: 30_000 });
    await expect(row).toContainText(SKILL);

    const listed = (await ws.a.api('hr', 'GET', '/api/competencies')) as { competencies: Array<{ id: string; name: string; currentVersion: number; skillId: string | null }> };
    const stored = listed.competencies.find((c) => c.name === NAME);
    expect(stored?.currentVersion).toBe(1);
    expect(stored?.skillId).toBe(skillId);
    competencyId = stored?.id ?? '';

    await row.getByRole('button', { name: 'Levels', exact: true }).click();
    const levels = await dialogOf(page, /version 1/);
    await field(levels, 'Level 1 name').fill(`Starter ${RUN}`);
    await levels.getByRole('button', { name: 'Publish new version', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, NAME)).toContainText('2', { timeout: 30_000 });
    const detail = (await ws.a.api('hr', 'GET', `/api/competencies/${competencyId}`)) as { versions: Array<{ version: number; levels: Array<{ label: string }> }> };
    expect(detail.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(detail.versions.find((v) => v.version === 1)?.levels[0].label).toBe('Rung 1');
    expect(detail.versions.find((v) => v.version === 2)?.levels[0].label).toBe(`Starter ${RUN}`);
    noConsoleProblems('competency definition');
  });

  test('HR sets what a level expects; the employee sees the gap as an input, never as zero', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    const dialog = await clickOpening(hr, hr.getByRole('button', { name: 'Add expectation', exact: true }), 'Add expectation');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a competency.');
    await chooseSettled(hr, dialog, 'Competency', NAME);
    await chooseSettled(hr, dialog, 'Employee level', LEVEL);
    await chooseSettled(hr, dialog, 'Expected level', 'Rung 3');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(hr, `Employee level: ${LEVEL}`)).toContainText('Rung 3', { timeout: 30_000 });
    const profiles = (await ws.a.api('hr', 'GET', '/api/competencies/profiles')) as { profiles: Array<{ competencyId: string; requiredRank: number }> };
    expect(profiles.profiles.find((p) => p.competencyId === competencyId)?.requiredRank).toBe(3);

    const employee = await openAs('employee', PATH);
    await expect(rowOf(employee, NAME).first()).toContainText('Not evidenced', { timeout: 60_000 });
    const none = (await ws.a.api('employee', 'GET', '/api/competencies/gap')) as { rows: Array<{ competencyId: string; status: string; gap: number | null }> };
    expect(none.rows.find((r) => r.competencyId === competencyId)).toMatchObject({ status: 'NOT_EVIDENCED', gap: null });
    await ws.a.release(employee);

    await withGuiDb(async (db) => {
      const row = await db.query('select "tenantId" from "Employee" where id = $1', [ws.a.employeeIds.employee]);
      await db.query(
        `insert into "EmployeeSkill" (id, "tenantId", "employeeId", skill, "displayName", proficiency, "proficiencyRank", "verificationStatus", "effectiveFrom", "skillId", "updatedAt")
         select gen_random_uuid(), $1, $2, key, name, 'BEGINNER', 1, 'VERIFIED', date '2024-01-01', id, now() from "SkillDefinition" where id = $3`,
        [row.rows[0].tenantId, ws.a.employeeIds.employee, skillId],
      );
    });
    const below = await openAs('employee', PATH);
    await expect(rowOf(below, NAME).first()).toContainText('Below the expectation', { timeout: 60_000 });
    const stored = (await ws.a.api('employee', 'GET', '/api/competencies/gap')) as { rows: Array<{ competencyId: string; status: string; gap: number | null }> };
    expect(stored.rows.find((r) => r.competencyId === competencyId)).toMatchObject({ status: 'BELOW', gap: 2 });

    const colleague = await ws.a.raw('employee', 'GET', `/api/competencies/gap?employeeId=${ws.a.employeeIds.manager}`);
    expect(colleague.status).toBe(404);
    const refused = await ws.a.raw('employee', 'POST', '/api/competencies', { name: `Nope ${RUN}`, levels: [] });
    expect(refused.status).toBe(403);
    noConsoleProblems('role profile and gap');
  });

  test('widths and axe hold for the employee, the manager and HR, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'manager', 'hr'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Competencies', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(rowOf(page, NAME).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          // The tables reflow on the next frame after a resize; measure once that has happened.
          await page.waitForTimeout(600);
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
