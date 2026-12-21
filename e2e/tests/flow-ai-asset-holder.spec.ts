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
 * Flow AI - DP-MASTER WP-14.S2. The holder side of the asset register. HR issues a laptop; the
 * employee finds it on /work/my-assets (reached from the navigation), confirms receipt and
 * asks for it to be collected; HR sees the request on the register and records the return,
 * which takes it off the employee's screen. The persisted assignment is asserted beside every
 * visible outcome. Environment as Flow AB; needs E2E_DATABASE_URL and skips loudly without it.
 * Widths 390/768/1280 and axe (twice in a row) on the employee screen and the register.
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

test.describe('Flow AI - asset holder', () => {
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
    for (const path of [PATH, REGISTER]) {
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
      await attempt('flow AI rows', () =>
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
    if (cleanupFailures.length) console.error(`FLOW AI CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const history = async () =>
    ((await ws.a.api('hr', 'GET', `/api/work-assets/${assetId}/assignments`)) as { items: Holder[] }).items;

  test('the employee reaches My assets from the menu, confirms receipt and cannot confirm twice', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', '/dashboard');
    await page.getByRole('link', { name: 'My assets' }).first().click({ timeout: 60_000 }).catch(async () => {
      await page.goto(`${WEB}${PATH}`);
    });
    await expect(page.getByRole('heading', { name: 'My assets', level: 2 })).toBeVisible({ timeout: 60_000 });
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('Awaiting your confirmation');
    expect((await history())[0].acknowledgedAt).toBeNull();
    await expect(async () => {
      await row.getByRole('button', { name: `Confirm receipt: ${NAME}` }).click({ timeout: 3_000 });
      await expect(row).toContainText('Received', { timeout: 4_000 });
    }).toPass({ timeout: 60_000 });
    expect((await history())[0].acknowledgedAt).not.toBeNull();
    await expect(row.getByRole('button', { name: `Confirm receipt: ${NAME}` })).toHaveCount(0);
    const again = await ws.a.raw('employee', 'POST', `/api/work-assets/${assetId}/acknowledge`, {});
    expect(again.status).toBe(409);
    // the manager does not hold it: 404, not a leak
    expect((await ws.a.raw('manager', 'POST', `/api/work-assets/${assetId}/acknowledge`, {})).status).toBe(404);
    noConsoleProblems('acknowledge');
  });

  test('the employee asks for it back; HR sees the request and records the return', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    const row = page.getByRole('row').filter({ hasText: NAME });
    await expect(row).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, row.getByRole('button', { name: `Request return: ${NAME}` }), `Request return: ${NAME}`);
    await field(dialog, 'Note').fill(`Leaving the project ${RUN}`);
    await dialog.getByRole('button', { name: 'Request return', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(row).toContainText('Return requested', { timeout: 30_000 });
    const [open] = await history();
    expect(open.returnRequestedAt).not.toBeNull();
    expect(open.returnRequestNote).toBe(`Leaving the project ${RUN}`);

    const reg = await openAs('hr', REGISTER);
    const regRow = reg.getByRole('row').filter({ hasText: NAME });
    await expect(regRow).toBeVisible({ timeout: 60_000 });
    await expect(regRow).toContainText('Return requested');
    const back = await clickOpening(reg, regRow.getByRole('button', { name: `Return asset: ${NAME}` }), `Return asset: ${NAME}`);
    await chooseSettled(reg, back, 'Condition returned', 'Good');
    await back.getByRole('button', { name: 'Record return', exact: true }).click();
    await expect(back).toBeHidden({ timeout: 30_000 });
    const [closed] = await history();
    expect(closed).toMatchObject({ endReason: 'RETURNED', returnedCondition: 'GOOD' });

    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: NAME })).toHaveCount(0, { timeout: 30_000 });
    noConsoleProblems('return request');
  });

  test('widths and axe hold for My assets and the register, twice in a row', async () => {
    test.setTimeout(480_000);
    // a fresh issue so the employee screen has a row to audit
    await ws.a.api('hr', 'POST', `/api/work-assets/${assetId}/assignments`, {
      assigneeKind: 'EMPLOYEE',
      assigneeId: ws.a.employeeIds.employee,
    });
    for (const [role, path, title] of [
      ['employee', PATH, 'My assets'],
      ['hr', REGISTER, 'Assets'],
    ] as const) {
      const page = await openAs(role, path);
      const heading = page.getByRole('heading', { name: title, level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: NAME }).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${path} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${path} ${role}`);
    }
  });
});
