import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, choose, field, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  removeLaborRatesFor,
  restrictUserToRole,
  restoreEntitlements,
  seedForeignDuties,
  seedForeignLaborRate,
  seedUtilizationFacts,
  setTenantPlan,
  snapshotEntitlements,
  sweepUtilizationLeftovers,
  type EntitlementSnapshot,
  type ForeignDuties,
  type ForeignRate,
  type UtilizationFixture,
} from '../fixtures/work-database';

/**
 * Flow W - authentic utilization and confidential labor cost (DP-MASTER WP-15.S1),
 * driven through the real UI of apps/web with the persisted outcome asserted beside
 * every visible one. Environment as Flow S (see docs/development/work-gui-stack.md);
 * it needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * The hand-calculated Monday (2031-03-03) for Demo Employee:
 *   approved timesheet 09:00-13:00 (240, billable, on the project)
 *   verified contribution 11:00-15:00 (240): only 13:00-15:00 (120) is new
 *   => recognised 360 = 6h, overlap removed 120, one row loses minutes
 *   blocker 10:00-11:00 => blocked 60
 *   pending timesheet 2h and unverified contribution 1h: reported, NOT recognised
 * Tuesday 2031-03-04: approved hours-only 2h (not billable) for the employee and 1h
 * for the manager (who has no rate). Cost with a 10/h rate to 03-03 and 12/h from
 * 03-04: 360 x 10/60 = 60.00, 120 x 12/60 = 24.00, total 84.00; the manager's 60
 * minutes are unrated. Billable 240 x 25/60 = 100.00. Margin 100.00 - 84.00 = 16.00.
 *
 * REPEATABILITY: the fixture rows, the rates, the project and the foreign tenant are
 * created with unique ids / a per-run suffix and removed in afterAll (cleanup failures
 * are reported, not swallowed); the plan rows of the tenant are snapshotted and
 * restored exactly.
 */

const EVIDENCE_DIR = join(__dirname, '..', '..', 'docs', 'programs', 'dp-master', 'evidence');
const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const DAY = '2031-03-03';
const NEXT_DAY = '2031-03-04';
const FROM = `${DAY}T00:00:00.000Z`;
const TO = '2031-03-04T00:00:00.000Z'; // exclusive end of the Monday
const TO_TWO_DAYS = '2031-03-05T00:00:00.000Z';
const MONDAY_QUERY = `from=${FROM}&to=${TO}`;
const TWO_DAY_QUERY = `from=${FROM}&to=${TO_TWO_DAYS}`;

const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const cleanups: Array<{ what: string; run: () => Promise<unknown> }> = [];
const snapshots: EntitlementSnapshot[] = [];
let fixture: UtilizationFixture | null = null;
let project: { id: string; name: string } | null = null;
let foreign: ForeignDuties | null = null;
let foreignRate: ForeignRate | null = null;
let ceoRole: { restore: () => Promise<void> } | null = null;

/** "6h", "1h 30m", "45m", "0m" -> minutes. */
function minutesOf(text: string): number {
  const hours = /(\d+)\s*h/.exec(text);
  const minutes = /(\d+)\s*m/.exec(text);
  return (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
}

async function shoot(page: Page, name: string, width: number) {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.setViewportSize({ width, height: 900 });
  await page.screenshot({ path: join(EVIDENCE_DIR, `w-${name}-${width}.png`) });
}

async function showUtilization(page: Page, from: string, to: string) {
  // The page loads a default period on mount and disables the button while it loads. On a
  // cold server a click made during that load is swallowed, the table keeps the DEFAULT
  // period, and everything asserted afterwards (the sources dialog above all) reads the
  // wrong week. Wait for the button, then for the response for THIS period (ITEM-0257).
  const button = page.getByRole('button', { name: 'Show utilization' });
  await expect(button).toBeEnabled({ timeout: 120_000 });
  await field(page, 'Period start').fill(from);
  await field(page, 'Period end').fill(to);
  const answered = page.waitForResponse(
    (r) => r.url().includes('/work-utilization') && r.url().includes(encodeURIComponent(`${from}T00:00:00.000Z`)) && r.status() === 200,
    { timeout: 120_000 },
  );
  await button.click();
  await answered;
}

function personRow(page: Page, name: string): Locator {
  return page.getByRole('row').filter({ hasText: name });
}

async function openSources(page: Page, name: string) {
  await page.getByRole('button', { name: `Sources for ${name}` }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`Sources for ${name}`) });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Counted minutes add up to the recognised figure.')).toBeVisible({ timeout: 60_000 });
  return dialog;
}

async function createProject(label: string) {
  const units = await ws.a.api('manager', 'GET', '/api/business-units');
  const list = (Array.isArray(units) ? units : units.items) as Array<{ id: string }>;
  const created = await ws.a.api('manager', 'POST', '/api/projects', {
    name: `E2E ${label} ${RUN}`,
    code: `W${label.slice(0, 3)}-${RUN}`.toUpperCase().slice(0, 20),
    projectManagerEmployeeId: ws.a.employeeIds.manager,
    businessUnitId: list[0].id,
  });
  cleanups.push({
    what: `delete project ${label}`,
    run: async () => {
      const result = await ws.a.raw('ceo', 'DELETE', `/api/projects/${created.id}`);
      if (result.status >= 300) throw new Error(`delete project -> ${result.status}`);
    },
  });
  return created as { id: string; name: string };
}

/** Poll the API as a role until the tenant's plan decides the status the journey expects. */
async function expectStatusEventually(role: 'employee' | 'manager' | 'hr' | 'ceo', path: string, status: number) {
  await expect
    .poll(async () => (await ws.a.raw(role, 'GET', path)).status, {
      timeout: 180_000,
      intervals: [5_000],
      message: `${role} GET ${path} -> ${status}`,
    })
    .toBe(status);
}

test.describe('Flow W - utilization and labor cost', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: the evidence is seeded through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');

    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);
    // The demo ceo@ account also holds the admin roles; for these journeys it is only the CEO role.
    ceoRole = await restrictUserToRole(A_SLUG, 'ceo@dijipeople.local', 'ceo');

    const warm = await ws.a.contexts.ceo.newPage();
    for (const path of ['/work', '/work/utilization', '/work/labor-cost', '/projects']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
    await warm.close();

    // What an interrupted earlier run left behind.
    await sweepUtilizationLeftovers(A_SLUG, 2031, 3);
    await removeLaborRatesFor(A_SLUG, [ws.a.employeeIds.employee, ws.a.employeeIds.manager]);

    project = await createProject('labor');
    fixture = await seedUtilizationFacts({
      slug: A_SLUG,
      employeeId: ws.a.employeeIds.employee,
      managerEmployeeId: ws.a.employeeIds.manager,
      projectId: project.id,
      day: DAY,
      nextDay: NEXT_DAY,
      year: 2031,
      month: 3,
    });
    // The entitlement cache needs a moment to see the plan written straight to the database.
    await expectStatusEventually('hr', '/api/labor-rates', 200);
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
    // The CEO account gets its admin roles back first: deleting the project needs them.
    if (ceoRole) await attempt('restore ceo roles', ceoRole.restore);
    if (foreignRate) await attempt('foreign rate', foreignRate.cleanup);
    if (foreign) await attempt('foreign tenant', foreign.cleanup);
    if (fixture) await attempt('utilization fixture', fixture.cleanup);
    if (ws.a) {
      await attempt('labor rates', () =>
        removeLaborRatesFor(A_SLUG, [ws.a.employeeIds.employee, ws.a.employeeIds.manager]),
      );
      for (const cleanup of cleanups.reverse()) await attempt(cleanup.what, cleanup.run);
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW W CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  /* =============================================== 1. EMPLOYEE ===== */

  test.describe('1 an employee', () => {
    test.describe.configure({ mode: 'serial' });

    test('sees only their own utilization, reconciled to source, and cannot reach labor cost', async () => {
      test.setTimeout(240_000);
      const page = await ws.a.open('employee', '/work/utilization');
      await expect(page.getByRole('heading', { name: 'Utilization', level: 2 })).toBeVisible({ timeout: 60_000 });
      await showUtilization(page, DAY, DAY);

      const own = personRow(page, 'Demo Employee');
      await expect(own).toBeVisible({ timeout: 60_000 });
      await expect(personRow(page, 'Demo Manager')).toHaveCount(0);

      // The API, as the employee: exactly one person, and the hand-calculated minutes.
      const api = await ws.a.api('employee', 'GET', `/api/work-utilization?${MONDAY_QUERY}`);
      expect(api.people).toHaveLength(1);
      const mine = api.people[0];
      expect(mine).toMatchObject({
        employeeId: ws.a.employeeIds.employee,
        recognisedMinutes: 360, // 240 + (240 - 120 overlap) = 360
        overlapRemovedMinutes: 120,
        overlapsRejected: 1,
        blockedMinutes: 60,
        unrecognised: { pendingTimesheetMinutes: 120, unverifiedContributionMinutes: 60, disputedContributionMinutes: 0 },
      });
      const capacity = mine.capacityMinutes as number;
      expect(capacity).toBeGreaterThan(0);
      // missing = capacity - recognised - blocked, floored at zero; percent = recognised / capacity.
      expect(mine.missingMinutes).toBe(Math.max(0, capacity - 360 - 60));
      expect(mine.utilizationPercent).toBe(Math.round((360 / capacity) * 100));

      // The same figures on screen, in words and minutes (cells: person, capacity, recognised, blocked, missing, overtime, billable, utilization).
      await expect(own.getByRole('cell').nth(2)).toHaveText('6h');
      await expect(own.getByRole('cell').nth(3)).toHaveText('1h');
      expect(minutesOf((await own.getByRole('cell').nth(1).innerText()) ?? '')).toBe(capacity);
      await expect(own.getByRole('cell').nth(7)).toContainText(`${mine.utilizationPercent}%`);
      await shoot(page, 'utilization-employee', 1280);

      // Another person's figures and sources are not theirs to read.
      const other = await ws.a.api('employee', 'GET', `/api/work-utilization?${MONDAY_QUERY}&employeeId=${ws.a.employeeIds.manager}`);
      expect(other.people).toEqual([]);
      expect(
        (await ws.a.raw('employee', 'GET', `/api/work-utilization/${ws.a.employeeIds.manager}/sources?${MONDAY_QUERY}`)).status,
      ).toBe(404);

      // Labor cost: the navigation entry is hidden, the page refuses, the API answers 403.
      const nav = page.getByRole('navigation', { name: 'Main menu' });
      await expect(nav.getByRole('link', { name: 'Utilization' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Labor Cost' })).toHaveCount(0);
      const denied = await ws.a.open('employee', '/work/labor-cost');
      await expect(denied.getByText('You do not have access to this area.')).toBeVisible({ timeout: 60_000 });
      await expect(denied.getByRole('button', { name: 'Add rate' })).toHaveCount(0);
      expect((await ws.a.raw('employee', 'GET', '/api/labor-rates')).status).toBe(403);
      expect((await ws.a.raw('employee', 'POST', '/api/labor-rates', {})).status).toBe(403);
      expect(
        (await ws.a.raw('employee', 'GET', `/api/work-labor-cost/projects/${project!.id}?${MONDAY_QUERY}`)).status,
      ).toBe(403);
    });
  });

  /* ================================================ 2. MANAGER ===== */

  test.describe('2 a manager', () => {
    test.describe.configure({ mode: 'serial' });

    test('sees the team, and the drill-through reconciles to the source rows', async () => {
      test.setTimeout(240_000);
      const page = await ws.a.open('manager', '/work/utilization');
      await showUtilization(page, DAY, DAY);
      await expect(personRow(page, 'Demo Employee')).toBeVisible({ timeout: 60_000 });
      await expect(personRow(page, 'Demo Manager')).toBeVisible();

      // A person with no evidence is shown with their capacity and a missing figure, never an invented score.
      const quiet = personRow(page, 'Demo Manager');
      await expect(quiet.getByRole('cell').nth(2)).toHaveText('0m');

      const dialog = await openSources(page, 'Demo Employee');
      await expect(dialog.getByRole('group', { name: 'Recognised' })).toContainText('6h');
      await expect(dialog.getByRole('group', { name: 'Blocked' })).toContainText('1h');
      // Every figure reconciles: the counted minutes of the rows add up to the recognised tile.
      const counted = await dialog.getByTestId('source-counted').allInnerTexts();
      expect(counted.reduce((total, text) => total + minutesOf(text), 0)).toBe(360);
      // The overlap decision is in words on every row that lost minutes or was not recognised.
      await expect(dialog.getByText('Partly counted')).toBeVisible();
      await expect(dialog.getByText('Not recognised').first()).toBeVisible();
      await expect(dialog.getByText('Beside effort')).toBeVisible();
      await expect(dialog.getByText('Pending approval')).toBeVisible();
      await expect(dialog.getByText('Unverified', { exact: true })).toBeVisible();

      const api = await ws.a.api('manager', 'GET', `/api/work-utilization/${ws.a.employeeIds.employee}/sources?${MONDAY_QUERY}`);
      expect(api.reconciles).toBe(true);
      const apiCounted = (api.rows as Array<{ countedMinutes: number }>).reduce((t, r) => t + r.countedMinutes, 0);
      expect(apiCounted).toBe(api.figures.recognisedMinutes);
      await shoot(page, 'utilization-sources', 1280);

      // A manager holds no labor rates: nav hidden, page refuses, API 403.
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Labor Cost' })).toHaveCount(0);
      expect((await ws.a.raw('manager', 'GET', '/api/labor-rates')).status).toBe(403);
    });

    test('keyboard: the sources dialog opens from the keyboard, traps focus and returns it on Escape', async () => {
      test.setTimeout(180_000);
      const page = await ws.a.open('manager', '/work/utilization');
      await showUtilization(page, DAY, DAY);
      const button = page.getByRole('button', { name: 'Sources for Demo Employee' });
      await expect(button).toBeVisible({ timeout: 60_000 });
      await button.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: /Sources for Demo Employee/ });
      await expect(dialog).toBeVisible();
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Tab');
        expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
    });
  });

  /* ================================================ 3. HR + CEO ===== */

  test.describe('3 labor rates and project cost', () => {
    test.describe.configure({ mode: 'serial' });

    async function addRate(page: Page, person: RegExp, amount: string, from: string) {
      await page.getByRole('button', { name: 'Add rate' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add rate' });
      await expect(dialog).toBeVisible();
      // Validation first: nothing chosen, then a zero rate.
      await dialog.getByRole('button', { name: 'Save rate' }).click();
      await expect(dialog.getByRole('alert')).toContainText('Choose a person.');
      await choose(page, dialog, 'Person', person);
      await field(dialog, 'Rate per hour').fill('0');
      await field(dialog, 'Effective from').fill(from);
      await dialog.getByRole('button', { name: 'Save rate' }).click();
      await expect(dialog.getByRole('alert')).toContainText('greater than zero');
      await field(dialog, 'Rate per hour').fill(amount);
      await dialog.getByRole('button', { name: 'Save rate' }).click();
      await expect(dialog).toBeHidden({ timeout: 60_000 });
    }

    async function showCost(page: Page) {
      await choose(page, page, 'Project', project!.name);
      await field(page, 'Cost period start').fill(DAY);
      await field(page, 'Cost period end').fill(NEXT_DAY);
      await page.getByRole('button', { name: 'Show cost' }).click();
      const result = page.getByTestId('cost-result');
      await expect(result).toBeVisible({ timeout: 60_000 });
      return result;
    }

    test('HR creates a rate; the CEO reads project cost with the unrated time called out', async () => {
      test.setTimeout(300_000);
      const hr = await ws.a.open('hr', '/work/labor-cost');
      await expect(hr.getByRole('heading', { name: 'Labor cost', level: 2 })).toBeVisible({ timeout: 60_000 });
      await addRate(hr, /Demo Employee/, '10', '2031-01-01');
      const row = hr.getByRole('row').filter({ hasText: 'Demo Employee' });
      await expect(row).toContainText('10.0000 USD');
      await expect(row).toContainText('From 2031-01-01');
      await expect(row.getByText('Current')).toBeVisible();

      // The cost is the CEO's to read: HR holds the rates but not project-costs.read (ADR-0033).
      const ceo = await ws.a.open('ceo', '/work/labor-cost');
      const result = await showCost(ceo);
      // Employee: 360 x 10/60 = 60.00 (03-03) + 120 x 10/60 = 20.00 (03-04) = 80.00. The manager's 60 minutes are unrated.
      await expect(result.getByTestId('margin-USD')).toContainText('Cost: 80.00 USD');
      await expect(result.getByTestId('margin-USD')).toContainText('Billable value: Unavailable');
      await expect(result.getByTestId('margin-USD')).toContainText('Margin: Unavailable');
      await expect(result.getByRole('group', { name: 'Unrated cost time', exact: true })).toContainText('1h');
      await expect(result.getByRole('group', { name: 'Recognised time', exact: true })).toContainText('9h');
      await expect(result.getByRole('group', { name: 'Billable time', exact: true })).toContainText('4h');
      await expect(result.getByText('1h had no cost rate in force and is not costed.')).toBeVisible();
      await shoot(ceo, 'labor-cost-before-change', 1280);
    });

    test('HR changes the rate mid-period: the cost changes and the old window is preserved', async () => {
      test.setTimeout(300_000);
      // The billable rate has its own kind and does not collide with the cost rate.
      await ws.a.api('hr', 'POST', '/api/labor-rates', {
        employeeId: ws.a.employeeIds.employee,
        kind: 'BILLABLE',
        amount: 25,
        currency: 'USD',
        effectiveFrom: '2031-01-01',
      });

      const hr = await ws.a.open('hr', '/work/labor-cost');
      await addRate(hr, /Demo Employee/, '12', NEXT_DAY);
      await expect(hr.getByRole('row').filter({ hasText: '12.0000 USD' })).toContainText('From 2031-03-04');
      // The old window is preserved, ended the day before, and no longer current.
      const old = hr.getByRole('row').filter({ hasText: '2031-01-01 to 2031-03-03' });
      await expect(old).toContainText('10.0000 USD');
      await expect(old.getByText('Ended')).toBeVisible();

      const stored = await ws.a.api('hr', 'GET', `/api/labor-rates?employeeId=${ws.a.employeeIds.employee}&kind=COST`);
      const byAmount = new Map((stored.rates as Array<Record<string, unknown>>).map((r) => [r.amount, r]));
      expect(byAmount.get('10.0000')).toMatchObject({ effectiveFrom: '2031-01-01', effectiveTo: '2031-03-03' });
      expect(byAmount.get('12.0000')).toMatchObject({ effectiveFrom: '2031-03-04', effectiveTo: null });

      // An overlapping rate is refused (the window starts inside an existing one) and the screen says so.
      const overlap = await ws.a.raw('hr', 'POST', '/api/labor-rates', {
        employeeId: ws.a.employeeIds.employee,
        kind: 'COST',
        amount: 11,
        currency: 'USD',
        effectiveFrom: '2031-02-01',
      });
      expect(overlap.status).toBe(409);

      const ceo = await ws.a.open('ceo', '/work/labor-cost');
      const result = await showCost(ceo);
      // 60.00 + 120 x 12/60 = 24.00 = 84.00; billable 240 x 25/60 = 100.00; margin 16.00.
      const usd = result.getByTestId('margin-USD');
      await expect(usd).toContainText('Cost: 84.00 USD');
      await expect(usd).toContainText('Billable value: 100.00 USD');
      await expect(usd).toContainText('Margin: 16.00 USD');
      await shoot(ceo, 'labor-cost-after-change', 1280);

      const api = await ws.a.api('ceo', 'GET', `/api/work-labor-cost/projects/${project!.id}?${TWO_DAY_QUERY}`);
      expect(api.cost.byCurrency).toEqual([{ currency: 'USD', amount: '84.00', minutes: 480 }]);
      expect(api.cost.unratedMinutes).toBe(60);
      expect(api.margin).toEqual([{ currency: 'USD', cost: '84.00', billableValue: '100.00', margin: '16.00' }]);
      // An aggregate: nobody's rate or person appears in it.
      expect(JSON.stringify(api)).not.toMatch(/employeeId|"rate"|10\.0000|12\.0000|25\.0000/);

    });

    test('the CEO reads rates but cannot manage them; nothing else returns a rate', async () => {
      test.setTimeout(240_000);
      const page = await ws.a.open('ceo', '/work/labor-cost');
      await expect(page.getByRole('row').filter({ hasText: 'Demo Employee' }).first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('button', { name: 'Add rate' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^End rate for/ })).toHaveCount(0);
      expect((await ws.a.raw('ceo', 'POST', '/api/labor-rates', {})).status).toBe(403);
      expect(
        (
          await ws.a.raw('ceo', 'POST', '/api/labor-rates', {
            employeeId: ws.a.employeeIds.employee,
            kind: 'COST',
            amount: 99,
            currency: 'USD',
            effectiveFrom: '2032-01-01',
          })
        ).status,
      ).toBe(403);

      // No other response carries a rate: utilization, sources, workload, the employee record.
      const forbidden = /laborRate|costRate|billableRate|hourlyRate|"rate"|10\.0000|12\.0000|25\.0000/i;
      for (const [role, path] of [
        ['manager', `/api/work-utilization?${TWO_DAY_QUERY}`],
        ['manager', `/api/work-utilization/${ws.a.employeeIds.employee}/sources?${TWO_DAY_QUERY}`],
        ['manager', `/api/work-items/workload?${TWO_DAY_QUERY}`],
        ['hr', `/api/work-utilization/${ws.a.employeeIds.employee}/sources?${TWO_DAY_QUERY}`],
        ['hr', `/api/employees/${ws.a.employeeIds.employee}`],
        ['employee', `/api/work-utilization?${TWO_DAY_QUERY}`],
      ] as const) {
        const response = await ws.a.raw(role, 'GET', path);
        expect(response.status, `${role} ${path}`).toBe(200);
        expect(forbidden.test(JSON.stringify(response.body)), `${role} ${path} leaks a rate`).toBe(false);
      }
    });

    // ITEM-0251 (ADR-0033): HR holds the rates (labor-rates.*) but not project-costs.read,
    // which only the CEO and the administrators hold. The refusal is the permission guard's.
    test('HR holds the rates but not project cost: the cost route answers 403 while the rates stay 200', async () => {
      const response = await ws.a.raw('hr', 'GET', `/api/work-labor-cost/projects/${project!.id}?${MONDAY_QUERY}`);
      expect(response.status).toBe(403);
      expect((await ws.a.raw('hr', 'GET', '/api/labor-rates')).status).toBe(200);
    });
  });

  /* ======================================== 4. CROSS-TENANT ===== */

  test.describe('4 another tenant', () => {
    test('ids from another tenant answer 404 on every route, and none leaks into a list', async () => {
      test.setTimeout(240_000);
      foreign = await seedForeignDuties(RUN, ws.a.employeeIds.employee);
      foreignRate = await seedForeignLaborRate(foreign.tenantId);

      const sources = await ws.a.raw('hr', 'GET', `/api/work-utilization/${foreignRate.employeeId}/sources?${MONDAY_QUERY}`);
      expect(sources.status).toBe(404);
      const create = await ws.a.raw('hr', 'POST', '/api/labor-rates', {
        employeeId: foreignRate.employeeId,
        kind: 'COST',
        amount: 5,
        currency: 'USD',
        effectiveFrom: '2032-01-01',
      });
      expect(create.status).toBe(404);
      const end = await ws.a.raw('hr', 'POST', `/api/labor-rates/${foreignRate.rateId}/end`, { effectiveTo: '2031-12-31' });
      expect(end.status).toBe(404);
      const cost = await ws.a.raw('ceo', 'GET', `/api/work-labor-cost/projects/${foreignRate.projectId}?${MONDAY_QUERY}`);
      expect(cost.status).toBe(404);
      const list = await ws.a.api('hr', 'GET', '/api/labor-rates');
      expect(JSON.stringify(list)).not.toContain(foreignRate.rateId);
      const people = await ws.a.api('hr', 'GET', `/api/work-utilization?${MONDAY_QUERY}`);
      expect(JSON.stringify(people)).not.toContain(foreignRate.employeeId);
    });
  });

  /* ===================================== 5. ACCESSIBILITY / SIZE ===== */

  test.describe('5 accessibility and responsive layout', () => {
    test.describe.configure({ mode: 'serial' });

    test('no serious or critical axe violations, and no horizontal scroll at 390, 768 and 1280', async () => {
      test.setTimeout(600_000);
      const findings: string[] = [];
      for (const [role, path, ready] of [
        ['manager', '/work/utilization', 'Show utilization'],
        ['ceo', '/work/labor-cost', 'Show cost'],
      ] as const) {
        const page = await ws.a.open(role, path);
        await expect(page.getByRole('button', { name: ready })).toBeVisible({ timeout: 60_000 });
        if (path === '/work/utilization') await showUtilization(page, DAY, DAY);
        for (const width of [1280, 768, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForLoadState('networkidle').catch(() => undefined);
          expect(await scrollsSideways(page), `${path} scrolls sideways at ${width}px`).toBe(false);
          const found = blocking(await auditPage(page));
          if (found.length) findings.push(`${path} @${width}\n${describeViolations(found)}`);
          await shoot(page, path.includes('utilization') ? 'utilization-a11y' : 'labor-cost-a11y', width);
        }
        if (path === '/work/utilization') {
          for (const width of [390, 1280]) {
            await page.setViewportSize({ width, height: 900 });
            const dialog = await openSources(page, 'Demo Employee');
            expect(await scrollsSideways(page), `sources dialog scrolls the page sideways at ${width}px`).toBe(false);
            const found = blocking(await auditPage(page));
            if (found.length) findings.push(`sources dialog @${width}\n${describeViolations(found)}`);
            await dialog.getByRole('button', { name: 'Close' }).click();
            await expect(dialog).toBeHidden();
          }
        }
        await ws.a.release(page);
      }
      expect(findings, findings.join('\n\n')).toEqual([]);
    });
  });

  /* ============================== 6. ENTITLEMENTS (last: they change the plan) ===== */

  test.describe('6 plan entitlements', () => {
    test.describe.configure({ mode: 'serial' });

    const UTILIZATION = `/api/work-utilization?${MONDAY_QUERY}`;
    const RATES = '/api/labor-rates';

    test('Starter-like is refused on utilization; Growth-like gets utilization but not labor cost; Enterprise-like gets both', async () => {
      test.setTimeout(1_200_000);
      const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json());
      const enforced = Boolean(health?.entitlementEnforcement?.enforced);
      test.info().annotations.push({ type: 'entitlement-enforcement', description: JSON.stringify(health?.entitlementEnforcement) });

      const wall = /not part of your current subscription/i;

      // Starter: neither. The plan wall is in the UI; the API refuses when enforcing.
      await setTenantPlan(A_SLUG, 'starter');
      if (enforced) {
        await expectStatusEventually('manager', UTILIZATION, 403);
        await expectStatusEventually('hr', RATES, 403);
      }
      await expect
        .poll(
          async () => {
            const page = await ws.a.open('manager', '/work/utilization');
            const text = await page.locator('body').innerText();
            await ws.a.release(page);
            return wall.test(text);
          },
          { timeout: 180_000, intervals: [10_000], message: 'Starter shows the plan wall on utilization' },
        )
        .toBe(true);
      const starterNav = await ws.a.open('manager', '/work');
      await expect(starterNav.getByText(wall)).toBeVisible({ timeout: 60_000 });
      await expect(starterNav.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Utilization' })).toHaveCount(0);
      await shoot(starterNav, 'starter-wall', 1280);
      await ws.a.release(starterNav);

      // Growth: utilization yes, labor cost no.
      await setTenantPlan(A_SLUG, 'growth');
      await expectStatusEventually('manager', UTILIZATION, 200);
      if (enforced) await expectStatusEventually('hr', RATES, 403);
      const growthUtil = await ws.a.open('manager', '/work/utilization');
      await expect(growthUtil.getByRole('heading', { name: 'Utilization', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(growthUtil.getByText(wall)).toHaveCount(0);
      await ws.a.release(growthUtil);
      await expect
        .poll(
          async () => {
            const page = await ws.a.open('ceo', '/work/labor-cost');
            const text = await page.locator('body').innerText();
            await ws.a.release(page);
            return wall.test(text);
          },
          { timeout: 180_000, intervals: [10_000], message: 'Growth shows the plan wall on labor cost' },
        )
        .toBe(true);
      const growthNav = await ws.a.open('ceo', '/work/utilization');
      await expect(growthNav.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Labor Cost' })).toHaveCount(0);
      await ws.a.release(growthNav);

      // Enterprise: both.
      await setTenantPlan(A_SLUG, 'enterprise');
      await expectStatusEventually('manager', UTILIZATION, 200);
      await expectStatusEventually('hr', RATES, 200);
      await expect
        .poll(
          async () => {
            const page = await ws.a.open('ceo', '/work/labor-cost');
            const text = await page.locator('body').innerText();
            await ws.a.release(page);
            return /Project cost and margin/.test(text) && !wall.test(text);
          },
          { timeout: 180_000, intervals: [10_000], message: 'Enterprise shows labor cost' },
        )
        .toBe(true);
    });
  });
});
