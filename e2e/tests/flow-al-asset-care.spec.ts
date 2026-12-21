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
 * Flow AL - DP-MASTER WP-14.S5. Equipment care. The employee reports their laptop damaged
 * (/work/my-assets); a high-severity report raises one incident and marks the asset damaged;
 * HR closes it as repaired (/work/asset-reports) and the asset reads good again; HR adds a
 * recurring maintenance plan (/work/asset-schedules), plans the due maintenance and switches
 * the plan off. The persisted records are asserted beside every visible outcome. Widths
 * 390/768/1280 and axe (twice in a row). Needs E2E_DATABASE_URL.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const KEY = `AL-${RUN}`;
const ASSET = `Care laptop ${RUN}`;
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const MY = '/work/my-assets';
const REPORTS = '/work/asset-reports';
const PLANS = '/work/asset-schedules';

type Report = { id: string; status: string; outcome: string | null; incidentId: string | null; version: number };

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

test.describe('Flow AL - equipment care', () => {
  test.describe.configure({ mode: 'serial' });
  let assetId = '';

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
    const asset = (await ws.a.api('hr', 'POST', '/api/work-assets', {
      key: KEY,
      name: ASSET,
      kind: 'LAPTOP',
      condition: 'GOOD',
      ownerEmployeeId: ws.a.employeeIds.hr,
      warrantyExpiresOn: iso(10),
    })) as { id: string };
    assetId = asset.id;
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/assignments`, { assigneeKind: 'EMPLOYEE', assigneeId: ws.a.employeeIds.employee });
    for (const path of [MY, REPORTS, PLANS]) {
      const warm = await ws.a.contexts.hr.newPage();
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
      await warm.close();
    }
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
      await attempt('flow AL rows', () =>
        withGuiDb(async (db) => {
          const mine = '(select id from "WorkAsset" where key = $1)';
          await db.query('delete from "WorkIncident" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAssetReport" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAssetReminder" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAssetMaintenance" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAssetMaintenanceSchedule" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAssetAssignment" where "assetId" in ' + mine, [KEY]);
          await db.query('delete from "WorkAsset" where key = $1', [KEY]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AL CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const reports = async () =>
    ((await ws.a.api('hr', 'GET', `/api/work-asset-reports?assetId=${assetId}`)) as { items: Report[] }).items;
  const asset = async () =>
    (await ws.a.api('hr', 'GET', `/api/work-assets/${assetId}`)) as { condition: string };

  test('the holder reports the laptop damaged; one incident is raised and the asset reads damaged', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', MY);
    await expect(page.getByRole('heading', { name: 'My assets', level: 2 })).toBeVisible({ timeout: 60_000 });
    const row = page.getByRole('row').filter({ hasText: ASSET });
    await expect(row).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, row.getByRole('button', { name: `Report a problem: ${ASSET}` }), `Report a problem: ${ASSET}`);
    await dialog.getByRole('button', { name: 'Send report', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // nothing described yet
    await chooseSettled(page, dialog, 'How serious', 'High');
    await dialog.getByLabel(/^Details/).fill(`The screen cracked when the bag fell ${RUN}`);
    await dialog.getByRole('button', { name: 'Send report', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const list = await reports();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'OPEN', outcome: null });
    expect(list[0].incidentId).toBeTruthy();
    expect((await asset()).condition).toBe('DAMAGED');
    expect((await ws.a.raw('manager', 'POST', '/api/work-asset-reports', { assetId, kind: 'LOSS', severity: 'LOW', description: 'Not mine to report on', occurredOn: iso(0) })).status).toBe(404);
    noConsoleProblems('report');
  });

  test('HR closes the report as repaired and the asset reads good again', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', REPORTS);
    await expect(page.getByRole('heading', { name: 'Asset reports', level: 2 })).toBeVisible({ timeout: 60_000 });
    const row = page.getByRole('row').filter({ hasText: ASSET });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Open');
    const dialog = await clickOpening(page, row.getByRole('button', { name: `Close report: ${ASSET}` }), `Close report: ${ASSET}`);
    await dialog.getByRole('button', { name: 'Close report', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // no outcome yet
    await chooseSettled(page, dialog, 'What became of it', 'Repaired');
    await dialog.getByLabel(/^Note/).fill('Screen replaced under warranty');
    await dialog.getByRole('button', { name: 'Close report', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Repaired', { timeout: 30_000 });
    const [closed] = await reports();
    expect(closed).toMatchObject({ status: 'CLOSED', outcome: 'REPAIRED' });
    expect((await asset()).condition).toBe('GOOD');
    expect((await ws.a.raw('employee', 'POST', `/api/work-asset-reports/${closed.id}/close`, { expectedVersion: closed.version, outcome: 'NO_ACTION', note: 'Employee tries' })).status).toBe(403);
    noConsoleProblems('close');
  });

  test('HR adds a maintenance plan, plans the due maintenance and switches the plan off', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PLANS);
    await expect(page.getByRole('heading', { name: 'Maintenance plans', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New plan', exact: true }), 'New maintenance plan');
    await dialog.getByRole('button', { name: 'Add plan', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // no asset yet
    await chooseSettled(page, dialog, 'Asset', new RegExp(KEY));
    await field(dialog, 'Plan name').fill(`Battery service ${RUN}`);
    await field(dialog, 'First due').fill(iso(3));
    await dialog.getByRole('button', { name: 'Add plan', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const title = `Battery service ${RUN}`;
    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Every 30 days');
    const plans = (await ws.a.api('hr', 'GET', `/api/work-asset-schedules?assetId=${assetId}`)) as { items: Array<{ id: string; nextDueOn: string; isActive: boolean }> };
    expect(plans.items).toHaveLength(1);
    expect(plans.items[0].nextDueOn.slice(0, 10)).toBe(iso(3));

    await page.getByRole('button', { name: 'Plan due maintenance', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /maintenance planned/ })).toBeVisible({ timeout: 30_000 });
    const planned = (await ws.a.api('hr', 'GET', `/api/work-assets/${assetId}/maintenance`)) as { items: Array<{ status: string; plannedFor: string }> } | Array<{ status: string; plannedFor: string }>;
    const list = Array.isArray(planned) ? planned : planned.items;
    expect(list.filter((m) => m.status === 'PLANNED' && m.plannedFor.slice(0, 10) === iso(3))).toHaveLength(1);
    await expect(row).toContainText(new RegExp('Every 30 days'));

    await expect(async () => {
      await row.getByRole('button', { name: `Switch off: ${title}` }).click({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
    await expect(row).toContainText('Switched off', { timeout: 30_000 });
    const after = (await ws.a.api('hr', 'GET', `/api/work-asset-schedules?assetId=${assetId}`)) as { items: Array<{ isActive: boolean; version: number }> };
    expect(after.items[0].isActive).toBe(false);
    expect((await ws.a.raw('employee', 'GET', '/api/work-asset-schedules')).status).toBe(403);
    noConsoleProblems('plans');
  });

  test('widths and axe hold on the three screens, twice in a row', async () => {
    test.setTimeout(560_000);
    for (const [role, path, title] of [
      ['employee', MY, 'My assets'],
      ['hr', REPORTS, 'Asset reports'],
      ['hr', PLANS, 'Maintenance plans'],
    ] as const) {
      const page = await openAs(role, path);
      const heading = page.getByRole('heading', { name: title, level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${path} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          await page.waitForTimeout(1_500);
        });
      }
      noConsoleProblems(`${path} ${role}`);
    }
  });
});
