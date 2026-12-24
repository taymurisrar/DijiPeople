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
 * Flow AK - DP-MASTER WP-14.S4. Clearance for a mover. HR opens a clearance case for the employee
 * (/work/clearance); the checklist lists the equipment they hold and the access they have, each
 * Open. Returning the asset and removing the access clear their items by themselves; the
 * remaining item is waived with a reason (HR only, never the person or their manager). Finishing
 * is refused while an item is open and succeeds once all are cleared or waived. The persisted
 * case is asserted beside every visible outcome. Widths 390/768/1280 and axe (twice in a row).
 * Needs E2E_DATABASE_URL.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const KEY = `AK-${RUN}`;
const NAME = `Clearance ${RUN}`;
const ASSET = `Clearance laptop ${RUN}`;
const EFFECTIVE = '2031-03-14';
const PATH = '/work/clearance';

type Case = { id: string; status: string; employeeName: string | null; ready: boolean; items: Array<{ id: string; kind: string; state: string; label: string }> };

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

test.describe('Flow AK - clearance', () => {
  test.describe.configure({ mode: 'serial' });
  let assetId = '';
  let resourceId = '';
  let requestId = '';
  let caseId = '';
  let firstName = '';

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
    const employeeId = ws.a.employeeIds.employee;
    firstName = await withGuiDb(async (db) => {
      const r = await db.query(`select "firstName" || ' ' || "lastName" as "firstName" from "Employee" where id = $1`, [employeeId]);
      return String(r.rows[0].firstName);
    });
    const asset = (await ws.a.api('hr', 'POST', '/api/work-assets', { key: KEY, name: ASSET, kind: 'LAPTOP' })) as { id: string };
    assetId = asset.id;
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/assignments`, { assigneeKind: 'EMPLOYEE', assigneeId: employeeId });
    const made = (await ws.a.api('hr', 'POST', '/api/access-resources', {
      key: KEY,
      name: NAME,
      kind: 'APPLICATION',
      ownerEmployeeId: ws.a.employeeIds.manager,
      provisionerEmployeeId: ws.a.employeeIds.hr,
    })) as { id: string };
    resourceId = made.id;
    const req = (await ws.a.api('employee', 'POST', '/api/access-requests', { resourceId, justification: `Clearance flow ${RUN}` })) as { id: string };
    requestId = req.id;
    await ws.a.api('manager', 'POST', `/api/access-requests/${requestId}/approve`, {});
    await ws.a.api('hr', 'POST', `/api/access-requests/${requestId}/start-provisioning`, {});
    await ws.a.api('hr', 'POST', `/api/access-requests/${requestId}/confirm-provisioned`, { reference: `CHG-${RUN}` });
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
      await attempt('flow AK rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "ClearanceException" where "itemId" in (select i.id from "ClearanceItem" i join "ClearanceCase" c on c.id = i."caseId" where c."separationKey" = $1)', [`TRANSFER:${EFFECTIVE}`]);
          await db.query('delete from "ClearanceItem" where "caseId" in (select id from "ClearanceCase" where "separationKey" = $1)', [`TRANSFER:${EFFECTIVE}`]);
          await db.query('delete from "ClearanceCase" where "separationKey" = $1', [`TRANSFER:${EFFECTIVE}`]);
          const mine = `(select id from "AccessResource" where key = $1)`;
          await db.query(`delete from "AccessRequestEvent" where "requestId" in (select id from "AccessRequest" where "resourceId" in ${mine})`, [KEY]);
          await db.query(`delete from "AccessRequest" where "resourceId" in ${mine}`, [KEY]);
          await db.query('delete from "AccessResource" where key = $1', [KEY]);
          await db.query('delete from "WorkAssetAssignment" where "assetId" in (select id from "WorkAsset" where key = $1)', [KEY]);
          await db.query('delete from "WorkAsset" where key = $1', [KEY]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AK CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const current = async () => (await ws.a.api('hr', 'GET', `/api/clearance/${caseId}`)) as Case;
  const stateOf = (c: Case, text: string) => c.items.find((i) => i.label.includes(text))?.state;

  test('HR opens a clearance for the mover; the checklist lists the asset and the access', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Clearance', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Open clearance', exact: true }).first(), 'Open clearance');
    await chooseSettled(page, dialog, 'Person', new RegExp(firstName.replace(' ', '.+')));
    await chooseSettled(page, dialog, 'Reason', 'Moving');
    await field(dialog, 'Effective on').fill(EFFECTIVE);
    await dialog.getByRole('button', { name: 'Open clearance', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const list = (await ws.a.api('hr', 'GET', '/api/clearance?take=100')) as { items: Case[] };
    const mine = list.items.find((c) => c.items.some((i) => i.label.includes(KEY)));
    expect(mine, JSON.stringify(list).slice(0, 1500)).toBeTruthy();
    caseId = mine!.id;
    const stored = await current();
    expect(stored.status).toBe('OPEN');
    expect(stateOf(stored, KEY)).toBe('OPEN');
    expect(stateOf(stored, NAME)).toBe('OPEN');
    const row = page.getByRole('row').filter({ hasText: 'Moving' }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    noConsoleProblems('open');
  });

  test('finishing is refused while anything is open; clearing the sources clears the items', async () => {
    test.setTimeout(420_000);
    expect((await ws.a.raw('hr', 'POST', `/api/clearance/${caseId}/complete`, {})).status).toBe(409);
    expect((await ws.a.raw('employee', 'POST', `/api/clearance/${caseId}/complete`, {})).status).toBe(403);
    expect((await ws.a.raw('manager', 'POST', `/api/clearance/${caseId}/items/${(await current()).items[0].id}/waive`, { reason: 'The manager cannot do this' })).status).toBe(403);
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/return`, { condition: 'GOOD' });
    expect(stateOf(await current(), KEY)).toBe('CLEARED');
    const page = await openAs('hr', PATH);
    const check = await (async () => {
      const name = (await current()).employeeName ?? '';
      const open = page.getByRole('button', { name: `Checklist: ${name}` }).first();
      return clickOpening(page, open, `Checklist: ${name}`);
    })();
    await expect(check.getByText(ASSET + ' (' + KEY + ')')).toBeVisible({ timeout: 30_000 });
    await expect(check.getByRole('button', { name: `Waive: ${NAME}` })).toBeVisible();
    await expect(check.getByRole('button', { name: 'Finish clearance' })).toHaveCount(0);
    const waive = await clickOpening(page, check.getByRole('button', { name: `Waive: ${NAME}` }), `Waive: ${NAME}`);
    await waive.getByRole('button', { name: 'Waive item', exact: true }).click();
    await expect(page.getByRole('dialog', { name: `Waive: ${NAME}` }).getByRole('alert').first()).toBeVisible({ timeout: 10_000 });
    await waive.getByLabel(/^Reason/).fill('Keeps the dashboard until the handover ends');
    await waive.getByRole('button', { name: 'Waive item', exact: true }).click();
    await expect(page.getByRole('dialog', { name: `Waive: ${NAME}` })).toBeHidden({ timeout: 30_000 });
    const after = await current();
    expect(stateOf(after, NAME)).toBe('WAIVED');
    noConsoleProblems('waive');
  });

  test('HR finishes the clearance; it is complete and cannot be changed', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    const name = (await current()).employeeName ?? '';
    const dialog = await clickOpening(page, page.getByRole('button', { name: `Checklist: ${name}` }).first(), `Checklist: ${name}`);
    await dialog.getByRole('button', { name: 'Finish clearance', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    expect((await current()).status).toBe('COMPLETE');
    expect((await ws.a.raw('hr', 'POST', `/api/clearance/${caseId}/items/${(await current()).items[0].id}/waive`, { reason: 'Too late for this to count' })).status).toBe(409);
    noConsoleProblems('complete');
  });

  test('widths and axe hold on the screen, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Clearance', level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          await page.waitForTimeout(1_500);
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
