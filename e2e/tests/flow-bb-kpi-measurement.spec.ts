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
 * Flow BB - DP-MASTER WP-31.S3. KPI measurement (/work/kpi-measurement) driven through the real UI
 * of apps/web, with the persisted outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and skips
 * loudly without it.
 *
 * Journey: HR binds a draft KPI to the "work items completed" source (a missing minimum is refused
 * before anything is sent, then the binding saves with a complexity weight), the KPI is published
 * and given to an employee; with two completed items the result reads Not available with the
 * reason, never zero; a third item makes it available with the weighted value, the observations
 * behind it and the weight applied; the employee sees only their own result and no authoring
 * control, and the API refuses their write and a look at anyone else's. Every page is checked at
 * 390, 768 and 1280 px for sideways scroll and critical/serious axe violations (twice in a row)
 * and fails on a console error.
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

const PATH = '/work/kpi-measurement';
const NAME = `Throughput ${RUN}`;
const WORK_TYPE = `routine-${RUN}`.toLowerCase();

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

type ApiMeasurement = { name: string; status: string; value: number | null; reason: string | null };

test.describe('Flow BB - KPI measurement', () => {
  test.describe.configure({ mode: 'serial' });
  let employee = { id: '', first: '', last: '' };
  let hrEmployeeId = '';
  let tenantId = '';
  const ids = { definition: '', version: '' };

  const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const storedBinding = async () =>
    withGuiDb(async (db) =>
      (
        await db.query(
          `select b."sourceKey", b."minSampleSize", b."evidenceRequirement"::text as "evidence", b."complexityWeights" as weights
             from "KpiSourceBinding" b where b."definitionVersionId" = $1`,
          [ids.version],
        )
      ).rows as Array<{ sourceKey: string; minSampleSize: number; evidence: string; weights: Record<string, number> | null }>,
    );
  const completeItem = async (daysAgo: number) =>
    withGuiDb(async (db) => {
      await db.query(
        `insert into "WorkItem" (id, "tenantId", kind, title, status, "ownerEmployeeId", "workTypeKey", "completedAt", "updatedAt")
         values (gen_random_uuid()::text, $1, 'TASK', $2, 'DONE', $3, $4, now() - ($5 || ' days')::interval, now())`,
        [tenantId, `Item ${RUN} ${daysAgo}`, employee.id, WORK_TYPE, String(daysAgo)],
      );
    });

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
          `select e.id, e."firstName", e."lastName", u.email, e."tenantId" from "Employee" e join "User" u on u.id = e."userId"
            where u.email in ('employee@dijipeople.local','hr@dijipeople.local')`,
        )
      ).rows as Array<{ id: string; firstName: string; lastName: string; email: string; tenantId: string }>,
    );
    const mine = people.find((p) => p.email === 'employee@dijipeople.local');
    hrEmployeeId = people.find((p) => p.email === 'hr@dijipeople.local')?.id ?? '';
    employee = { id: mine?.id ?? '', first: mine?.firstName ?? '', last: mine?.lastName ?? '' };
    tenantId = mine?.tenantId ?? '';
    const made = (await ws.a.api('hr', 'POST', '/api/kpi/definitions', {
      name: NAME,
      sourceKind: 'MEASUREMENT_SOURCE',
      unit: 'COUNT',
      direction: 'HIGHER_IS_BETTER',
      frequency: 'MONTHLY',
    })) as { kpi: { id: string }; versions: Array<{ id: string }> };
    ids.definition = made.kpi.id;
    ids.version = made.versions[0].id;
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
      await attempt('flow BB rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "WorkItem" where title ilike $1', [like]);
          await db.query('delete from "KpiAssignment" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiSourceBinding" where "definitionVersionId" in (select v.id from "KpiDefinitionVersion" v join "KpiDefinition" d on d.id = v."definitionId" where d.name ilike $1)', [like]);
          await db.query('delete from "KpiDefinitionVersion" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiDefinition" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW BB CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR binds a draft to a source: a missing minimum is refused, then it saves', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'KPI measurement', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await chooseSettled(page, page, 'KPI', NAME);
    await expect(page.getByRole('combobox', { name: /^Source/ })).toBeVisible({ timeout: 30_000 });
    await chooseSettled(page, page, 'Source', /Work items completed/);
    await page.getByRole('button', { name: 'Save source', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Enter the fewest observations' })).toBeVisible();
    expect(await storedBinding()).toEqual([]);

    await field(page, 'Fewest observations').fill('3');
    await page.getByRole('button', { name: 'Add a work type', exact: true }).click();
    await field(page, 'Work type').fill(WORK_TYPE);
    await field(page, 'Weight').fill('2');
    await page.getByRole('button', { name: 'Save source', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible({ timeout: 30_000 });
    const rows = await storedBinding();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceKey: 'work.completed_items', minSampleSize: 3, evidence: 'RECORDED_OR_VERIFIED' });
    expect(rows[0].weights).toEqual({ [WORK_TYPE]: 2 });
    noConsoleProblems('bind a source');

    // Published, then given to the employee from a window that began before the evidence.
    await ws.a.api('hr', 'POST', `/api/kpi/definitions/${ids.definition}/publish`, {});
    await withGuiDb(async (db) => {
      await db.query(
        `insert into "KpiAssignment" (id, "tenantId", "employeeId", "definitionId", "definitionVersionId", weight, "effectiveFrom", "updatedAt")
         values (gen_random_uuid()::text, $1, $2, $3, $4, 100, current_date - 40, now())`,
        [tenantId, employee.id, ids.definition, ids.version],
      );
    });
  });

  test('two completed items read Not available with the reason, a third makes the weighted value', async () => {
    test.setTimeout(420_000);
    await completeItem(2);
    await completeItem(3);
    const page = await openAs('hr', PATH);
    await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
    const row = rowOf(page, NAME);
    await expect(row).toContainText('Not available', { timeout: 60_000 });
    await expect(row).toContainText('Too few observations');
    await expect(row).toContainText('2 of at least 3');
    await expect(row).not.toContainText(/^0$/);
    const early = (await ws.a.api('hr', 'GET', `/api/kpi/sources/measurements?employeeId=${employee.id}&from=${ymd(-30)}&to=${ymd(1)}`)) as { measurements: ApiMeasurement[] };
    expect(early.measurements.find((m) => m.name === NAME)).toMatchObject({ status: 'NOT_AVAILABLE', value: null, reason: 'INSUFFICIENT_SAMPLE' });

    await completeItem(4);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
    const now = rowOf(page, NAME);
    await expect(now).toContainText('3 of at least 3', { timeout: 60_000 });
    // Three items at the stated weight of 2.
    await expect(now.getByRole('cell').filter({ hasText: /^6$/ })).toBeVisible();
    await expect(now).toContainText(`${WORK_TYPE} x2 (3)`);
    await expect(now).toContainText('Recorded');
    noConsoleProblems('measurement');
  });

  test('the employee sees only their own result and cannot author or look at anyone else', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'KPI measurement', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(rowOf(page, NAME).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('combobox', { name: /^Employee/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save source', exact: true })).toHaveCount(0);
    await expect(page.getByText('Measurement source', { exact: true })).toHaveCount(0);
    const from = ymd(-30);
    const to = ymd(1);
    const mine = (await ws.a.api('employee', 'GET', `/api/kpi/sources/measurements?from=${from}&to=${to}`)) as { measurements: ApiMeasurement[] };
    expect(mine.measurements.find((m) => m.name === NAME)).toMatchObject({ status: 'AVAILABLE', value: 6 });
    const peeking = await ws.a.raw('employee', 'GET', `/api/kpi/sources/measurements?employeeId=${hrEmployeeId}&from=${from}&to=${to}`);
    expect(peeking.status).toBe(404);
    const refused = await ws.a.raw('employee', 'PUT', `/api/kpi/sources/bindings/${ids.version}`, {
      sourceKey: 'work.completed_items',
      evidenceRequirement: 'RECORDED_OR_VERIFIED',
      minSampleSize: 1,
    });
    expect(refused.status).toBe(403);
    expect(await storedBinding()).toHaveLength(1);
    expect((await storedBinding())[0].minSampleSize).toBe(3);
    noConsoleProblems('employee view');
  });

  test('widths and axe hold for the employee and HR, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'KPI measurement', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role === 'hr') {
        await chooseSettled(page, page, 'Employee', new RegExp(`${employee.first} ${employee.last}`));
      }
      await expect(rowOf(page, NAME).first()).toBeVisible({ timeout: 60_000 });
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
