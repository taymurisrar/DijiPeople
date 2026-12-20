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
 * Flow AD - DP-MASTER WP-12.S1. The skill catalogue (/work/skills/catalogue) and the skills
 * screen (/work/skills) driven through the real UI of apps/web, with the persisted outcome
 * asserted beside every visible one. Environment as Flow AB (docs/development/work-gui-stack.md);
 * needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Roles: hr defines skills and records them for people; an employee reads the catalogue and
 * their own skills and has no way to record or verify one; the manager verifies only inside
 * their own reach. Every page is checked at 390, 768 and 1280 px for sideways scroll and
 * critical/serious axe violations (twice in a row) and fails on a console error.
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

const SKILL = `Welding ${RUN}`;
const SKILL_KEY = SKILL.toLowerCase();
const LEGACY = `soldering ${RUN}`.toLowerCase();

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

type Held = { id: string; skill: string; proficiencyLabel: string; verificationStatus: string; effectiveTo: string | null };
const held = async (role: 'hr' | 'manager' | 'employee', employeeId: string) =>
  (((await ws.a.api(role, 'GET', `/api/employee-skills?employeeId=${employeeId}`)) as { skills: Held[] }).skills);

test.describe('Flow AD - skill catalogue and skills screens', () => {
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
    const warm = await ws.a.contexts.hr.newPage();
    for (const path of ['/work/skills/catalogue', '/work/skills']) {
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
      await attempt('flow AD rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "SkillMappingBatch" where "legacyKey" ilike $1', [like]);
          await db.query('delete from "EmployeeSkill" where "displayName" ilike $1 or skill ilike $1', [like]);
          await db.query('delete from "SkillDefinition" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AD CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR defines a skill through the form; a duplicate and an empty name are refused', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', '/work/skills/catalogue');
    await expect(page.getByRole('heading', { name: 'Skill catalogue', level: 2 })).toBeVisible({ timeout: 60_000 });
    const create = await clickOpening(page, page.getByRole('button', { name: 'Add skill', exact: true }).first(), 'Add skill');
    await create.getByRole('button', { name: 'Add skill', exact: true }).click();
    await expect(create.getByRole('alert')).toContainText('Name the skill.');
    await field(create, 'Name').fill(SKILL);
    await field(create, 'Category').fill('Fabrication');
    await create.getByRole('button', { name: 'Add skill', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: SKILL });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Fabrication');
    await expect(row).toContainText('Active');
    const listed = (await ws.a.api('hr', 'GET', '/api/skills')) as { skills: Array<{ key: string }> };
    expect(listed.skills.map((s) => s.key)).toContain(SKILL_KEY);

    const dup = await clickOpening(page, page.getByRole('button', { name: 'Add skill', exact: true }).first(), 'Add skill');
    await field(dup, 'Name').fill(SKILL.toUpperCase());
    await dup.getByRole('button', { name: 'Add skill', exact: true }).click();
    await expect(dup.getByRole('alert')).toContainText(/already has a skill/i);
    await dup.getByRole('button', { name: 'Cancel' }).click();
    noConsoleProblems('catalogue define');
  });

  test('HR records the skill for a person at a scale level; it starts unverified', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', '/work/skills');
    await expect(page.getByRole('heading', { name: 'Skills', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const create = await clickOpening(page, page.getByRole('button', { name: 'Add skill', exact: true }), 'Add skill');
    await create.getByRole('button', { name: 'Save skill' }).click();
    await expect(create.getByRole('alert')).toContainText('Choose a person.');
    await chooseSettled(page, create, 'Person', /employee/i);
    await create.getByRole('button', { name: 'Save skill' }).click();
    await expect(create.getByRole('alert')).toContainText('Choose a skill.');
    await chooseSettled(page, create, 'Skill', SKILL);
    await create.getByRole('button', { name: 'Save skill' }).click();
    await expect(create.getByRole('alert')).toContainText('Choose a level.');
    await chooseSettled(page, create, 'Proficiency', 'Competent');
    await field(create, 'Effective from').fill('2026-01-01');
    await create.getByRole('button', { name: 'Save skill' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await chooseSettled(page, page, 'Person', /employee/i);
    const row = page.getByRole('row').filter({ hasText: SKILL });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Competent');
    await expect(row).toContainText('Unverified');
    const rows = await held('hr', ws.a.employeeIds.employee);
    expect(rows.find((r) => r.skill === SKILL_KEY)).toMatchObject({ proficiencyLabel: 'Competent', verificationStatus: 'UNVERIFIED' });
    noConsoleProblems('skills record');
  });

  test('verification is by someone else, re-grading makes it unverified, and expiring ends it', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', '/work/skills');
    await chooseSettled(page, page, 'Person', /employee/i);
    const row = page.getByRole('row').filter({ hasText: SKILL });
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

    // The employee cannot verify their own skill, nor record one.
    const mine = (await held('hr', ws.a.employeeIds.employee)).find((r) => r.skill === SKILL_KEY);
    expect(mine).toBeDefined();
    expect((await ws.a.raw('employee', 'POST', `/api/employee-skills/${mine?.id}/verify`)).status).toBe(403);
    // The manager verifies only inside their own reach: the row is visible to them exactly
    // when the verification is accepted.
    const seen = (await held('manager', ws.a.employeeIds.employee)).some((r) => r.skill === SKILL_KEY);
    const verdict = await ws.a.raw('manager', 'POST', `/api/employee-skills/${mine?.id}/verify`);
    expect(verdict.status).toBe(seen ? 201 : 404);

    const expire = await clickOpening(page, page.getByRole('row').filter({ hasText: SKILL }).getByRole('button', { name: /^Expire /i }), /^Expire skill/);
    await field(expire, 'Last day').fill('2026-12-31');
    await expire.getByRole('button', { name: 'Expire skill' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect.poll(async () => (await held('hr', ws.a.employeeIds.employee)).find((r) => r.skill === SKILL_KEY)?.effectiveTo, { timeout: 30_000 }).toBe('2026-12-31');
    noConsoleProblems('skills lifecycle');
  });

  test('an employee sees the catalogue and their own skills and has no way to change either', async () => {
    test.setTimeout(240_000);
    const page = await openAs('employee', '/work/skills');
    await expect(page.getByRole('heading', { name: 'Skills', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const row = page.getByRole('row').filter({ hasText: SKILL });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Add skill|Verify|Revoke|Edit|Expire|Delete/ })).toHaveCount(0);
    const refused = await ws.a.raw('employee', 'POST', '/api/skills', { name: `nope ${RUN}` });
    expect(refused.status).toBe(403);
    const cat = await openAs('employee', '/work/skills/catalogue');
    await expect(cat.getByRole('heading', { name: 'Skill catalogue', level: 2 })).toBeVisible({ timeout: 60_000 });
    await expect(cat.getByRole('row').filter({ hasText: SKILL })).toBeVisible({ timeout: 60_000 });
    await expect(cat.getByRole('button', { name: /Add skill|Edit |Archive |Edit scale/ })).toHaveCount(0);
    noConsoleProblems('skills employee');
  });

  test('legacy free-text rows are mapped onto the catalogue and the mapping is reversed', async () => {
    test.setTimeout(420_000);
    const made = await ws.a.raw('hr', 'POST', '/api/employee-skills', {
      employeeId: ws.a.employeeIds.employee,
      skill: LEGACY,
      proficiency: 'BEGINNER',
      effectiveFrom: '2025-06-01',
    });
    expect(made.status).toBe(201);
    const page = await openAs('hr', '/work/skills/catalogue');
    const mapButton = page.getByRole('button', { name: `Map ${LEGACY}` });
    await expect(mapButton).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, mapButton, new RegExp(`^Map ${LEGACY}`));
    await dialog.getByRole('button', { name: 'Map skill' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a skill.');
    await chooseSettled(page, dialog, 'Catalogue skill', SKILL);
    await dialog.getByRole('button', { name: 'Map skill' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: `Reverse ${LEGACY}` })).toBeVisible({ timeout: 30_000 });
    let rows = await held('hr', ws.a.employeeIds.employee);
    expect(rows.filter((r) => r.skill === LEGACY)).toHaveLength(0);
    expect(rows.filter((r) => r.skill === SKILL_KEY).length).toBeGreaterThanOrEqual(2);

    const reverse = await clickOpening(page, page.getByRole('button', { name: `Reverse ${LEGACY}` }), 'Reverse mapping');
    await reverse.getByRole('button', { name: 'Reverse mapping' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    rows = await held('hr', ws.a.employeeIds.employee);
    expect(rows.filter((r) => r.skill === LEGACY)).toHaveLength(1);
    noConsoleProblems('legacy mapping');
  });

  test('the scale editor refuses a duplicate level name', async () => {
    test.setTimeout(240_000);
    const page = await openAs('hr', '/work/skills/catalogue');
    const edit = await clickOpening(page, page.getByRole('button', { name: 'Edit scale' }), 'Proficiency scale');
    await field(edit, 'Level 2 name').fill('novice');
    await edit.getByRole('button', { name: 'Save scale' }).click();
    await expect(edit.getByRole('alert')).toContainText('Two levels share a name.');
    await edit.getByRole('button', { name: 'Cancel' }).click();
    noConsoleProblems('scale editor');
  });

  test('widths and axe hold on both screens for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      for (const path of ['/work/skills', '/work/skills/catalogue']) {
        const page = await openAs(role, path);
        const heading = page.getByRole('heading', { level: 2 }).first();
        await expect(heading).toBeVisible({ timeout: 60_000 });
        for (const pass of [1, 2]) {
          await checkWidths(page, `${path} (${role}, pass ${pass})`, async () => {
            await expect(heading).toBeVisible();
          });
        }
        noConsoleProblems(`${path} ${role}`);
      }
    }
  });
});
