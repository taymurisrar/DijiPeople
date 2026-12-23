import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, field, newTenantTarget, RUN, WEB, ymd } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow BA - DP-MASTER WP-31.S2. KPI assignment (/work/kpi-assignments) driven through the real UI
 * of apps/web, with the persisted outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and skips
 * loudly without it.
 *
 * Journey: HR gives an employee a two-KPI scorecard (weights that total 90 are refused with the
 * running total shown, then 100 saves with targets and dates), starts a second window that
 * overlaps the first (refused with the conflict, then replaced on purpose: the old window ends the
 * day before and is otherwise untouched); the employee sees only their own scorecard and no
 * authoring control, and the API refuses their write and a look at anyone else's. Every page is
 * checked at 390, 768 and 1280 px for sideways scroll and critical/serious axe violations (twice
 * in a row) and fails on a console error.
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

const PATH = '/work/kpi-assignments';
const FIRST = `Coverage ${RUN}`;
const SECOND = `Response ${RUN}`;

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
async function chooseSettled(page: Page, scope: Page | Locator, label: string, option: string | RegExp, nth = 0) {
  await expect(async () => {
    await scope.getByRole('combobox', { name: new RegExp(`^${label}`) }).nth(nth).click();
    await page.getByRole('option', { name: option }).first().click({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
}

function noConsoleProblems(what: string) {
  expect(consoleProblems.splice(0), `${what}: console errors`).toEqual([]);
}

type ApiAssignment = { definitionId: string; name: string; weight: number; effectiveFrom: string; effectiveTo: string | null; state: string; target: { targetValue: number | null } | null };

test.describe('Flow BA - KPI assignments', () => {
  test.describe.configure({ mode: 'serial' });
  let employee = { id: '', first: '', last: '' };
  let hrEmployeeId = '';
  const ids = { first: '', second: '' };

  const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const stored = async () =>
    withGuiDb(async (db) =>
      (
        await db.query(
          `select a."weight"::float as weight, to_char(a."effectiveFrom",'YYYY-MM-DD') as "from", to_char(a."effectiveTo",'YYYY-MM-DD') as "to", a."cancelledAt" is not null as cancelled, d.name, t."targetValue"::float as target
             from "KpiAssignment" a join "KpiDefinition" d on d.id = a."definitionId" left join "KpiTarget" t on t."assignmentId" = a.id
            where a."employeeId" = $1 and d.name ilike $2 order by a."effectiveFrom", d.name`,
          [employee.id, `%${RUN}%`],
        )
      ).rows as Array<{ weight: number; from: string; to: string | null; cancelled: boolean; name: string; target: number | null }>,
    );
  const makeKpi = async (name: string) => {
    const made = (await ws.a.api('hr', 'POST', '/api/kpi/definitions', {
      name,
      expression: 'ratio(workforce.active_headcount, workforce.headcount) * 100',
      unit: 'PERCENT',
      direction: 'HIGHER_IS_BETTER',
      frequency: 'MONTHLY',
    })) as { kpi: { id: string } };
    await ws.a.api('hr', 'POST', `/api/kpi/definitions/${made.kpi.id}/publish`, {});
    return made.kpi.id;
  };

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
    const people = await withGuiDb(async (db) =>
      (
        await db.query(
          `select e.id, e."firstName", e."lastName", u.email from "Employee" e join "User" u on u.id = e."userId"
            where u.email in ('employee@dijipeople.local','hr@dijipeople.local')`,
        )
      ).rows as Array<{ id: string; firstName: string; lastName: string; email: string }>,
    );
    const mine = people.find((p) => p.email === 'employee@dijipeople.local');
    hrEmployeeId = people.find((p) => p.email === 'hr@dijipeople.local')?.id ?? '';
    employee = { id: mine?.id ?? '', first: mine?.firstName ?? '', last: mine?.lastName ?? '' };
    ids.first = await makeKpi(FIRST);
    ids.second = await makeKpi(SECOND);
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
      await attempt('flow BA rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "KpiAssignment" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiEligibilityRule" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiDefinitionVersion" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiDefinition" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW BA CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR assigns a scorecard: weights that do not total 100 are refused, then it saves', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'KPI assignments', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
    await expect(page.getByRole('button', { name: 'Edit scorecard', exact: true })).toBeVisible({ timeout: 30_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Edit scorecard', exact: true }), 'Edit scorecard');
    await field(dialog, 'Starts').fill(ymd(2));
    await dialog.getByRole('button', { name: 'Save scorecard', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a KPI for every row.');

    await chooseSettled(page, dialog, 'KPI', FIRST, 0);
    await field(dialog, 'Weight').first().fill('60');
    await field(dialog, 'Threshold').first().fill('70');
    await field(dialog, 'Target').first().fill('90');
    await field(dialog, 'Stretch').first().fill('95');
    await dialog.getByRole('button', { name: 'Add KPI', exact: true }).click();
    await chooseSettled(page, dialog, 'KPI', SECOND, 1);
    await field(dialog, 'Weight').nth(1).fill('30');
    await field(dialog, 'Target').nth(1).fill('80');
    await expect(dialog.getByRole('status').filter({ hasText: 'Total weight 90 of 100' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Save scorecard', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('The weights total 90; they must total 100.');
    expect(await stored()).toEqual([]);

    await field(dialog, 'Weight').nth(1).fill('40');
    await expect(dialog.getByRole('status').filter({ hasText: 'Total weight 100 of 100' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Save scorecard', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, FIRST)).toContainText('60%', { timeout: 30_000 });
    await expect(rowOf(page, SECOND)).toContainText('40%');
    const rows = await stored();
    expect(rows.map((r) => [r.name, r.weight, r.target, r.from, r.to, r.cancelled])).toEqual([
      [FIRST, 60, 90, ymd(2), null, false],
      [SECOND, 40, 80, ymd(2), null, false],
    ]);
    noConsoleProblems('scorecard save');
  });

  test('an overlapping window is refused with the reason, then replaced on purpose', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Edit scorecard', exact: true }), 'Edit scorecard');
    await expect(field(dialog, 'Weight').first()).toHaveValue('60', { timeout: 30_000 });
    await field(dialog, 'Starts').fill(ymd(5));
    await field(dialog, 'Target').first().fill('92');
    await dialog.getByRole('button', { name: 'Save scorecard', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('already has a scorecard', { timeout: 30_000 });
    expect(await stored()).toHaveLength(2);
    expect((await stored())[0].to).toBeNull();

    await dialog.getByRole('checkbox', { name: /Replace the scorecard already in force/ }).check();
    await dialog.getByRole('button', { name: 'Save scorecard', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const rows = await stored();
    expect(rows.map((r) => [r.name, r.weight, r.target, r.from, r.to])).toEqual([
      [FIRST, 60, 90, ymd(2), ymd(4)],
      [SECOND, 40, 80, ymd(2), ymd(4)],
      [FIRST, 60, 92, ymd(5), null],
      [SECOND, 40, 80, ymd(5), null],
    ]);
    noConsoleProblems('overlap resolution');
  });

  test('the employee sees only their own scorecard and cannot assign or look at anyone else', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'KPI assignments', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(rowOf(page, FIRST).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Edit scorecard', exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^Employee/ })).toHaveCount(0);
    await expect(page.getByText('Eligibility', { exact: true })).toHaveCount(0);
    const mine = (await ws.a.api('employee', 'GET', '/api/kpi/assignments?includeInactive=true')) as { assignments: ApiAssignment[] };
    expect(mine.assignments.filter((a) => a.name.includes(RUN))).toHaveLength(4);
    const peeking = await ws.a.raw('employee', 'GET', `/api/kpi/assignments?employeeId=${hrEmployeeId}`);
    expect(peeking.status).toBe(404);
    const refused = await ws.a.raw('employee', 'PUT', '/api/kpi/scorecards', {
      employeeId: employee.id,
      effectiveFrom: ymd(9),
      items: [{ definitionId: ids.first, weight: 100, targetValue: 1 }],
    });
    expect(refused.status).toBe(403);
    expect((await stored()).filter((r) => r.from === ymd(9))).toEqual([]);
    noConsoleProblems('employee view');
  });

  test('widths and axe hold for the employee and HR, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'KPI assignments', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role === 'hr') {
        await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
      }
      await expect(rowOf(page, FIRST).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          await page.waitForTimeout(600);
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
