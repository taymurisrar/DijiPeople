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
 * Flow AM - DP-MASTER WP-14.S6. The provisioning adapter contract with the testing provider.
 * HR adds a catalogue resource that uses the testing provider scripted LOST_RESPONSE then
 * CONFIRMED; an employee asks for it and HR approves and starts provisioning; HR sends it to
 * the provider: the answer is lost, so the attempt shows 'No answer' and the request is NOT
 * granted; HR sends again and the provider confirms, the request is granted by the provider
 * (no person) and the history says so. The persisted attempts and request are asserted beside
 * every visible outcome. Widths 390/768/1280 and axe (twice in a row) on both screens.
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

const KEY = `AM-${RUN}`;
const NAME = `Provider access ${RUN}`;
const PATH = '/work/access';
const CATALOGUE = '/work/access/catalogue';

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

test.describe('Flow AM - provisioning adapters', () => {
  test.describe.configure({ mode: 'serial' });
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
      await attempt('flow AM rows', () =>
        withGuiDb(async (db) => {
          const mine = `(select id from "AccessResource" where key = $1)`;
          const reqs = `(select id from "AccessRequest" where "resourceId" in ${mine})`;
          await db.query(`delete from "AccessProvisioningAttempt" where "requestId" in ${reqs}`, [KEY]);
          await db.query(`delete from "AccessRequestEvent" where "requestId" in ${reqs}`, [KEY]);
          await db.query(`delete from "AccessRequest" where "resourceId" in ${mine}`, [KEY]);
          await db.query('delete from "AccessResource" where key = $1', [KEY]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AM CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const current = async () =>
    (await ws.a.api('hr', 'GET', `/api/access-requests/${requestId}`)) as Req;
  const attempts = async () =>
    ((await ws.a.api('hr', 'GET', `/api/access-provisioning/attempts?requestId=${requestId}`)) as {
      items: Array<{ attemptNo: number; status: string; idempotencyKey?: string }>;
    }).items;
  const rowOf = (page: Page) => page.getByRole('row').filter({ hasText: NAME });
  const act = async (page: Page, row: Locator, label: string) => {
    await expect(async () => {
      await row.getByRole('button', { name: `${label}: ${NAME}` }).click({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
  };

  test('HR adds a catalogue resource that uses the testing provider', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', CATALOGUE);
    await expect(page.getByRole('heading', { name: 'Access catalogue', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Add resource', exact: true }), 'Add resource');
    await field(dialog, 'Code').fill(KEY);
    await field(dialog, 'Name').fill(NAME);
    await chooseSettled(page, dialog, 'Provider', 'Mock (testing)');
    await field(dialog, 'Answers').fill('LOST_RESPONSE, CONFIRMED');
    await dialog.getByRole('button', { name: 'Add resource', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const row = rowOf(page);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Mock (testing)');
    const stored = (await ws.a.api('hr', 'GET', '/api/access-resources?take=100')) as {
      items: Array<{ key: string; providerKey: string; providerConfig: { script: string[] } | null }>;
    };
    expect(stored.items.find((r) => r.key === KEY)).toMatchObject({
      providerKey: 'mock',
      providerConfig: { script: ['LOST_RESPONSE', 'CONFIRMED'] },
    });
    // The manager decides, so HR (who then provisions) is never both.
    const made = stored.items.find((r) => r.key === KEY) as unknown as { id: string; version: number };
    await ws.a.api('hr', 'PATCH', `/api/access-resources/${made.id}`, {
      expectedVersion: made.version,
      ownerEmployeeId: ws.a.employeeIds.manager,
    });
    noConsoleProblems('catalogue add');
  });

  test('an employee asks, the manager approves and HR starts provisioning', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Access requests', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Request access', exact: true }), 'Request access');
    await chooseSettled(page, dialog, 'Access to', NAME);
    await dialog.getByLabel(/^Why you need it/).fill(`Needed to test provider hand-off ${RUN}`);
    await dialog.getByRole('button', { name: 'Send request', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    const list = (await ws.a.api('employee', 'GET', '/api/access-requests?scope=mine')) as { items: Req[] };
    requestId = list.items.find((r) => (r as unknown as { resource: { key: string } }).resource.key === KEY)!.id;

    const mgr = await openAs('manager', PATH);
    const mgrRow = rowOf(mgr);
    await expect(mgrRow).toBeVisible({ timeout: 60_000 });
    await act(mgr, mgrRow, 'Approve');
    await expect(mgrRow).toContainText('Approved', { timeout: 30_000 });
    const hr = await openAs('hr', PATH);
    const row = rowOf(hr);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.getByRole('button', { name: `Send to provider: ${NAME}` })).toHaveCount(0);
    await act(hr, row, 'Start provisioning');
    await expect(row).toContainText('Being provisioned', { timeout: 30_000 });
    expect((await current()).status).toBe('PROVISION_PENDING');
    noConsoleProblems('request and start');
  });

  test('a lost answer is never success; the second send is confirmed by the provider', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    const row = rowOf(page);
    await expect(row).toBeVisible({ timeout: 60_000 });
    const first = await clickOpening(page, row.getByRole('button', { name: `Send to provider: ${NAME}` }), `Send to provider: ${NAME}`);
    await first.getByRole('button', { name: 'Send to provider', exact: true }).click();
    await expect(first).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Being provisioned', { timeout: 30_000 });
    expect((await current()).status).toBe('PROVISION_PENDING');
    expect((await attempts()).map((a) => a.status)).toEqual(['UNCERTAIN']);

    const again = await clickOpening(page, row.getByRole('button', { name: `Send to provider: ${NAME}` }), `Send to provider: ${NAME}`);
    await expect(again.getByRole('list', { name: 'Attempts' })).toContainText('No answer', { timeout: 30_000 });
    await again.getByRole('button', { name: 'Send to provider', exact: true }).click();
    await expect(again).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Access granted', { timeout: 30_000 });
    const done = await current();
    expect(done.status).toBe('PROVISIONED');
    expect(done.confirmationReference).toMatch(/^mock:/);
    expect((await attempts()).map((a) => a.status)).toEqual(['UNCERTAIN', 'CONFIRMED']);
    const history = await clickOpening(page, row.getByRole('button', { name: `History: ${NAME}` }), `History: ${NAME}`);
    await expect(history.getByText(/Access granted by Provisioning provider/)).toBeVisible({ timeout: 30_000 });
    await history.getByRole('button', { name: 'Close', exact: true }).first().click();
    expect((await ws.a.raw('employee', 'POST', '/api/access-provisioning/attempts', { requestId, operation: 'PROVISION' })).status).toBe(403);
    expect((await ws.a.raw('employee', 'GET', '/api/access-provisioning/credentials')).status).toBe(403);
    noConsoleProblems('provider sends');
  });

  test('widths and axe hold on both screens, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const [role, path, title] of [
      ['hr', PATH, 'Access requests'],
      ['hr', CATALOGUE, 'Access catalogue'],
    ] as const) {
      const page = await openAs(role, path);
      const heading = page.getByRole('heading', { name: title, level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: NAME }).first()).toBeVisible({ timeout: 60_000 });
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
