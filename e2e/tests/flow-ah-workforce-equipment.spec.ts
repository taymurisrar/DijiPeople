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
 * Flow AH - DP-MASTER WP-14.S1. Workforce equipment on the asset register
 * (/work/assets) driven through the real UI of apps/web, with the persisted outcome
 * asserted beside every visible one. Environment as Flow AB (docs/development/work-gui-stack.md);
 * needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR registers a laptop with kind, serial, condition and purchase cost; the manager
 * (no cost privilege) sees the same asset with no cost and a register dialog without cost
 * fields; the manager issues it to the demo employee, transfers it to the manager and takes it
 * back as damaged, and the history dialog lists the transfer and the return; the employee
 * reads only the assets they hold. Every page is checked at 390, 768 and 1280 px for sideways
 * scroll and critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every asset carries RUN in its code; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const KEY = `LT-${RUN}`;
const NAME = `Laptop ${RUN}`;
const SERIAL = `SN-${RUN}`;
const PATH = '/work/assets';

type AssetRow = Record<string, unknown> & { id: string; version: number };
type Holder = { id: string; assigneeKind: string; endReason: string | null; returnedCondition: string | null; transferFromId: string | null };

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

const byKey = async (role: 'employee' | 'manager' | 'hr') => {
  const page = (await ws.a.api(role, 'GET', `/api/work-assets?q=${encodeURIComponent(KEY)}&take=50`)) as { items: AssetRow[] };
  return page.items.find((a) => a.key === KEY);
};

test.describe('Flow AH - workforce equipment', () => {
  test.describe.configure({ mode: 'serial' });
  let assetId = '';
  let holderName = '';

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
    const who = (await ws.a.api('hr', 'GET', `/api/employees/${ws.a.employeeIds.manager}`)) as {
      firstName?: string;
      lastName?: string;
      fullName?: string;
    };
    holderName = who.fullName ?? `${who.firstName ?? ''} ${who.lastName ?? ''}`.trim();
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
      await attempt('flow AH rows', () =>
        withGuiDb(async (db) => {
          const mine = `(select id from "WorkAsset" where key = $1)`;
          await db.query(`update "WorkAssetAssignment" set "transferFromId" = null where "assetId" in ${mine}`, [KEY]);
          await db.query(`delete from "WorkAssetAssignment" where "assetId" in ${mine}`, [KEY]);
          await db.query('delete from "WorkAsset" where key = $1', [KEY]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AH CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR registers a laptop with serial, condition and cost; the manager sees no cost anywhere', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Assets', level: 2 })).toBeVisible({ timeout: 60_000 });
    const create = await clickOpening(page, page.getByRole('button', { name: 'Register asset', exact: true }), 'Register asset');
    await field(create, 'Code').fill(KEY);
    await field(create, 'Name').fill(NAME);
    await chooseSettled(page, create, 'Kind', 'Laptop');
    await field(create, 'Serial number').fill(SERIAL);
    await chooseSettled(page, create, 'Condition', 'New');
    await field(create, 'Purchase cost').fill('1250.50');
    await field(create, 'Currency code').fill('qar');
    await field(create, 'Supplier').fill(`Acme IT ${RUN}`);
    await create.getByRole('button', { name: 'Register asset', exact: true }).click();
    await expect(create).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Laptop');
    await expect(row).toContainText(SERIAL);
    const stored = await byKey('hr');
    expect(stored, 'the asset persisted').toBeTruthy();
    assetId = stored!.id;
    expect(stored).toMatchObject({ kind: 'LAPTOP', serialNumber: SERIAL, condition: 'NEW', purchaseCost: '1250.5', currencyCode: 'QAR' });

    const asSeenByManager = await byKey('manager');
    expect(asSeenByManager).toMatchObject({ kind: 'LAPTOP', serialNumber: SERIAL });
    expect(Object.keys(asSeenByManager!)).not.toContain('purchaseCost');
    expect(JSON.stringify(asSeenByManager)).not.toMatch(/1250|QAR|Acme/);
    const mgr = await openAs('manager', PATH);
    const mgrDialog = await clickOpening(mgr, mgr.getByRole('button', { name: 'Register asset', exact: true }), 'Register asset');
    await expect(mgrDialog.getByLabel(/^Purchase cost/)).toHaveCount(0);
    await mgrDialog.getByRole('button', { name: 'Close', exact: true }).click();
    noConsoleProblems('register laptop');
  });

  test('HR issues, transfers and takes the laptop back as damaged; history keeps every step', async () => {
    test.setTimeout(480_000);
    const page = await openAs('hr', PATH);
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toBeVisible({ timeout: 60_000 });

    const assign = await clickOpening(page, row.getByRole('button', { name: `Assign asset: ${NAME}` }), `Assign asset: ${NAME}`);
    await chooseSettled(page, assign, 'Assign to', 'Person');
    await chooseSettled(page, assign, 'Assignee', /Demo Employee/);
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(assign).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText(/Person: Demo Employee/, { timeout: 30_000 });
    // The condition handed over defaults to the recorded one.
    let history = (await ws.a.api('hr', 'GET', `/api/work-assets/${assetId}/assignments`)) as { items: Holder[] };
    expect(history.items).toHaveLength(1);

    const transfer = await clickOpening(page, row.getByRole('button', { name: `Transfer asset: ${NAME}` }), `Transfer asset: ${NAME}`);
    await chooseSettled(page, transfer, 'Transfer to', 'Person');
    await chooseSettled(page, transfer, 'New holder', holderName);
    await chooseSettled(page, transfer, 'Condition leaving', 'Fair');
    await transfer.getByRole('button', { name: 'Transfer', exact: true }).click();
    await expect(transfer).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText(holderName, { timeout: 30_000 });

    const back = await clickOpening(page, row.getByRole('button', { name: `Return asset: ${NAME}` }), `Return asset: ${NAME}`);
    await expect(back.getByRole('button', { name: 'Record return', exact: true })).toBeVisible();
    await back.getByRole('button', { name: 'Record return', exact: true }).click();
    await expect(back.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // a condition is required
    await chooseSettled(page, back, 'Condition returned', 'Damaged');
    await field(back, 'Note').fill(`Cracked screen ${RUN}`);
    await back.getByRole('button', { name: 'Record return', exact: true }).click();
    await expect(back).toBeHidden({ timeout: 30_000 });
    await expect(row.getByRole('button', { name: `Assign asset: ${NAME}` })).toBeVisible({ timeout: 30_000 });

    history = (await ws.a.api('hr', 'GET', `/api/work-assets/${assetId}/assignments`)) as { items: Holder[] };
    expect(history.items).toHaveLength(2);
    const [latest, earliest] = history.items;
    expect(earliest).toMatchObject({ endReason: 'TRANSFERRED', returnedCondition: 'FAIR' });
    expect(latest).toMatchObject({ endReason: 'RETURNED', returnedCondition: 'DAMAGED', transferFromId: earliest.id });
    const asset = await byKey('hr');
    expect(asset).toMatchObject({ condition: 'DAMAGED', currentAssignment: null });

    const dialog = await clickOpening(page, row.getByRole('button', { name: `History: ${NAME}` }), `History: ${NAME}`);
    await expect(dialog.getByText('Transferred')).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText('Returned')).toBeVisible();
    await expect(dialog.getByText(`Cracked screen ${RUN}`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
    noConsoleProblems('issue transfer return');
  });

  test('an employee reads only what they hold and cannot keep the register', async () => {
    test.setTimeout(240_000);
    // Issue it again so the employee holds exactly this asset.
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/assignments`, {
      assigneeKind: 'EMPLOYEE',
      assigneeId: ws.a.employeeIds.employee,
    });
    const own = (await ws.a.api('employee', 'GET', '/api/work-assets?take=100')) as { items: AssetRow[]; total: number };
    expect(own.items.map((a) => a.id)).toContain(assetId);
    expect(own.items.every((a) => !('purchaseCost' in a))).toBe(true);
    expect((await ws.a.raw('employee', 'POST', '/api/work-assets', { key: `NO-${RUN}`, name: `Nope ${RUN}` })).status).toBe(403);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('row').filter({ hasText: NAME })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Register asset', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Transfer asset: ${NAME}` })).toHaveCount(0);
    noConsoleProblems('employee assets');
  });

  test('widths and axe hold for HR and the manager, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'manager'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Assets', level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: NAME }).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
