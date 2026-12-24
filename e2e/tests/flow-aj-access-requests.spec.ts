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
 * Flow AJ - DP-MASTER WP-14.S3. Access requests with manual-confirmation provisioning. HR adds
 * a resource owned by the manager and provisioned by HR; the employee asks for it
 * (/work/access); HR sees the request but has no Approve button (the owner decides); the
 * manager approves; HR starts provisioning and confirms it with a reference (never inferred);
 * the manager removes the access and HR confirms the removal; the history lists every step including the failure.
 * The persisted request is asserted beside every visible outcome. Widths 390/768/1280 and axe
 * (twice in a row) on the requests screen and the catalogue. Needs E2E_DATABASE_URL.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const KEY = `AJ-${RUN}`;
const NAME = `Access ${RUN}`;
const PATH = '/work/access';
const CATALOGUE = '/work/access/catalogue';

type AssetRow = Record<string, unknown> & { id: string; version: number };
type Req = { id: string; status: string; confirmationReference: string | null; events?: Array<{ toStatus: string }> };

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

test.describe('Flow AJ - access requests', () => {
  test.describe.configure({ mode: 'serial' });
  let resourceId = '';
  let requestId = '';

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
    const made = (await ws.a.api('hr', 'POST', '/api/access-resources', {
      key: KEY,
      name: NAME,
      kind: 'APPLICATION',
      ownerEmployeeId: ws.a.employeeIds.manager,
      provisionerEmployeeId: ws.a.employeeIds.hr,
    })) as { id: string };
    resourceId = made.id;
    for (const path of [PATH, CATALOGUE]) {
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
      await attempt('flow AJ rows', () =>
        withGuiDb(async (db) => {
          const mine = `(select id from "AccessResource" where key = $1)`;
          await db.query(`delete from "AccessRequestEvent" where "requestId" in (select id from "AccessRequest" where "resourceId" in ${mine})`, [KEY]);
          await db.query(`delete from "AccessRequest" where "resourceId" in ${mine}`, [KEY]);
          await db.query('delete from "AccessResource" where key = $1', [KEY]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AJ CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const current = async () =>
    (await ws.a.api('hr', 'GET', `/api/access-requests/${requestId}`)) as Req;
  const rowOf = (page: Page) => page.getByRole('row').filter({ hasText: NAME });
  const act = async (page: Page, row: Locator, label: string) => {
    await expect(async () => {
      await row.getByRole('button', { name: `${label}: ${NAME}` }).click({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
  };

  test('the employee requests access; HR cannot decide it, the owner (the manager) does', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Access requests', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Request access', exact: true }), 'Request access');
    await chooseSettled(page, dialog, 'Access to', NAME);
    await dialog.getByLabel(/^Why you need it/).fill(`Needed to run payroll reports ${RUN}`);
    await dialog.getByRole('button', { name: 'Send request', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const row = rowOf(page);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Awaiting decision');
    const page1 = (await ws.a.api('employee', 'GET', '/api/access-requests?scope=mine')) as { items: Req[] };
    const mine = page1.items.find((r) => (r as unknown as { resource: { key: string } }).resource.key === KEY);
    expect(mine?.status).toBe('REQUESTED');
    requestId = mine!.id;

    const hr = await openAs('hr', PATH);
    const hrRow = rowOf(hr);
    await expect(hrRow).toBeVisible({ timeout: 60_000 });
    await expect(hrRow.getByRole('button', { name: `Approve: ${NAME}` })).toHaveCount(0);
    expect((await ws.a.raw('hr', 'POST', `/api/access-requests/${requestId}/approve`, {})).status).toBe(403);
    expect((await ws.a.raw('employee', 'POST', `/api/access-requests/${requestId}/approve`, {})).status).toBe(403);

    const mgr = await openAs('manager', PATH);
    const mgrRow = rowOf(mgr);
    await expect(mgrRow).toBeVisible({ timeout: 60_000 });
    await act(mgr, mgrRow, 'Approve');
    await expect(mgrRow).toContainText('Approved', { timeout: 30_000 });
    expect((await current()).status).toBe('APPROVED');
    noConsoleProblems('request and approve');
  });

  test('HR provisions only on explicit confirmation; the employee sees the access granted', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    const row = rowOf(page);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.getByRole('button', { name: `Confirm provisioned: ${NAME}` })).toHaveCount(0);
    await act(page, row, 'Start provisioning');
    await expect(row).toContainText('Being provisioned', { timeout: 30_000 });
    expect((await current()).status).toBe('PROVISION_PENDING');
    const failing = await clickOpening(page, row.getByRole('button', { name: `Report failure: ${NAME}` }), `Report failure: ${NAME}`);
    await failing.getByLabel(/^Reason/).fill('Directory did not answer');
    await failing.getByRole('button', { name: 'Report failure', exact: true }).click();
    await expect(failing).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Provisioning failed: Directory did not answer', { timeout: 30_000 });
    expect((await current()).status).toBe('PROVISION_PENDING');
    const confirm = await clickOpening(page, row.getByRole('button', { name: `Confirm provisioned: ${NAME}` }), `Confirm provisioned: ${NAME}`);
    await field(confirm, 'Ticket or change reference').fill(`CHG-${RUN}`);
    await confirm.getByRole('button', { name: 'Confirm provisioned', exact: true }).click();
    await expect(confirm).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Access granted', { timeout: 30_000 });
    expect(await current()).toMatchObject({ status: 'PROVISIONED', confirmationReference: `CHG-${RUN}` });
    const emp = await openAs('employee', PATH);
    await expect(rowOf(emp)).toContainText('Access granted', { timeout: 60_000 });
    noConsoleProblems('provision');
  });

  test('the owner removes the access, HR confirms the removal, and the history keeps every step', async () => {
    test.setTimeout(420_000);
    const mgr = await openAs('manager', PATH);
    const mgrRow = rowOf(mgr);
    await expect(mgrRow).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(mgr, mgrRow.getByRole('button', { name: `Remove access: ${NAME}` }), `Remove access: ${NAME}`);
    await dialog.getByLabel(/^Reason/).fill('The project ended');
    await dialog.getByRole('button', { name: 'Remove access', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(mgrRow).toContainText('Removal pending', { timeout: 30_000 });

    const hr = await openAs('hr', PATH);
    const row = rowOf(hr);
    await expect(row).toBeVisible({ timeout: 60_000 });
    const confirm = await clickOpening(hr, row.getByRole('button', { name: `Confirm removed: ${NAME}` }), `Confirm removed: ${NAME}`);
    await confirm.getByRole('button', { name: 'Confirm removed', exact: true }).click();
    await expect(confirm).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Access removed', { timeout: 30_000 });
    const detail = (await ws.a.api('hr', 'GET', `/api/access-requests/${requestId}`)) as Req;
    expect(detail.status).toBe('REVOKED');
    expect(detail.events?.map((e) => e.toStatus)).toEqual(['REQUESTED', 'APPROVED', 'PROVISION_PENDING', 'PROVISION_PENDING', 'PROVISIONED', 'REVOKE_PENDING', 'REVOKED']);
    const history = await clickOpening(hr, row.getByRole('button', { name: `History: ${NAME}` }), `History: ${NAME}`);
    await expect(history.getByText(/Access removed by/)).toBeVisible({ timeout: 30_000 });
    await expect(history.getByText('Directory did not answer')).toBeVisible();
    await history.getByRole('button', { name: 'Close', exact: true }).first().click();
    noConsoleProblems('revoke');
  });

  test('HR edits the catalogue entry; widths and axe hold on both screens, twice in a row', async () => {
    test.setTimeout(480_000);
    const cat = await openAs('hr', CATALOGUE);
    await expect(cat.getByRole('heading', { name: 'Access catalogue', level: 2 })).toBeVisible({ timeout: 60_000 });
    const row = rowOf(cat);
    await expect(row).toBeVisible({ timeout: 60_000 });
    const edit = await clickOpening(cat, row.getByRole('button', { name: `Edit: ${NAME}` }), `Edit: ${NAME}`);
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(edit.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // nothing changed
    await field(edit, 'Description').fill(`Payroll reports ${RUN}`);
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(edit).toBeHidden({ timeout: 30_000 });
    const stored = (await ws.a.api('hr', 'GET', `/api/access-resources/${resourceId}`)) as { description: string; version: number };
    expect(stored).toMatchObject({ description: `Payroll reports ${RUN}`, version: 1 });
    expect((await ws.a.raw('employee', 'GET', '/api/access-resources')).status).toBe(200);
    expect((await ws.a.raw('employee', 'POST', '/api/access-resources', { key: `NO-${RUN}`, name: 'x' })).status).toBe(403);
    noConsoleProblems('catalogue');
    for (const [role, path, title] of [
      ['employee', PATH, 'Access requests'],
      ['hr', CATALOGUE, 'Access catalogue'],
    ] as const) {
      const page = await openAs(role, path);
      const heading = page.getByRole('heading', { name: title, level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: NAME }).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${path} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          // The in-app notification toast slides in from the right and widens the document while it does.
          await page.waitForTimeout(1_500);
        });
      }
      noConsoleProblems(`${path} ${role}`);
    }
  });
});
