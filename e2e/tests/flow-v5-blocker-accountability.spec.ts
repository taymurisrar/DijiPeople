import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import {
  auditPage,
  blocking,
  describeViolations,
  scrollsSideways,
} from '../fixtures/accessibility';
import {
  Workspace,
  choose,
  newTenantTarget,
  RUN,
  WEB,
  ymd,
} from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow V5 - blockers resolved through linked decisions and actions, and the
 * accountability trends (DP-MASTER WP-38.S2), driven through the real UI of apps/web
 * with an assertion on the persisted outcome (through the API) beside every
 * visible one.
 *
 *   1  EMPLOYEE   - sees the decision and the action they own; the manager's
 *                   action reads "1 action not visible" and is never named; the
 *                   trends are their own
 *   2  MANAGER    - resolve by decision is refused (on the decision field) while
 *                   ANY action is open, then allowed once both are done
 *   3  HR         - trends equal the list at the same scope; an undetermined cause
 *                   is its own row; repeat blockers drill through to the list;
 *                   an empty period says "Unavailable"
 *   4  ISOLATION  - another tenant's blocker and decision are 404 over the API
 *   5  ENTITLEMENT- Starter refuses the page and the API, Growth allows them
 *   6  RESPONSIVE - no sideways scroll, dialog fits, three widths
 *   7  KEYBOARD   - the panel is focus-trapped and escapable, the trends reachable
 *
 * Environment: as Flow R/S/U (E2E_WEB_URL, E2E_API_URL, E2E_TENANT_SLUG,
 * E2E_WEB_PASSWORD, E2E_DATABASE_URL for the DB-backed journeys).
 *
 * REPEATABILITY: every record carries the per-run prefix; blockers and decisions
 * have no delete API by design, so on a throwaway stack the run removes its own rows
 * through the guarded DB fixture and reports any it could not remove.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const P = `E2E-V5 ${RUN}`;

let ws: Workspace;
const snapshots: EntitlementSnapshot[] = [];
const cleanupFailures: string[] = [];

const at = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(10, 0, 0, 0);
  return d.toISOString();
};

type Seeded = {
  itemId: string;
  itemTitle: string;
  blockerId: string;
  reason: string;
  decisionId: string;
  decisionTitle: string;
  employeeAction: string;
  managerAction: string;
  employeeActionTitle: string;
  managerActionTitle: string;
};

async function inProgress(title: string): Promise<{ id: string }> {
  const item = (await ws.api('employee', 'POST', '/api/work-items', {
    kind: 'TASK',
    title,
  })) as { id: string };
  await ws.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'IN_PROGRESS' });
  return item;
}

/** A blocker raised by the employee, a decision about it, and one action each for the employee and the manager. */
async function seed(label: string): Promise<Seeded> {
  const itemTitle = `${P} ${label} work`;
  const item = await inProgress(itemTitle);
  const reason = `${P} ${label} blocker`;
  const blocker = (await ws.api('employee', 'POST', `/api/work-items/${item.id}/blockers`, {
    category: 'WAITING_ON_APPROVAL',
    reason,
  })) as { id: string };
  const decisionTitle = `${P} ${label} decision`;
  const decision = (await ws.api('manager', 'POST', '/api/work-decisions', {
    title: decisionTitle,
    decision: 'Appoint a standing delegate',
    blockerId: blocker.id,
  })) as { id: string };
  const employeeActionTitle = `${P} ${label} employee action`;
  const managerActionTitle = `${P} ${label} manager action`;
  const a = (await ws.api('manager', 'POST', `/api/work-decisions/${decision.id}/actions`, {
    title: employeeActionTitle,
    ownerEmployeeId: ws.employeeIds.employee,
    dueAt: at(3),
  })) as { workItemId: string };
  const b = (await ws.api('manager', 'POST', `/api/work-decisions/${decision.id}/actions`, {
    title: managerActionTitle,
    ownerEmployeeId: ws.employeeIds.manager,
    dueAt: at(4),
  })) as { workItemId: string };
  return {
    itemId: item.id,
    itemTitle,
    blockerId: blocker.id,
    reason,
    decisionId: decision.id,
    decisionTitle,
    employeeAction: a.workItemId,
    managerAction: b.workItemId,
    employeeActionTitle,
    managerActionTitle,
  };
}

async function finish(role: 'employee' | 'manager', workItemId: string) {
  await ws.api(role, 'POST', `/api/work-items/${workItemId}/transition`, { to: 'IN_PROGRESS' });
  await ws.api(role, 'POST', `/api/work-items/${workItemId}/transition`, { to: 'DONE' });
}

function dialogOf(page: Page): Locator {
  return page.getByRole('dialog');
}

async function openDialogWith(page: Page, opener: Locator) {
  await expect(async () => {
    await opener.click();
    await expect(dialogOf(page)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

/** Find a blocker row by its reason, and open its linked decisions and actions. */
async function openLinks(page: Page, reason: string) {
  const search = page.getByPlaceholder('Search blockers');
  const opener = page.getByRole('button', { name: `Linked decisions and actions: ${reason}`, exact: true });
  await expect(search).toBeVisible({ timeout: 60_000 });
  // A fill made before hydration is lost: search again until the row is really there.
  await expect(async () => {
    await search.fill('');
    await search.fill(reason);
    await expect(opener).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await openDialogWith(page, opener);
  await expect(dialogOf(page).getByRole('heading', { name: 'Linked decisions and actions' })).toBeVisible();
}

async function openTrends(page: Page) {
  await page.getByRole('radio', { name: 'Trends', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show trends', exact: true })).toBeVisible({ timeout: 60_000 });
}

function tile(page: Page, label: string): Locator {
  return page.getByRole('group', { name: label, exact: true });
}

async function tileNumber(page: Page, label: string): Promise<number> {
  const text = (await tile(page, label).locator('p').nth(1).textContent()) ?? '';
  return Number(text.replace(/[^0-9]/g, ''));
}

/** The period the Trends tab opens on, as the API takes it. */
function defaultPeriodQuery(bucket: 'WEEK' | 'MONTH' = 'WEEK') {
  const from = ymd(-83);
  const end = new Date(`${ymd(0)}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    from: `${from}T00:00:00.000Z`,
    to: end.toISOString(),
    query: `from=${from}T00:00:00.000Z&to=${end.toISOString()}&bucket=${bucket}`,
  };
}

test.describe('Flow V5 - blocker accountability', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    if (HAVE_DB) snapshots.push(await snapshotEntitlements(A_SLUG));
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);

    const warm = await ws.contexts.ceo.newPage();
    for (const path of ['/work/blockers', '/work']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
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
    if (HAVE_DB) {
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch((e) => cleanupFailures.push(`entitlements: ${String(e)}`));
      // Blockers, decisions and their work have no delete API (by design): remove this run's rows only.
      await withGuiDb(async (db) => {
        const step = async (what: string, sql: string) => {
          try {
            await db.query(sql, [`${P}%`]);
          } catch (e) {
            cleanupFailures.push(`${what}: ${String(e)}`);
          }
        };
        await step('decision actions', `delete from "DecisionAction" where "decisionId" in (select id from "WorkDecision" where title like $1)`);
        await step('decisions', `delete from "WorkDecision" where title like $1`);
        await step('blockers', `delete from "WorkItemBlocker" where reason like $1`);
        await step('work items', `delete from "WorkItem" where title like $1`);
      }).catch((e) => cleanupFailures.push(`database: ${String(e)}`));
    }
    await ws?.close();
    if (cleanupFailures.length) console.error(`FLOW V5 CLEANUP FAILURES\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup of this run\'s rows').toEqual([]);
  });

  /* ======================================================== 1. EMPLOYEE ==== */

  test.describe('1 employee', () => {
    test.describe.configure({ mode: 'serial' });
    let s: Seeded;

    test.beforeAll(async () => {
      s = await seed('employee');
    });

    test('sees the decision, the action they own, and a count for the one they cannot see', async () => {
      const page = await ws.open('employee', '/work/blockers');
      await expect(page.getByRole('heading', { name: 'Blockers', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
      await openLinks(page, s.reason);
      const dialog = dialogOf(page);
      const decisions = dialog.getByRole('list', { name: 'Linked decisions', exact: true });
      await expect(decisions).toContainText(s.decisionTitle, { timeout: 30_000 });
      // The status carries text, not colour alone.
      await expect(decisions.getByText('Decided', { exact: true })).toBeVisible();
      const actions = dialog.getByRole('list', { name: `Actions from ${s.decisionTitle}` });
      await expect(actions).toContainText(s.employeeActionTitle);
      await expect(actions).toContainText('Owner:');
      await expect(actions).toContainText('Due:');
      // Hidden things are counted, never named.
      await expect(dialog.getByText('1 action not visible')).toBeVisible();
      await expect(dialog).not.toContainText(s.managerActionTitle);

      const api = (await ws.api('employee', 'GET', `/api/work-blockers/${s.blockerId}/links`)) as {
        decisions: Array<{ id: string; actions: unknown[]; openActionCount: number }>;
        hiddenActions: number;
        hiddenDecisions: number;
      };
      expect(api.decisions.map((d) => d.id)).toEqual([s.decisionId]);
      expect(api.decisions[0].actions).toHaveLength(1);
      expect(api.decisions[0].openActionCount).toBe(2); // the hidden one still counts
      expect(api.hiddenActions).toBe(1);
      expect(api.hiddenDecisions).toBe(0);
    });

    test('cannot resolve by a decision while an action is open, and the refusal is on the decision field', async () => {
      const page = await ws.open('employee', '/work/blockers');
      await openLinks(page, s.reason);
      const dialog = dialogOf(page);
      await choose(page, dialog, 'Resolved by decision', s.decisionTitle);
      await dialog.getByLabel(/^Resolution/).fill('Delegate appointed');
      await dialog.getByRole('button', { name: 'Resolve blocker', exact: true }).click();
      await expect(dialog.getByText(/2 actions from this decision are still open/)).toBeVisible({ timeout: 30_000 });
      const row = (await ws.api('employee', 'GET', `/api/work-blockers?workItemId=${s.itemId}`)) as { items: Array<{ status: string }> };
      expect(row.items[0].status).toBe('OPEN');
    });

    test('the trends are their own, and equal the list at their reach', async () => {
      const page = await ws.open('employee', '/work/blockers');
      await openTrends(page);
      await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
      const { from, to, query } = defaultPeriodQuery();
      const api = (await ws.api('employee', 'GET', `/api/work-blockers/trends?${query}`)) as { totals: { raised: number; resolved: number } };
      expect(await tileNumber(page, 'Raised in period')).toBe(api.totals.raised);
      const list = async (extra: string) =>
        ((await ws.api('employee', 'GET', `/api/work-blockers?raisedFrom=${from}&raisedTo=${to}&take=100${extra}`)) as { total: number }).total;
      expect((await list('&status=OPEN')) + (await list('&status=RESOLVED'))).toBe(api.totals.raised);
    });
  });

  /* ========================================================= 2. MANAGER ===== */

  test.describe('2 manager', () => {
    test.describe.configure({ mode: 'serial' });
    let s: Seeded;

    test.beforeAll(async () => {
      s = await seed('manager');
    });

    test('resolve by decision is refused while any action is open, then allowed once both are done', async () => {
      const page = await ws.open('manager', '/work/blockers');
      await openLinks(page, s.reason);
      let dialog = dialogOf(page);
      // The manager sees both actions and no hidden count.
      const actions = dialog.getByRole('list', { name: `Actions from ${s.decisionTitle}` });
      await expect(actions).toContainText(s.employeeActionTitle, { timeout: 30_000 });
      await expect(actions).toContainText(s.managerActionTitle);
      await expect(dialog.getByText(/not visible/)).toHaveCount(0);

      // Only decided decisions linked to this blocker are offered.
      await dialog.getByRole('combobox', { name: /^Resolved by decision/ }).click();
      await expect(page.getByRole('option', { name: s.decisionTitle })).toBeVisible();
      await page.getByRole('option', { name: s.decisionTitle }).click();
      await dialog.getByLabel(/^Resolution/).fill('Delegate appointed');
      await dialog.getByRole('button', { name: 'Resolve blocker', exact: true }).click();
      await expect(dialog.getByText(/2 actions from this decision are still open/)).toBeVisible({ timeout: 30_000 });
      const stillOpen = (await ws.api('manager', 'GET', `/api/work-blockers?workItemId=${s.itemId}`)) as { items: Array<{ status: string }> };
      expect(stillOpen.items[0].status).toBe('OPEN');

      // One done, one open: still refused (and the count follows).
      await finish('employee', s.employeeAction);
      await dialog.getByRole('button', { name: 'Resolve blocker', exact: true }).click();
      await expect(dialog.getByText(/1 action from this decision is still open/)).toBeVisible({ timeout: 30_000 });

      // Both done: the same click now resolves it.
      await finish('manager', s.managerAction);
      dialog = dialogOf(page);
      await dialog.getByRole('button', { name: 'Resolve blocker', exact: true }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 30_000 });
      const resolved = (await ws.api('manager', 'GET', `/api/work-blockers?workItemId=${s.itemId}`)) as {
        items: Array<{ status: string; resolution: string }>;
      };
      expect(resolved.items[0]).toMatchObject({ status: 'RESOLVED', resolution: 'Delegate appointed' });
    });

    test('a resolved blocker keeps its linked decisions in its history', async () => {
      const page = await ws.open('manager', '/work/blockers');
      await page.getByRole('combobox', { name: /^Status/ }).click();
      await page.getByRole('option', { name: 'Resolved', exact: true }).click();
      await openLinks(page, s.reason);
      const dialog = dialogOf(page);
      await expect(dialog.getByText('All actions done')).toBeVisible({ timeout: 30_000 });
      // No resolve control on a closed blocker.
      await expect(dialog.getByRole('button', { name: 'Resolve blocker', exact: true })).toHaveCount(0);
    });

    test('resolving without naming a decision works as it always did', async () => {
      const plain = await seed('plain');
      const page = await ws.open('manager', '/work/blockers');
      await openLinks(page, plain.reason);
      const dialog = dialogOf(page);
      await dialog.getByLabel(/^Resolution/).fill('Sorted another way');
      await dialog.getByRole('button', { name: 'Resolve blocker', exact: true }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 30_000 });
      const row = (await ws.api('manager', 'GET', `/api/work-blockers?workItemId=${plain.itemId}`)) as { items: Array<{ status: string }> };
      expect(row.items[0].status).toBe('RESOLVED');
    });
  });

  /* ============================================================= 3. HR ====== */

  test.describe('3 HR trends', () => {
    test.describe.configure({ mode: 'serial' });
    let first: string;
    let second: string;
    let itemId: string;

    test.beforeAll(async () => {
      const item = await inProgress(`${P} trend work`);
      itemId = item.id;
      first = ((await ws.api('employee', 'POST', `/api/work-items/${itemId}/blockers`, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: `${P} trend one`,
      })) as { id: string }).id;
      second = ((await ws.api('employee', 'POST', `/api/work-items/${itemId}/blockers`, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: `${P} trend two`,
      })) as { id: string }).id;
      // A reviewer, not a party to the delay, judges the first one. The second stays undetermined.
      await ws.api('manager', 'POST', `/api/work-blockers/${first}/cause`, { cause: 'EXTERNAL', note: 'Supplier outage' });
    });

    test('the figures equal the list at the same scope, and UNDETERMINED is a row of its own', async () => {
      const page = await ws.open('hr', '/work/blockers');
      await openTrends(page);
      await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
      const { from, to, query } = defaultPeriodQuery();
      const api = (await ws.api('hr', 'GET', `/api/work-blockers/trends?${query}`)) as {
        totals: {
          raised: number;
          open: number;
          resolved: number;
          cancelled: number;
          byCause: Array<{ key: string; count: number }>;
          byCauseClass: Array<{ key: string; count: number }>;
        };
        repeat: { count: number; ids: string[] };
      };
      expect(await tileNumber(page, 'Raised in period')).toBe(api.totals.raised);
      expect(await tileNumber(page, 'Resolved in period')).toBe(api.totals.resolved);
      expect(await tileNumber(page, 'Still open')).toBe(api.totals.open);
      expect(await tileNumber(page, 'Cancelled')).toBe(api.totals.cancelled);

      // The same numbers from the blocker list at HR's reach.
      const list = async (extra: string) =>
        ((await ws.api('hr', 'GET', `/api/work-blockers?raisedFrom=${from}&raisedTo=${to}&take=100${extra}`)) as { total: number }).total;
      expect((await list('&status=OPEN')) + (await list('&status=RESOLVED'))).toBe(api.totals.raised);
      expect(await list('&status=CANCELLED')).toBe(api.totals.cancelled);

      // Every cause is its own row, UNDETERMINED included; nothing is reallocated.
      const byCause = page.getByRole('region', { name: 'Blockers by cause' });
      for (const [key, label] of [
        ['UNDETERMINED', 'Cause not determined'],
        ['EXTERNAL', 'External'],
        ['WORKER_CONTROLLABLE', 'Worker-controllable'],
        ['TEAM_CONTROLLABLE', 'Team-controllable'],
        ['MANAGEMENT', 'Management'],
      ] as const) {
        const row = byCause.getByRole('row').filter({ hasText: label }).first();
        await expect(row, key).toBeVisible();
        const expected = api.totals.byCause.find((c) => c.key === key)!.count;
        await expect(row.getByRole('cell').nth(1)).toHaveText(String(expected));
      }
      expect(api.totals.byCause.find((c) => c.key === 'UNDETERMINED')!.count).toBeGreaterThanOrEqual(1);
      expect(api.totals.byCause.find((c) => c.key === 'EXTERNAL')!.count).toBeGreaterThanOrEqual(1);
      // The class split keeps the undetermined apart.
      const classes = page.getByRole('region', { name: 'Controllable, external or management, and not determined' });
      await expect(classes.getByText('Cause not determined', { exact: true })).toBeVisible();
      await expect(classes.getByText('External or management', { exact: true })).toBeVisible();
      await expect(classes.getByText('Controllable by workers or team', { exact: true })).toBeVisible();
      expect(api.totals.byCauseClass.reduce((n, c) => n + c.count, 0)).toBe(api.totals.raised);
      // Blocked time is shown beside effort, labelled as such.
      await expect(tile(page, 'Blocked time (beside effort)')).toBeVisible();
    });

    test('repeat blockers drill through to the same blockers in the list', async () => {
      const page = await ws.open('hr', '/work/blockers');
      await openTrends(page);
      await expect(tile(page, 'Repeat blockers')).toBeVisible({ timeout: 60_000 });
      const { query } = defaultPeriodQuery();
      const api = (await ws.api('hr', 'GET', `/api/work-blockers/trends?${query}`)) as { repeat: { count: number; ids: string[] } };
      expect(api.repeat.ids).toContain(second); // the second blocker on the same work item
      expect(await tileNumber(page, 'Repeat blockers')).toBe(api.repeat.count);
      await page.getByRole('button', { name: 'Show repeat blockers', exact: true }).click();
      await expect(page.getByText(`Repeat blockers: ${api.repeat.ids.length}`)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('status').filter({ hasText: /Showing \d+ of \d+ blockers/ })).toContainText(
        `of ${api.repeat.ids.length} blockers`,
      );
      await expect(page.getByText(`${P} trend two`).first()).toBeVisible();
    });

    test('a period with nothing in it says "Unavailable" and why', async () => {
      const page = await ws.open('hr', '/work/blockers');
      await openTrends(page);
      await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
      await page.getByLabel('Trends period start').fill('2020-01-06');
      await page.getByLabel('Trends period end').fill('2020-01-19');
      await page.getByRole('button', { name: 'Show trends', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Unavailable', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('No blockers were raised, resolved or open in this period.')).toBeVisible();
      await expect(tile(page, 'Raised in period')).toHaveCount(0);
    });

    test('an over-long or reversed period is refused before any request', async () => {
      const page = await ws.open('hr', '/work/blockers');
      await openTrends(page);
      await page.getByLabel('Trends period start').fill('2024-01-01');
      await page.getByLabel('Trends period end').fill('2026-01-01');
      await page.getByRole('button', { name: 'Show trends', exact: true }).click();
      await expect(page.getByRole('alert').filter({ hasText: /at most 365 days/ })).toBeVisible();
      await page.getByLabel('Trends period start').fill('2026-02-01');
      await page.getByLabel('Trends period end').fill('2026-01-01');
      await page.getByRole('button', { name: 'Show trends', exact: true }).click();
      await expect(page.getByRole('alert').filter({ hasText: /must end on or after/ })).toBeVisible();
    });

    test('the month grouping is offered and the API agrees with the buckets', async () => {
      const page = await ws.open('hr', '/work/blockers');
      await openTrends(page);
      await page.getByRole('radio', { name: 'Month', exact: true }).click();
      await page.getByRole('button', { name: 'Show trends', exact: true }).click();
      const { query } = defaultPeriodQuery('MONTH');
      const api = (await ws.api('hr', 'GET', `/api/work-blockers/trends?${query}`)) as { buckets: Array<{ start: string }>; totals: { raised: number } };
      const table = page.getByRole('region', { name: 'Blockers by period' });
      await expect(table.getByRole('row')).toHaveCount(api.buckets.length + 1, { timeout: 30_000 });
      expect(await tileNumber(page, 'Raised in period')).toBe(api.totals.raised);
    });
  });

  /* ======================================================= 4. ISOLATION ===== */

  test.describe('4 cross-tenant', () => {
    test("another tenant's blocker and decision ids are 404 over the API and never counted", async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL (a second tenant is created in the throwaway database)');
      const slug = `e2e-v5-${RUN}`.toLowerCase();
      const { query } = defaultPeriodQuery();
      const before = (await ws.api('ceo', 'GET', `/api/work-blockers/trends?${query}`)) as { totals: { raised: number; blockedMinutes: number } };
      const ids = await withGuiDb(async (db) => {
        const customer = await db.query(`select id from "CustomerAccount" limit 1`);
        const tenant = await db.query(
          `insert into "Tenant" (id, "customerAccountId", name, slug, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id`,
          [customer.rows[0]?.id, `E2E V5 ${RUN}`, slug],
        );
        const tenantId = tenant.rows[0].id as string;
        const item = await db.query(
          `insert into "WorkItem" (id, "tenantId", kind, title, "updatedAt") values (gen_random_uuid()::text, $1, 'TASK', $2, now()) returning id`,
          [tenantId, `${P} foreign work`],
        );
        const blocker = await db.query(
          `insert into "WorkItemBlocker" (id, "tenantId", "workItemId", category, reason, "raisedAt", "updatedAt") values (gen_random_uuid()::text, $1, $2, 'OTHER', $3, now(), now()) returning id`,
          [tenantId, item.rows[0].id, `${P} foreign blocker`],
        );
        const decision = await db.query(
          `insert into "WorkDecision" (id, "tenantId", title, decision, "blockerId", "updatedAt") values (gen_random_uuid()::text, $1, $2, 'foreign', $3, now()) returning id`,
          [tenantId, `${P} foreign decision`, blocker.rows[0].id],
        );
        return { tenantId, blocker: blocker.rows[0].id as string, decision: decision.rows[0].id as string };
      });
      try {
        for (const role of ['employee', 'manager', 'hr', 'ceo'] as const) {
          expect((await ws.raw(role, 'GET', `/api/work-blockers/${ids.blocker}/links`)).status, `${role} links`).toBe(404);
        }
        // A foreign decision cannot resolve one of our blockers, and ours is untouched.
        const own = await seed('isolation');
        const refused = await ws.raw('manager', 'POST', `/api/work-blockers/${own.blockerId}/resolve`, {
          resolution: 'cross tenant',
          resolvedByDecisionId: ids.decision,
        });
        expect(refused.status).toBe(404);
        expect((await ws.raw('manager', 'POST', `/api/work-blockers/${ids.blocker}/resolve`, { resolution: 'cross tenant' })).status).toBe(404);
        const after = (await ws.api('ceo', 'GET', `/api/work-blockers/trends?${query}`)) as { totals: { raised: number; blockedMinutes: number } };
        // The foreign blocker is in no figure: only this tenant's own new one is.
        expect(after.totals.raised).toBe(before.totals.raised + 1);
        const listed = (await ws.api('ceo', 'GET', `/api/work-blockers?take=100&ids=${ids.blocker}`)) as { total: number };
        expect(listed.total).toBe(0);
        const stillThere = await withGuiDb((db) => db.query(`select status from "WorkItemBlocker" where id = $1`, [ids.blocker]));
        expect(stillThere.rows[0].status).toBe('OPEN');
      } finally {
        await withGuiDb(async (db) => {
          await db.query(`delete from "WorkDecision" where "tenantId" = $1`, [ids.tenantId]);
          await db.query(`delete from "WorkItemBlocker" where "tenantId" = $1`, [ids.tenantId]);
          await db.query(`delete from "WorkItem" where "tenantId" = $1`, [ids.tenantId]);
          await db.query(`delete from "Tenant" where id = $1`, [ids.tenantId]);
        }).catch((e) => cleanupFailures.push(`foreign tenant: ${String(e)}`));
      }
    });
  });

  /* ==================================================== 5. ENTITLEMENT ===== */

  test.describe('5 entitlement', () => {
    test('Starter refuses the page and the API; Growth allows them', async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to change the tenant plan');
      test.setTimeout(900_000);
      const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => null);
      const enforced = Boolean(health?.entitlementEnforcement?.enforced);
      const { query } = defaultPeriodQuery();
      const offered = async (present: boolean) => {
        await expect
          .poll(
            async () => {
              const r = await ws.raw('ceo', 'GET', '/work/blockers');
              return !String(r.body).includes('not part of your current subscription');
            },
            { timeout: 180_000, intervals: [5_000], message: `Work management ${present ? 'offered' : 'withdrawn'} by the plan` },
          )
          .toBe(present);
      };
      try {
        await setTenantPlan(A_SLUG, 'growth');
        await offered(true);
        const allowed = await ws.open('manager', '/work/blockers');
        await expect(allowed.getByRole('heading', { name: 'Blockers', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
        await openTrends(allowed);
        await expect(allowed.getByRole('button', { name: 'Show trends', exact: true })).toBeVisible();
        expect((await ws.raw('manager', 'GET', `/api/work-blockers/trends?${query}`)).status).toBe(200);
        await ws.release(allowed);

        await setTenantPlan(A_SLUG, 'starter');
        await offered(false);
        const wall = await ws.open('manager', '/work/blockers');
        await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
        await expect(wall.getByRole('radio', { name: 'Trends' })).toHaveCount(0);
        await ws.release(wall);
        const api = await ws.raw('manager', 'GET', `/api/work-blockers/trends?${query}`);
        const links = await ws.raw('manager', 'GET', `/api/work-blockers/${globalThis.crypto.randomUUID()}/links`);
        if (enforced) {
          expect(api.status).toBe(403);
          expect(String(api.body?.errorCode ?? api.body?.code)).toMatch(/ENTITLED/);
          expect(links.status).toBe(403);
        } else {
          expect(api.status, 'REPORT_ONLY lets the call through').toBe(200);
        }
      } finally {
        await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
        for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
        await offered(true).catch(() => undefined);
      }
    });
  });

  /* ===================================================== 6. RESPONSIVE ===== */

  test.describe('6 responsive', () => {
    const VIEWPORTS = [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    let s: Seeded;

    test.beforeAll(async () => {
      s = await seed('responsive');
    });

    for (const viewport of VIEWPORTS) {
      test(`blockers, trends and the linked-decisions panel at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
        test.setTimeout(180_000);
        const page = await ws.contexts.manager.newPage();
        ws.pages.add(page);
        await page.setViewportSize(viewport);
        await page.goto(`${WEB}/work/blockers`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: 'Blockers', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        expect(await scrollsSideways(page), 'the blockers list scrolls sideways').toBe(false);

        await openLinks(page, s.reason);
        const dialog = dialogOf(page);
        await expect(dialog.getByRole('list', { name: 'Linked decisions' })).toBeVisible({ timeout: 30_000 });
        const box = (await dialog.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height, 'dialog taller than the viewport').toBeLessThanOrEqual(viewport.height + 1);
        expect(await scrollsSideways(page), 'sideways with the panel open').toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`links-${viewport.width}.png`) });
        await page.keyboard.press('Escape');
        await expect(dialogOf(page)).toHaveCount(0);

        await openTrends(page);
        await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        expect(await scrollsSideways(page), 'the trends scroll sideways').toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`trends-${viewport.width}.png`), fullPage: true });
        await ws.release(page);
      });
    }
  });

  /* ============================================ 7. KEYBOARD AND ACCESSIBILITY */

  test.describe('7 keyboard and accessibility', () => {
    let s: Seeded;

    test.beforeAll(async () => {
      s = await seed('a11y');
    });

    test('the list, the trends and the open panel have no blocking accessibility violations', async () => {
      test.setTimeout(240_000);
      const page = await ws.open('manager', '/work/blockers');
      await expect(page.getByRole('heading', { name: 'Blockers', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      let violations = blocking(await auditPage(page));
      expect(violations, `list\n${describeViolations(violations)}`).toEqual([]);

      await openLinks(page, s.reason);
      await expect(dialogOf(page).getByRole('list', { name: 'Linked decisions' })).toBeVisible({ timeout: 30_000 });
      violations = blocking(await auditPage(page));
      expect(violations, `panel\n${describeViolations(violations)}`).toEqual([]);
      await page.keyboard.press('Escape');

      await openTrends(page);
      await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      violations = blocking(await auditPage(page));
      expect(violations, `trends\n${describeViolations(violations)}`).toEqual([]);
    });

    test('the panel is focus-trapped and Escape closes it, returning focus to the opener', async () => {
      const page = await ws.open('manager', '/work/blockers');
      await expect(page.getByPlaceholder('Search blockers')).toBeVisible({ timeout: 60_000 });
      await page.getByPlaceholder('Search blockers').fill(s.reason);
      const opener = page.getByRole('button', { name: `Linked decisions and actions: ${s.reason}`, exact: true });
      await expect(async () => {
        await opener.focus();
        await page.keyboard.press('Enter');
        await expect(dialogOf(page)).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      const dialog = dialogOf(page);
      await expect(dialog.getByRole('list', { name: 'Linked decisions' })).toBeVisible({ timeout: 30_000 });
      for (let i = 0; i < 25; i += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
        expect(inside, `focus escaped the panel on Tab ${i + 1}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });

    test('the trends are reachable and operable from the keyboard', async () => {
      const page = await ws.open('manager', '/work/blockers');
      const trends = page.getByRole('radio', { name: 'Trends', exact: true });
      await expect(trends).toBeVisible({ timeout: 60_000 });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        reached = await trends.evaluate((el) => el === document.activeElement);
      }
      expect(reached, 'the Trends control is reachable by Tab').toBe(true);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Show trends', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(trends).toHaveAttribute('aria-checked', 'true');
      await page.getByRole('button', { name: 'Show trends', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(tile(page, 'Raised in period')).toBeVisible({ timeout: 60_000 });
    });
  });
});
