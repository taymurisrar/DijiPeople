import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import {
  auditPage,
  blocking,
  describeViolations,
  scrollsSideways,
} from '../fixtures/accessibility';
import { Workspace, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  restrictUserToRole,
  seedForeignDuties,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
  type ForeignDuties,
} from '../fixtures/work-database';

/**
 * Flow V2 - role dashboards that drill through to their source (DP-MASTER WP-18.S1),
 * driven through the real UI of apps/web with an assertion against the API beside
 * every visible figure.
 *
 *   1  EMPLOYEE   - sees only their own view; an executive view is refused by the API;
 *                   a tile drills to My work with the same number
 *   2  MANAGER    - a role switcher for the views the reach allows; team tiles drill
 *                   to the work, blockers, missing updates and utilization pages
 *   3  CEO        - the real read-only CEO role: executive tiles drill to the decision
 *                   register, the backlog, SLA and overdue lists
 *   4  HR         - every tile carries a standing in words and a reason when not current
 *   5  ISOLATION  - another tenant's open work and blockers change no figure and are 404
 *   6  ENTITLEMENT- Starter refuses the page and the API, Growth allows them
 *   7  RESPONSIVE - no sideways scroll at three widths
 *   8  KEYBOARD   - no blocking axe violations; the switcher and drill links are operable
 *
 * The demo data is not hand-counted here (the API e2e does that): every figure on a
 * tile is compared with the total the page it opens shows, and with the API.
 *
 * REPEATABILITY: the journeys only read, apart from the second tenant's rows, which
 * carry this run's tag and are removed in afterAll; the plan rows are snapshotted
 * and restored exactly.
 */
const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());

type Role = 'employee' | 'manager' | 'hr' | 'ceo';
type Tile = {
  key: string;
  label: string;
  value: number | null;
  state: string;
  reason?: string;
  drill: { route: string; query: Record<string, string> } | null;
  breakdown?: Array<{ key: string; value: number; drill: unknown }>;
};
type Dashboard = {
  role: string;
  availableRoles: string[];
  scope: { kind: string; count: number };
  tiles: Tile[];
};

let ws: Workspace;
const snapshots: EntitlementSnapshot[] = [];
const cleanupFailures: string[] = [];
let foreign: ForeignDuties | null = null;
let ceoRole: { restore: () => Promise<void> } | null = null;

async function overview(role: Role, path = '/work/overview') {
  const page = await ws.open(role, path);
  await expect(page.getByRole('heading', { name: 'Overview', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-tile]').first()).toBeVisible({ timeout: 60_000 });
  return page;
}

const tileOn = (page: Page, key: string) => page.locator(`[data-tile="${key}"]`);

async function uiValue(page: Page, key: string): Promise<number | null> {
  const text = ((await page.getByTestId(`tile-value-${key}`).textContent()) ?? '').trim();
  if (!/\d/.test(text)) return null;
  return Number(text.replace(/[^0-9-]/g, ''));
}

async function dashboard(role: Role, viewRole?: string): Promise<Dashboard> {
  return (await ws.api(role, 'GET', `/api/work-dashboards/me${viewRole ? `?role=${viewRole}` : ''}`)) as Dashboard;
}

/** The number a list page shows for itself, whichever way that page words it. */
async function listTotalOn(page: Page): Promise<number | null> {
  const marker = page.getByTestId('list-total');
  await expect(marker).toContainText(/\d|Unavailable/, { timeout: 60_000 });
  const text = ((await marker.textContent()) ?? '').trim();
  const match = /(\d+)\s*%?\s*$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** Open a tile's list from the dashboard and return the page it lands on. */
async function drillFrom(page: Page, key: string) {
  const link = tileOn(page, key).getByRole('link', { name: /Open the list behind/ });
  await expect(link).toBeVisible();
  await link.click();
}

test.describe('Flow V2 - role dashboards', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    if (HAVE_DB) snapshots.push(await snapshotEntitlements(A_SLUG));
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);

    const warm = await ws.contexts.manager.newPage();
    await warm.goto(`${WEB}/work/overview`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    await warm.close();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      let n = 0;
      for (const page of ws?.pages ?? []) {
        n += 1;
        await page.screenshot({ path: testInfo.outputPath(`failure-page-${n}.png`), fullPage: true }).catch(() => undefined);
      }
    }
    await ws?.releaseAll();
  });

  test.afterAll(async () => {
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        cleanupFailures.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    if (HAVE_DB) {
      if (ceoRole) await attempt('restore ceo role', ceoRole.restore);
      if (foreign) await attempt('foreign tenant rows', foreign.cleanup);
      for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    }
    await ws?.close();
    expect(cleanupFailures, `cleanup failures: ${cleanupFailures.join('; ')}`).toEqual([]);
  });

  /* ======================================================== 1. EMPLOYEE ==== */

  test('1 employee: only their own view, the API refuses a wider one, and a tile opens My work with the same number', async () => {
    const page = await overview('employee');
    await expect(page.getByRole('heading', { name: 'Employee dashboard' })).toBeVisible();
    // Nothing to switch to: the reach allows one view.
    await expect(page.getByRole('radiogroup', { name: 'Dashboard' })).toHaveCount(0);
    for (const key of ['my_open_tasks', 'my_overdue_tasks', 'utilization', 'my_blockers', 'my_handovers', 'my_daily_update']) {
      await expect(tileOn(page, key), key).toBeVisible();
    }
    // Every tile states the scope it covered and when.
    await expect(tileOn(page, 'my_open_tasks')).toContainText(/You: 1 person/);
    await expect(tileOn(page, 'my_open_tasks')).toContainText(/As of/);

    const api = await dashboard('employee');
    expect(api.role).toBe('EMPLOYEE');
    expect(api.availableRoles).toEqual(['EMPLOYEE']);
    const apiTile = api.tiles.find((t) => t.key === 'my_open_tasks')!;
    expect(await uiValue(page, 'my_open_tasks')).toBe(apiTile.value);

    for (const role of ['EXECUTIVE', 'MANAGER']) {
      const refused = await ws.raw('employee', 'GET', `/api/work-dashboards/me?role=${role}`);
      expect(refused.status, role).toBe(403);
      expect(JSON.stringify(refused.body)).toContain('WORK_DASHBOARD_ROLE_FORBIDDEN');
    }

    // Own utilization says how it was computed, in words.
    const util = tileOn(page, 'utilization');
    await expect(util).toBeVisible();
    if (apiTile) {
      const utilApi = api.tiles.find((t) => t.key === 'utilization')!;
      if (utilApi.state !== 'UNAVAILABLE') {
        await expect(util).toContainText(/Capacity comes from|standard Monday to Friday/);
      } else {
        await expect(util).toContainText(utilApi.reason ?? 'Unavailable');
      }
    }

    // Drill: the list page shows the same number the tile did.
    const value = await uiValue(page, 'my_open_tasks');
    await drillFrom(page, 'my_open_tasks');
    await page.waitForURL(/\/work\?.*open=true/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'My work', level: 2 })).toBeVisible();
    expect(await listTotalOn(page)).toBe(value);
    const list = (await ws.api('employee', 'GET', '/api/work-items?mine=true&open=true&take=1')) as { total: number };
    expect(list.total).toBe(value);

    const overdue = await overview('employee');
    const overdueValue = await uiValue(overdue, 'my_overdue_tasks');
    await drillFrom(overdue, 'my_overdue_tasks');
    await overdue.waitForURL(/pastDue=true/, { timeout: 60_000 });
    expect(await listTotalOn(overdue)).toBe(overdueValue);
  });

  /* ========================================================= 2. MANAGER ===== */

  test('2 manager: switches between the views their reach allows, and team tiles open the same lists', async () => {
    const page = await overview('manager');
    await expect(page.getByRole('heading', { name: 'Manager dashboard' })).toBeVisible();
    const switcher = page.getByRole('radiogroup', { name: 'Dashboard' });
    await expect(switcher.getByRole('radio')).toHaveText(['Manager', 'Employee']);
    await expect(switcher.getByRole('radio', { name: 'Executive' })).toHaveCount(0);

    await switcher.getByRole('radio', { name: 'Employee', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Employee dashboard' })).toBeVisible({ timeout: 30_000 });
    await expect(tileOn(page, 'my_open_tasks')).toBeVisible();
    await switcher.getByRole('radio', { name: 'Manager', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Manager dashboard' })).toBeVisible({ timeout: 30_000 });

    const api = await dashboard('manager');
    expect(api.role).toBe('MANAGER');
    const backlogApi = api.tiles.find((t) => t.key === 'backlog_open')!;
    expect(await uiValue(page, 'backlog_open')).toBe(backlogApi.value);
    await expect(tileOn(page, 'backlog_open')).toContainText(/People in your reach: \d+ /);

    // Team backlog -> the work in reach, with the same total.
    const backlog = await uiValue(page, 'backlog_open');
    await drillFrom(page, 'backlog_open');
    await page.waitForURL(/scope=reach/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Work in reach', level: 2 })).toBeVisible();
    expect(await listTotalOn(page)).toBe(backlog);
    const list = (await ws.api('manager', 'GET', '/api/work-items?open=true&take=1')) as { total: number };
    expect(list.total).toBe(backlog);

    // Team blockers -> the blockers page, "Showing n of N blockers".
    const blockersPage = await overview('manager');
    const blockers = await uiValue(blockersPage, 'open_blockers');
    await drillFrom(blockersPage, 'open_blockers');
    await blockersPage.waitForURL(/\/work\/blockers/, { timeout: 60_000 });
    const status = blockersPage.getByRole('status').filter({ hasText: /blockers$/ });
    await expect(status).toContainText(/of \d+ blockers/, { timeout: 60_000 });
    expect(Number(/of (\d+) blockers/.exec((await status.textContent()) ?? '')?.[1])).toBe(blockers);

    // Missing updates: a figure with a date, or Unavailable with its reason.
    const missing = await overview('manager');
    const missingApi = api.tiles.find((t) => t.key === 'missing_updates')!;
    if (missingApi.state === 'UNAVAILABLE') {
      await expect(tileOn(missing, 'missing_updates')).toContainText('Unavailable');
      await expect(missing.getByTestId('tile-reason-missing_updates')).toBeVisible();
    } else {
      const value = await uiValue(missing, 'missing_updates');
      await drillFrom(missing, 'missing_updates');
      await missing.waitForURL(/\/work\/daily-updates\?date=/, { timeout: 60_000 });
      expect(await listTotalOn(missing)).toBe(value);
    }

    // Utilization: the aggregate on the page equals the tile.
    const util = await overview('manager');
    const utilApi = api.tiles.find((t) => t.key === 'utilization')!;
    if (utilApi.state === 'UNAVAILABLE') {
      await expect(tileOn(util, 'utilization')).toContainText('Unavailable');
    } else {
      const value = await uiValue(util, 'utilization');
      await drillFrom(util, 'utilization');
      await util.waitForURL(/\/work\/utilization\?from=/, { timeout: 60_000 });
      expect(await listTotalOn(util)).toBe(value);
    }
  });

  /* ============================================================ 3. CEO ====== */

  test('3 ceo: the real read-only CEO role sees executive tiles that open the register, the backlog and the SLA list', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to give the demo account the real CEO role');
    ceoRole = await restrictUserToRole(A_SLUG, 'ceo@dijipeople.local', 'ceo');
    const page = await overview('ceo');
    await expect(page.getByRole('heading', { name: 'Executive dashboard' })).toBeVisible();
    const switcher = page.getByRole('radiogroup', { name: 'Dashboard' });
    await expect(switcher.getByRole('radio')).toHaveText(['Executive', 'Manager', 'Employee']);
    for (const key of ['open_decisions', 'decisions_open_actions', 'open_blockers', 'backlog_open', 'sla_breaches', 'overdue_work', 'utilization', 'approval_delays', 'roster_coverage']) {
      await expect(tileOn(page, key), key).toBeVisible();
    }
    // The CEO role may read people but not change a roster: said, not counted as zero.
    await expect(tileOn(page, 'roster_coverage')).toContainText('Unavailable');
    await expect(page.getByTestId('tile-reason-roster_coverage')).toBeVisible();

    const api = await dashboard('ceo');
    for (const key of ['backlog_open', 'sla_breaches', 'overdue_work', 'open_decisions']) {
      expect(await uiValue(page, key), key).toBe(api.tiles.find((t) => t.key === key)!.value);
    }

    // Open decisions -> the register filtered to proposed decisions.
    const decisions = await uiValue(page, 'open_decisions');
    await drillFrom(page, 'open_decisions');
    await page.waitForURL(/\/work\/decisions\?status=PROPOSED/, { timeout: 60_000 });
    const pager = page.getByRole('status').filter({ hasText: /^Decisions / });
    await expect(pager).toBeVisible({ timeout: 60_000 });
    expect(Number(/of (\d+)/.exec((await pager.textContent()) ?? '')?.[1])).toBe(decisions);

    for (const [key, query] of [
      ['backlog_open', /open=true/],
      ['sla_breaches', /overdue=true/],
      ['overdue_work', /pastDue=true/],
    ] as const) {
      const again = await overview('ceo');
      const value = await uiValue(again, key);
      await drillFrom(again, key);
      await again.waitForURL(query, { timeout: 60_000 });
      await expect(again.getByRole('heading', { name: 'Work in reach', level: 2 })).toBeVisible();
      expect(await listTotalOn(again), key).toBe(value);
    }

    // Approvals: the same total through the approvals list the tile opens.
    const approvals = api.tiles.find((t) => t.key === 'approval_delays')!;
    if (approvals.state !== 'UNAVAILABLE' && approvals.drill) {
      const query = new URLSearchParams(approvals.drill.query).toString();
      const list = (await ws.api('ceo', 'GET', `/api/approvals?${query}&pageSize=1`)) as { total: number };
      expect(list.total).toBe(approvals.value);
    }
    await ceoRole.restore();
    ceoRole = null;
  });

  /* ============================================================= 4. HR ====== */

  test('4 hr: every tile names its standing in words, and says why when it is not current', async () => {
    const page = await overview('hr');
    // The demo HR role reaches a business unit, so its default is the highest view it allows.
    const view = await dashboard('hr');
    const heading = view.role === 'EXECUTIVE' ? 'Executive dashboard' : 'Manager dashboard';
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    const tiles = page.locator('[data-tile]');
    const count = await tiles.count();
    expect(count).toBe(view.tiles.length);
    for (let i = 0; i < count; i += 1) {
      const tile = tiles.nth(i);
      const state = (await tile.getAttribute('data-state')) ?? '';
      expect(['OK', 'UNAVAILABLE', 'STALE', 'PARTIAL']).toContain(state);
      const word = { OK: 'Current', UNAVAILABLE: 'Unavailable', STALE: 'Stale', PARTIAL: 'Partial' }[state]!;
      await expect(tile.getByText(word, { exact: true }).first()).toBeVisible();
      if (state !== 'OK') {
        const key = (await tile.getAttribute('data-tile')) ?? '';
        await expect(page.getByTestId(`tile-reason-${key}`), key).toBeVisible();
      }
    }
    await expect(page.getByRole('radiogroup', { name: 'Dashboard' }).getByRole('radio')).toHaveCount(view.availableRoles.length);
  });

  /* ======================================================= 5. ISOLATION ===== */

  test("5 cross-tenant: another tenant's open work and blockers change no figure and are 404", async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL (a second tenant is created in the throwaway database)');
    const roles: Role[] = ['employee', 'manager', 'hr'];
    const before: Record<string, Array<[string, number | null]>> = {};
    for (const role of roles) {
      const view = await dashboard(role);
      before[role] = view.tiles.map((t) => [t.key, t.value]);
    }

    foreign = await seedForeignDuties(RUN, ws.employeeIds.employee);
    const ids = await withGuiDb(async (db) => {
      const item = await db.query(
        `insert into "WorkItem" (id, "tenantId", kind, title, status, "dueAt", "resolutionDueAt", "updatedAt")
         values (gen_random_uuid()::text, $1, 'TASK', $2, 'OPEN', now() - interval '3 days', now() - interval '2 days', now()) returning id`,
        [foreign!.tenantId, `E2E-V2 ${RUN} foreign open work`],
      );
      const blocker = await db.query(
        `insert into "WorkItemBlocker" (id, "tenantId", "workItemId", category, reason, "dueAt", "updatedAt")
         values (gen_random_uuid()::text, $1, $2, 'OTHER', 'foreign', now() - interval '1 day', now()) returning id`,
        [foreign!.tenantId, item.rows[0].id],
      );
      return { item: item.rows[0].id as string, blocker: blocker.rows[0].id as string };
    });

    for (const role of roles) {
      const view = await dashboard(role);
      expect(view.tiles.map((t) => [t.key, t.value]), `${role} figures after the other tenant gained work`).toEqual(before[role]);
      expect((await ws.raw(role, 'GET', `/api/work-items/${ids.item}`)).status, `${role} foreign item`).toBe(404);
      expect((await ws.raw(role, 'GET', `/api/work-blockers?workItemId=${ids.item}`)).body?.total ?? 0, `${role} foreign blockers`).toBe(0);
    }
    // And the page shows exactly the API's numbers.
    const page = await overview('hr');
    const hr = await dashboard('hr');
    for (const key of ['backlog_open', 'sla_breaches', 'overdue_work', 'open_blockers']) {
      expect(await uiValue(page, key), key).toBe(hr.tiles.find((t) => t.key === key)!.value);
    }
  });

  /* ==================================================== 6. ENTITLEMENT ===== */

  test('6 entitlement: Starter refuses the page and the API; Growth allows them', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to change the tenant plan');
    test.setTimeout(900_000);
    const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => null);
    const enforced = Boolean(health?.entitlementEnforcement?.enforced);
    const offered = async (present: boolean) => {
      await expect
        .poll(
          async () => {
            const r = await ws.raw('manager', 'GET', '/work/overview');
            return !String(r.body).includes('not part of your current subscription');
          },
          { timeout: 180_000, intervals: [5_000], message: `Work management ${present ? 'offered' : 'withdrawn'} by the plan` },
        )
        .toBe(present);
    };
    try {
      await setTenantPlan(A_SLUG, 'growth');
      await offered(true);
      const allowed = await overview('manager');
      await expect(allowed.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Work Overview' })).toBeVisible();
      expect((await ws.raw('manager', 'GET', '/api/work-dashboards/me')).status).toBe(200);
      await ws.release(allowed);

      await setTenantPlan(A_SLUG, 'starter');
      await offered(false);
      const wall = await ws.open('manager', '/work/overview');
      await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
      await expect(wall.locator('[data-tile]')).toHaveCount(0);
      await ws.release(wall);
      const api = await ws.raw('manager', 'GET', '/api/work-dashboards/me');
      if (enforced) {
        expect(api.status).toBe(403);
        expect(String(api.body?.errorCode ?? api.body?.code)).toMatch(/ENTITLED/);
      } else {
        expect(api.status, 'REPORT_ONLY lets the call through').toBe(200);
      }
    } finally {
      await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
      await offered(true).catch(() => undefined);
    }
  });

  /* ===================================================== 7. RESPONSIVE ===== */

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    test(`7 responsive: the overview fits at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
      test.setTimeout(120_000);
      const page = await ws.contexts.manager.newPage();
      ws.pages.add(page);
      await page.setViewportSize(viewport);
      await page.goto(`${WEB}/work/overview`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Overview', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('[data-tile]').first()).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      expect(await scrollsSideways(page), 'the page scrolls sideways').toBe(false);
      // Every tile sits inside the viewport.
      const tiles = page.locator('[data-tile]');
      for (let i = 0; i < (await tiles.count()); i += 1) {
        const box = (await tiles.nth(i).boundingBox())!;
        expect(box.x, `tile ${i} left`).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width, `tile ${i} right`).toBeLessThanOrEqual(viewport.width + 1);
      }
      await page.screenshot({ path: testInfo.outputPath(`overview-${viewport.width}.png`) });
      await ws.release(page);
    });
  }

  /* ============================================ 8. KEYBOARD AND ACCESSIBILITY */

  test('8 the screen has no blocking accessibility violations in either view', async () => {
    test.setTimeout(240_000);
    const page = await overview('manager');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const violations = blocking(await auditPage(page));
    expect(violations, describeViolations(violations)).toEqual([]);
    await page.getByRole('radio', { name: 'Employee', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Employee dashboard' })).toBeVisible({ timeout: 30_000 });
    const again = blocking(await auditPage(page));
    expect(again, describeViolations(again)).toEqual([]);
  });

  test('8b the role switcher and a drill link work from the keyboard alone', async () => {
    const page = await overview('manager');
    const employee = page.getByRole('radio', { name: 'Employee', exact: true });
    // A key press before hydration is lost; retry until the view really switched.
    await expect(async () => {
      await employee.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'Employee dashboard' })).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });

    const link = tileOn(page, 'my_open_tasks').getByRole('link', { name: /Open the list behind/ });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/work\?.*open=true/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'My work', level: 2 })).toBeVisible();
  });
});
