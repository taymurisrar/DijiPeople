import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, choose, field, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow AZ - DP-MASTER WP-13.S5. Service cases (/service-cases) driven through the real UI of apps/web, with
 * the persisted outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and skips loudly
 * without it.
 *
 * Journey: HR creates a default queue through the UI (a refusal is named for a working day that ends before
 * it starts) and puts HR in it; the employee's request becomes case 1 in that queue; HR takes it, replies,
 * writes an internal note, waits for the requester and resolves it; the employee sees the reply and not the
 * note, replies (which resumes the case) and confirms it; the manager holds no queue and is refused the
 * queue and the case. Every page is checked at 390, 768 and 1280 px for sideways scroll and critical/serious
 * axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every item, type and queue carries RUN in its name; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409|429)/;

const PATH = '/service-cases';
const ITEM = `Desk ${RUN}`;
const TYPE = `Access question ${RUN}`;
const QUEUE = `Desk queue ${RUN}`;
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

function noConsoleProblems(what: string) {
  expect(consoleProblems.splice(0), `${what}: console errors`).toEqual([]);
}

test.describe('Flow AZ - service cases', () => {
  test.describe.configure({ mode: 'serial' });
  let caseId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: the line is written through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');
    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr', 'admin']);
    const warm = await ws.a.contexts.hr.newPage();
    await warm.goto(`${WEB}${PATH}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    await warm.close();
    // The catalogue is the previous slice's screen; the type the employee asks for is set up through its API.
    const item = (await ws.a.api('hr', 'POST', '/api/service-catalog/items', { name: ITEM, description: 'Ask the desk.' })) as { id: string };
    await ws.a.api('hr', 'POST', `/api/service-catalog/items/${item.id}/types`, {
      name: TYPE,
      formFields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: true, maxLength: 80 }],
    });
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
      await attempt('flow AZ rows', () =>
        withGuiDb(async (db) => {
          const items = 'select id from "ServiceCatalogItem" where name ilike $1';
          await db.query(`delete from "ServiceCase" where "requestId" in (select id from "ServiceRequest" where "catalogItemId" in (${items}))`, [`%${RUN}%`]);
          await db.query('delete from "ServiceCaseQueue" where name ilike $1', [`%${RUN}%`]);
          await db.query(`delete from "ServiceRequest" where "catalogItemId" in (${items})`, [`%${RUN}%`]);
          await db.query(`delete from "ServiceRequestType" where "catalogItemId" in (${items})`, [`%${RUN}%`]);
          await db.query('delete from "ServiceCatalogItem" where name ilike $1', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AZ CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR creates the default queue with a reason for a bad working day, and puts HR in it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Service cases', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New queue', exact: true }), 'New queue');
    await field(dialog, 'Name').fill(QUEUE);
    await field(dialog, 'Working day starts').fill('18:00');
    await dialog.getByRole('button', { name: 'Save queue', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('The working day must end after it starts.');
    await field(dialog, 'Working day starts').fill('09:00');
    await dialog.getByRole('checkbox', { name: 'Default queue' }).check();
    await dialog.getByRole('button', { name: 'Save queue', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, QUEUE)).toContainText('Default, Active', { timeout: 30_000 });
    const hrUser = await withGuiDb(async (db) => (await db.query('select id from "User" where email = $1', ['hr@dijipeople.local'])).rows[0].id as string);
    const queueId = await withGuiDb(async (db) => (await db.query('select id from "ServiceCaseQueue" where name = $1', [QUEUE])).rows[0].id as string);
    await ws.a.api('hr', 'PUT', `/api/service-cases/manage/queues/${queueId}/members`, { members: [{ userId: hrUser, role: 'LEAD' }] });
    noConsoleProblems('queue');
  });

  test('the employee request becomes a case; HR takes it, replies, notes, waits and resolves', async () => {
    test.setTimeout(480_000);
    const typeId = await withGuiDb(async (db) => (await db.query('select id from "ServiceRequestType" where name = $1', [TYPE])).rows[0].id as string);
    await ws.a.api('employee', 'POST', '/api/service-catalog/requests', { typeId, answers: { reason: 'My badge does not open the lab' } });
    caseId = await withGuiDb(async (db) => (await db.query('select c.id from "ServiceCase" c join "ServiceRequest" r on r.id = c."requestId" where r."typeName" = $1', [TYPE])).rows[0].id as string);
    const stored = await withGuiDb(async (db) => (await db.query('select status, "queueId", "ownerUserId" from "ServiceCase" where id = $1', [caseId])).rows[0] as { status: string; queueId: string | null; ownerUserId: string | null });
    expect(stored.status).toBe('OPEN');
    expect(stored.queueId).not.toBeNull();
    expect(stored.ownerUserId).toBeNull();

    const hr = await openAs('hr', PATH);
    const open = row(hr, TYPE).filter({ hasText: 'Open' }).getByRole('button', { name: /^Open case/ }).first();
    const dialog = await clickOpening(hr, open, new RegExp(`^Case #\\d+: ${TYPE}`));
    await expect(dialog).toContainText('My badge does not open the lab');
    await dialog.getByRole('button', { name: 'Take this case', exact: true }).click();
    await expect(dialog).toContainText('In progress', { timeout: 30_000 });
    await field(dialog, 'Reply or note').fill('Looking into your badge now.');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog).toContainText('Looking into your badge now.', { timeout: 30_000 });
    await field(dialog, 'Reply or note').fill('Badge system flagged this user twice.');
    await dialog.getByRole('checkbox', { name: 'Internal note, not shown to the requester' }).check();
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog).toContainText('Badge system flagged this user twice.', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Wait for requester', exact: true }).click();
    await expect(dialog).toContainText('Waiting for requester', { timeout: 30_000 });
    expect(await withGuiDb(async (db) => (await db.query('select status, "ownerUserId" from "ServiceCase" where id = $1', [caseId])).rows[0] as { status: string; ownerUserId: string | null })).toMatchObject({ status: 'PENDING_REQUESTER' });
    await ws.a.release(hr);

    const employee = await openAs('employee', PATH);
    const mine = await clickOpening(employee, row(employee, TYPE).getByRole('button', { name: /^Open case/ }).first(), new RegExp(`^Case #\\d+: ${TYPE}`));
    await expect(mine).toContainText('Looking into your badge now.');
    await expect(mine).not.toContainText('Badge system flagged this user twice.');
    await expect(mine).toContainText('the service team');
    await field(mine, 'Your reply').fill('It is the north door.');
    await mine.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(mine).toContainText('It is the north door.', { timeout: 30_000 });
    await expect(mine).toContainText('In progress', { timeout: 30_000 });
    await ws.a.release(employee);

    const hr2 = await openAs('hr', PATH);
    const again = await clickOpening(hr2, row(hr2, TYPE).getByRole('button', { name: /^Open case/ }).first(), new RegExp(`^Case #\\d+: ${TYPE}`));
    await field(again, 'How it was resolved').fill('Re-enrolled the badge for the north door.');
    await again.getByRole('button', { name: 'Resolve', exact: true }).click();
    await expect(again).toContainText('Resolved', { timeout: 30_000 });
    await ws.a.release(hr2);

    const employee2 = await openAs('employee', PATH);
    const done = await clickOpening(employee2, row(employee2, TYPE).getByRole('button', { name: /^Open case/ }).first(), new RegExp(`^Case #\\d+: ${TYPE}`));
    await expect(done).toContainText('Re-enrolled the badge for the north door.');
    await done.getByRole('button', { name: 'Confirm it is resolved', exact: true }).click();
    await expect(done).toContainText('Closed', { timeout: 30_000 });
    expect(await withGuiDb(async (db) => (await db.query('select status, "slaState" from "ServiceCase" where id = $1', [caseId])).rows[0] as { status: string })).toMatchObject({ status: 'CLOSED' });
    const internal = await withGuiDb(async (db) => (await db.query('select count(*)::int as n from "ServiceCaseEvent" where "caseId" = $1 and visibility = \'INTERNAL\' and kind = \'COMMENT\'', [caseId])).rows[0].n as number);
    expect(internal).toBe(1);
    noConsoleProblems('case');
  });

  test('the manager holds no queue and is refused the queue and the case', async () => {
    test.setTimeout(240_000);
    expect((await ws.a.raw('manager', 'GET', '/api/service-cases/queue')).status).toBe(403);
    expect((await ws.a.raw('manager', 'GET', `/api/service-cases/mine/${caseId}`)).status).toBe(404);
    expect((await ws.a.raw('employee', 'GET', `/api/service-cases/handle/${caseId}`)).status).toBe(403);
    expect((await ws.a.raw('manager', 'POST', '/api/service-cases/manage/sla/sweep', {})).status).toBe(403);
    const page = await openAs('manager', PATH);
    await expect(page.getByRole('heading', { name: 'Service cases', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'New queue', exact: true })).toHaveCount(0);
    noConsoleProblems('manager');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Service cases', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') await expect(row(page, TYPE).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          await page.waitForTimeout(600);
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
