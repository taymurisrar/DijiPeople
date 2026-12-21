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
 * Flow AN - DP-MASTER WP-14 follow-ups. HR edits an asset (a stale version is refused with the
 * reload message and nothing is overwritten), sees the register's Unconfirmed view (issued ten
 * days ago and never confirmed), and manages provider credentials (create shows the secret
 * once, rotate replaces it and revokes the old one, revoke). Persisted state is asserted beside
 * every visible outcome. Widths 390/768/1280 and axe twice in a row. Needs E2E_DATABASE_URL.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const KEY = `LH-${RUN}`;
const NAME = `Holder laptop ${RUN}`;
const PATH = '/work/my-assets';
const REGISTER = '/work/assets';
const CREDENTIALS = '/work/access/credentials';

type AssetRow = Record<string, unknown> & { id: string; version: number };
type Holder = { id: string; acknowledgedAt: string | null; returnRequestedAt: string | null; returnRequestNote: string | null; endReason: string | null; returnedCondition: string | null };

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

const CRED = `Okta ${RUN}`;

test.describe('Flow AN - register edit, unconfirmed view, provider credentials', () => {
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
    const made = (await ws.a.api('hr', 'POST', '/api/work-assets', { key: KEY, name: NAME, kind: 'LAPTOP' })) as AssetRow;
    assetId = made.id;
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/assignments`, {
      assigneeKind: 'EMPLOYEE',
      assigneeId: ws.a.employeeIds.employee,
    });
    await withGuiDb((db) =>
      db.query(
        `update "WorkAssetAssignment" set "startsAt" = now() - interval '10 days 12 hours' where "assetId" = $1`,
        [assetId],
      ),
    );
    for (const path of [REGISTER, CREDENTIALS]) {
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
      await attempt('flow AN rows', () =>
        withGuiDb(async (db) => {
          const mine = `(select id from "WorkAsset" where key = $1)`;
          await db.query(`update "WorkAssetAssignment" set "transferFromId" = null where "assetId" in ${mine}`, [KEY]);
          await db.query(`delete from "WorkAssetAssignment" where "assetId" in ${mine}`, [KEY]);
          await db.query('delete from "WorkAsset" where key = $1', [KEY]);
          await db.query('delete from "AccessProvisioningCredential" where label = $1', [CRED]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AN CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const rowOf = (page: Page) => page.getByRole('row').filter({ hasText: NAME });
  const stored = async () => (await byKey('hr')) as AssetRow & { name: string };

  test('HR edits an asset; a stale version is refused and nothing is overwritten', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', REGISTER);
    await expect(page.getByRole('heading', { name: 'Assets', level: 2 })).toBeVisible({ timeout: 60_000 });
    const row = rowOf(page);
    await expect(row).toBeVisible({ timeout: 60_000 });
    const edit = await clickOpening(page, row.getByRole('button', { name: `Edit asset: ${NAME}` }), `Edit: ${NAME}`);
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(edit.getByRole('alert').first()).toBeVisible({ timeout: 10_000 }); // nothing changed
    await field(edit, 'Serial number').fill(`SN-${RUN}`);
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(edit).toBeHidden({ timeout: 30_000 });
    const after = await stored();
    expect(after).toMatchObject({ serialNumber: `SN-${RUN}`, version: 1 });

    // A second keeper changes it while this dialog is open: the stale save is refused.
    const again = await clickOpening(page, rowOf(page).getByRole('button', { name: `Edit asset: ${NAME}` }), `Edit: ${NAME}`);
    await ws.a.api('hr', 'PATCH', `/api/work-assets/${assetId}`, { expectedVersion: 1, category: 'Laptops' });
    await field(again, 'Serial number').fill(`SN-LATE-${RUN}`);
    await again.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(again.getByRole('alert').first()).toContainText('changed while you were editing', { timeout: 30_000 });
    expect(await stored()).toMatchObject({ serialNumber: `SN-${RUN}`, category: 'Laptops', version: 2 });
    await again.getByRole('button', { name: 'Cancel', exact: true }).first().click().catch(() => undefined);
    expect((await ws.a.raw('employee', 'PATCH', `/api/work-assets/${assetId}`, { name: 'x' })).status).toBe(403);
    noConsoleProblems('edit asset');
  });

  test('the Unconfirmed view lists an asset issued ten days ago and never confirmed', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', REGISTER);
    await expect(page.getByRole('heading', { name: 'Assets', level: 2 })).toBeVisible({ timeout: 60_000 });
    await chooseSettled(page, page, 'Show', 'Unconfirmed');
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('10 days ago');
    const api = (await ws.a.api('hr', 'GET', '/api/work-assets/unacknowledged?take=100')) as { items: Array<{ assetKey: string; daysSinceIssue: number }> };
    expect(api.items.find((i) => i.assetKey === KEY)?.daysSinceIssue).toBe(10);
    expect((await ws.a.raw('employee', 'GET', '/api/work-assets/unacknowledged')).status).toBe(403);
    // The holder confirms, and the asset leaves the view.
    await ws.a.api('employee', 'POST', `/api/work-assets/${assetId}/acknowledge`, {});
    await chooseSettled(page, page, 'Show', 'All assets');
    await chooseSettled(page, page, 'Show', 'Unconfirmed');
    await expect(page.getByRole('row').filter({ hasText: NAME })).toHaveCount(0, { timeout: 30_000 });
    noConsoleProblems('unconfirmed');
  });

  test('provider credentials: the secret is shown once; rotate replaces it; revoke stops it', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', CREDENTIALS);
    await expect(page.getByRole('heading', { name: 'Provider credentials', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Add credential', exact: true }), 'Add credential');
    await chooseSettled(page, dialog, 'Provider', 'Mock (testing)');
    await field(dialog, 'Label').fill(CRED);
    await dialog.getByRole('button', { name: 'Add credential', exact: true }).click();
    const secret = await dialogOf(page, `Secret: ${CRED}`);
    const first = (await secret.getByLabel('Secret').innerText()).trim();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    await secret.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(secret).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: CRED });
    await expect(row).toContainText('Active', { timeout: 30_000 });
    const listed = (await ws.a.api('hr', 'GET', '/api/access-provisioning/credentials')) as { items: Array<{ label: string; revokedAt: string | null }> };
    expect(JSON.stringify(listed)).not.toContain(first);
    expect(listed.items.filter((c) => c.label === CRED && !c.revokedAt)).toHaveLength(1);

    const rotate = await clickOpening(page, row.first().getByRole('button', { name: `Rotate: ${CRED}` }), `Rotate: ${CRED}`);
    await rotate.getByRole('button', { name: 'Rotate', exact: true }).click();
    const next = await dialogOf(page, `Secret: ${CRED}`);
    const second = (await next.getByLabel('Secret').innerText()).trim();
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(second).not.toBe(first);
    await next.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(next).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: CRED }).filter({ hasText: 'Revoked' })).toHaveCount(1, { timeout: 30_000 });

    const live = page.getByRole('row').filter({ hasText: CRED }).filter({ hasText: 'Active' });
    const revoke = await clickOpening(page, live.getByRole('button', { name: `Revoke: ${CRED}` }), `Revoke: ${CRED}`);
    await revoke.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(revoke).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: CRED }).filter({ hasText: 'Active' })).toHaveCount(0, { timeout: 30_000 });
    const end = (await ws.a.api('hr', 'GET', '/api/access-provisioning/credentials')) as { items: Array<{ label: string; revokedAt: string | null }> };
    expect(end.items.filter((c) => c.label === CRED).every((c) => c.revokedAt)).toBe(true);
    expect((await ws.a.raw('employee', 'GET', '/api/access-provisioning/credentials')).status).toBe(403);
    noConsoleProblems('credentials');
  });

  test('widths and axe hold on both screens, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const [path, title] of [
      [REGISTER, 'Assets'],
      [CREDENTIALS, 'Provider credentials'],
    ] as const) {
      const page = await openAs('hr', path);
      const heading = page.getByRole('heading', { name: title, level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').nth(1)).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${path} (pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          await page.waitForTimeout(1_500);
        });
      }
      noConsoleProblems(path);
    }
  });
});
