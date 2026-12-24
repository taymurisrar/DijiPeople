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
 * Flow AY - DP-MASTER WP-31.S1. KPI definitions (/work/kpis) driven through the real UI of
 * apps/web, with the persisted outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and skips
 * loudly without it.
 *
 * Journey: HR creates a KPI (an empty name, an empty formula and a formula that mixes units are each
 * refused with a reason), publishes it, tries sample values (a zero divisor and a missing value read
 * "Not available", never zero), starts a second version which retires the first without touching it;
 * the employee reads the published definition, sees no draft and no authoring control, and is
 * refused a write. Every page is checked at 390, 768 and 1280 px for sideways scroll and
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

const PATH = '/work/kpis';
const NAME = `Staffed share ${RUN}`;
const DRAFT_ONLY = `Draft only ${RUN}`;
const FORMULA = 'ratio(workforce.active_headcount, workforce.headcount) * 100';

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

type ApiKpi = { id: string; name: string; publishedVersion: number | null; hasDraft: boolean };
type ApiVersion = { version: number; status: string; expression: string | null; unit: string };

test.describe('Flow AY - KPI definitions', () => {
  test.describe.configure({ mode: 'serial' });
  let kpiId = '';

  const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const definitions = async (role: 'hr' | 'employee') =>
    ((await ws.a.api(role, 'GET', '/api/kpi/definitions?includeArchived=true')) as { kpis: ApiKpi[] }).kpis;
  const versionsOf = async (id: string) =>
    ((await ws.a.api('hr', 'GET', `/api/kpi/definitions/${id}`)) as { versions: ApiVersion[] }).versions;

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
      await attempt('flow AY rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "KpiDefinitionVersion" where "definitionId" in (select id from "KpiDefinition" where name ilike $1)', [like]);
          await db.query('delete from "KpiDefinition" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AY CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR creates a KPI with a reason for every refusal, then publishes it', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'KPI definitions', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New KPI', exact: true }), 'New KPI');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the KPI a name.');
    await field(dialog, 'Name').fill(NAME);
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Write a formula.');

    // A formula that mixes headcount with minutes is refused at the check, with both units named.
    await field(dialog, 'Formula').fill('workforce.headcount + attendance.total_worked_minutes');
    await dialog.getByRole('button', { name: 'Check formula', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('the same unit', { timeout: 30_000 });

    await field(dialog, 'Formula').fill(FORMULA);
    await dialog.getByRole('button', { name: 'Check formula', exact: true }).click();
    await expect(dialog.getByRole('status').filter({ hasText: 'The formula is valid.' })).toBeVisible({ timeout: 30_000 });
    await chooseSettled(page, dialog, 'Unit', 'Minutes');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toContainText('cannot be published yet', { timeout: 30_000 });
    await chooseSettled(page, dialog, 'Unit', 'Percent');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });

    const row = rowOf(page, NAME);
    await expect(row).toContainText('Draft', { timeout: 30_000 });
    const stored = (await definitions('hr')).find((k) => k.name === NAME);
    expect(stored).toMatchObject({ publishedVersion: null, hasDraft: true });
    kpiId = stored?.id ?? '';
    expect((await versionsOf(kpiId))[0]).toMatchObject({ version: 1, status: 'DRAFT', expression: FORMULA, unit: 'PERCENT' });

    const publish = await clickOpening(page, row.getByRole('button', { name: 'Publish', exact: true }), `Publish ${NAME}`);
    await publish.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, NAME)).toContainText('Published v1', { timeout: 30_000 });
    expect((await versionsOf(kpiId))[0]).toMatchObject({ version: 1, status: 'PUBLISHED', expression: FORMULA });

    // A KPI left as a draft stays a draft; the employee will not see it.
    const second = await clickOpening(page, page.getByRole('button', { name: 'New KPI', exact: true }), 'New KPI');
    await field(second, 'Name').fill(DRAFT_ONLY);
    await field(second, 'Formula').fill('workforce.headcount');
    await chooseSettled(page, second, 'Unit', 'Count');
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, DRAFT_ONLY)).toContainText('Draft', { timeout: 30_000 });
    noConsoleProblems('KPI creation');
  });

  test('HR tries values, then publishes a second version that retires the first untouched', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    const row = rowOf(page, NAME);
    const tryValues = await clickOpening(page, row.getByRole('button', { name: 'Try values', exact: true }), `Try values: ${NAME}`);
    await field(tryValues, 'workforce.active_headcount').fill('45');
    await field(tryValues, 'workforce.headcount').fill('60');
    await tryValues.getByRole('button', { name: 'Evaluate', exact: true }).click();
    await expect(tryValues.getByRole('status').filter({ hasText: '75%' })).toBeVisible({ timeout: 30_000 });
    await field(tryValues, 'workforce.headcount').fill('0');
    await tryValues.getByRole('button', { name: 'Evaluate', exact: true }).click();
    await expect(tryValues.getByRole('status').filter({ hasText: 'Divides by zero' })).toBeVisible({ timeout: 30_000 });
    await field(tryValues, 'workforce.headcount').fill('');
    await tryValues.getByRole('button', { name: 'Evaluate', exact: true }).click();
    await expect(tryValues.getByRole('status').filter({ hasText: 'A value is missing' })).toBeVisible({ timeout: 30_000 });
    await tryValues.getByRole('button', { name: 'Cancel', exact: true }).click();

    const editor = await clickOpening(page, rowOf(page, NAME).getByRole('button', { name: 'New version', exact: true }), `Edit ${NAME}`);
    await expect(field(editor, 'Formula')).toHaveValue(FORMULA, { timeout: 30_000 });
    await field(editor, 'Formula').fill('workforce.active_headcount');
    await chooseSettled(page, editor, 'Unit', 'Count');
    await editor.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, NAME)).toContainText('Draft open', { timeout: 30_000 });
    const publish = await clickOpening(page, rowOf(page, NAME).getByRole('button', { name: 'Publish', exact: true }), `Publish ${NAME}`);
    await publish.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(rowOf(page, NAME)).toContainText('Published v2', { timeout: 30_000 });

    const stored = await versionsOf(kpiId);
    expect(stored.find((v) => v.version === 1)).toMatchObject({ status: 'RETIRED', expression: FORMULA, unit: 'PERCENT' });
    expect(stored.find((v) => v.version === 2)).toMatchObject({ status: 'PUBLISHED', expression: 'workforce.active_headcount', unit: 'COUNT' });

    const history = await clickOpening(page, rowOf(page, NAME).getByRole('button', { name: 'Versions', exact: true }), `Versions: ${NAME}`);
    await expect(history).toContainText('Version 1');
    await expect(history).toContainText('Retired');
    await expect(history).toContainText(FORMULA);
    noConsoleProblems('KPI versions');
  });

  test('the employee reads the published definition, sees no draft and cannot write', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'KPI definitions', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(rowOf(page, NAME).first()).toContainText('Published v2', { timeout: 60_000 });
    await expect(rowOf(page, DRAFT_ONLY)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New KPI', exact: true })).toHaveCount(0);
    await expect(rowOf(page, NAME).getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
    const seen = await definitions('employee');
    expect(seen.map((k) => k.name)).toContain(NAME);
    expect(seen.map((k) => k.name)).not.toContain(DRAFT_ONLY);
    const refused = await ws.a.raw('employee', 'POST', '/api/kpi/definitions', { name: `Nope ${RUN}`, expression: '1' });
    expect(refused.status).toBe(403);
    const draftId = (await definitions('hr')).find((k) => k.name === DRAFT_ONLY)?.id ?? '';
    expect((await ws.a.raw('employee', 'GET', `/api/kpi/definitions/${draftId}`)).status).toBe(404);
    noConsoleProblems('employee KPI view');
  });

  test('widths and axe hold for the employee, the manager and HR, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'manager', 'hr'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'KPI definitions', level: 2, exact: true });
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
