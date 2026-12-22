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
 * Flow AS - DP-MASTER WP-13.S2. Announcements with audience targeting and read receipts
 * (/announcements) driven through the real UI of apps/web, with the persisted outcome asserted beside
 * every visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR drafts an announcement addressed to one department (a refusal is named for an empty
 * form and for no audience), publishes it, and the employee in that department sees it and opens it
 * (which records the read) while the manager, who sits in another department for this run, does not
 * see it and cannot fetch it by id. HR sees the aggregate read count and the per-person list; the
 * employee gets no such list. An everyone notice reaches the manager as well; archiving it removes it
 * from the feed. Every page is checked at 390, 768 and 1280 px for sideways scroll and
 * critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every record carries RUN in its title; afterAll removes exactly those rows and puts
 * the manager's department back.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const PATH = '/announcements';
const TEAM_NOTICE = `Fire drill ${RUN}`;
const EVERYONE_NOTICE = `Office closed ${RUN}`;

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

test.describe('Flow AS - announcements', () => {
  test.describe.configure({ mode: 'serial' });
  let employeeDepartment = '';
  let employeeDepartmentName = '';
  let managerOriginalDepartment: string | null = null;
  let teamNoticeId = '';
  let everyoneNoticeId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const feedIds = async (role: 'employee' | 'manager' | 'hr') =>
    ((await ws.a.api(role, 'GET', '/api/announcements')) as { items: Array<{ id: string }> }).items.map((i) => i.id);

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
    // The employee sits in one department and the manager in another for this run; the manager's
    // own department is put back afterwards.
    await withGuiDb(async (db) => {
      const departments = (await db.query('select id, name from "Department" order by name limit 2')).rows as Array<{ id: string; name: string }>;
      expect(departments.length, 'the tenant has two departments').toBe(2);
      const current = await db.query('select "departmentId" from "Employee" where id = $1', [ws.a.employeeIds.manager]);
      managerOriginalDepartment = (current.rows[0]?.departmentId as string | null) ?? null;
      employeeDepartment = departments[0].id;
      employeeDepartmentName = departments[0].name;
      await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.employee, departments[0].id]);
      await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.manager, departments[1].id]);
    });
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
      await attempt('flow AS rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "Announcement" where title ilike $1', [`%${RUN}%`]);
          if (ws.a?.employeeIds?.manager) {
            await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.manager, managerOriginalDepartment]);
          }
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AS CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR drafts and publishes a notice for one department, with a reason for every refusal', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Announcements', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New announcement', exact: true }), 'New announcement');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the announcement a title.');
    await field(dialog, 'Title').fill(TEAM_NOTICE);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Write the announcement.');
    await field(dialog, 'Announcement').fill('Assemble at the car park at 10:00.');
    await dialog.getByRole('checkbox', { name: 'Everyone' }).uncheck();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose who this reaches.');
    await dialog.getByRole('checkbox', { name: employeeDepartmentName, exact: true }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const mine = row(page, TEAM_NOTICE).filter({ hasText: 'Draft' });
    await expect(mine).toBeVisible({ timeout: 30_000 });
    await mine.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(row(page, TEAM_NOTICE).filter({ hasText: 'Published' })).toBeVisible({ timeout: 30_000 });
    const stored = await withGuiDb(async (db) =>
      (await db.query('select id, status, "revision" from "Announcement" where title = $1', [TEAM_NOTICE])).rows[0] as { id: string; status: string; revision: number },
    );
    expect(stored.status).toBe('PUBLISHED');
    teamNoticeId = stored.id;
    const audience = await withGuiDb(async (db) =>
      (await db.query('select type, "targetId" from "AnnouncementAudience" where "announcementId" = $1', [teamNoticeId])).rows as Array<{ type: string; targetId: string }>,
    );
    expect(audience).toEqual([{ type: 'DEPARTMENT', targetId: employeeDepartment }]);
    const refused = await ws.a.raw('employee', 'POST', '/api/announcements', {
      title: `Nope ${RUN}`,
      body: 'x',
      audiences: [{ type: 'ALL' }],
    });
    expect(refused.status).toBe(403);
    noConsoleProblems('publish');
  });

  test('the addressed employee sees it and opens it, and the manager outside the department cannot', async () => {
    test.setTimeout(300_000);
    const employee = await openAs('employee', PATH);
    await expect(row(employee, TEAM_NOTICE).filter({ hasText: 'Unread' })).toBeVisible({ timeout: 60_000 });
    await clickOpening(employee, row(employee, TEAM_NOTICE).getByRole('button', { name: 'Open', exact: true }), TEAM_NOTICE);
    await expect(employee.getByRole('dialog')).toContainText('Assemble at the car park at 10:00.');
    await employee.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(row(employee, TEAM_NOTICE).filter({ hasText: 'Read' })).toBeVisible({ timeout: 30_000 });
    const reads = await withGuiDb(async (db) =>
      (await db.query('select count(*)::int as n from "AnnouncementRead" where "announcementId" = $1', [teamNoticeId])).rows[0].n as number,
    );
    expect(reads).toBe(1);
    await ws.a.release(employee);

    const manager = await openAs('manager', PATH);
    await expect(manager.getByRole('heading', { name: 'Announcements', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(row(manager, TEAM_NOTICE)).toHaveCount(0);
    expect(await feedIds('manager')).not.toContain(teamNoticeId);
    const byId = await ws.a.raw('manager', 'GET', `/api/announcements/${teamNoticeId}`);
    expect(byId.status).toBe(404);
    expect(byId.body.errorCode).toBe('ANNOUNCEMENT_NOT_FOUND');
    const forged = await ws.a.raw('manager', 'POST', `/api/announcements/${teamNoticeId}/read`, {});
    expect(forged.status).toBe(404);
    noConsoleProblems('read');
  });

  test('HR sees the aggregate and who has read it; the employee gets no such list', async () => {
    test.setTimeout(300_000);
    const hr = await openAs('hr', PATH);
    await expect(row(hr, TEAM_NOTICE).filter({ hasText: 'Published' })).toBeVisible({ timeout: 60_000 });
    await clickOpening(hr, row(hr, TEAM_NOTICE).filter({ hasText: 'Published' }).getByRole('button', { name: 'Who has read it', exact: true }), /^Who has read/);
    const dialog = await dialogOf(hr, /^Who has read/);
    await expect(dialog).toContainText(/1 of \d+ have read it\./);
    await expect(dialog.getByRole('listitem').filter({ hasNotText: 'Not yet' })).toHaveCount(1);
    await hr.getByRole('button', { name: 'Close', exact: true }).click();
    const denied = await ws.a.raw('employee', 'GET', `/api/announcements/${teamNoticeId}/receipts`);
    expect(denied.status).toBe(403);
    noConsoleProblems('receipts');
  });

  test('an everyone notice reaches the manager too, and archiving removes it from the feed', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    const dialog = await clickOpening(hr, hr.getByRole('button', { name: 'New announcement', exact: true }), 'New announcement');
    await field(dialog, 'Title').fill(EVERYONE_NOTICE);
    await field(dialog, 'Announcement').fill('The office is closed on Friday.');
    await dialog.getByRole('checkbox', { name: 'Pin to the top' }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await row(hr, EVERYONE_NOTICE).filter({ hasText: 'Draft' }).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(row(hr, EVERYONE_NOTICE).filter({ hasText: 'Published' })).toBeVisible({ timeout: 30_000 });
    everyoneNoticeId = (await withGuiDb(async (db) => (await db.query('select id from "Announcement" where title = $1', [EVERYONE_NOTICE])).rows[0].id)) as string;

    const manager = await openAs('manager', PATH);
    await expect(row(manager, EVERYONE_NOTICE)).toBeVisible({ timeout: 60_000 });
    await expect(row(manager, EVERYONE_NOTICE)).toContainText('Pinned');
    expect(await feedIds('employee')).toContain(everyoneNoticeId);
    await ws.a.release(manager);

    await row(hr, EVERYONE_NOTICE).filter({ hasText: 'Published' }).getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(row(hr, EVERYONE_NOTICE).filter({ hasText: 'Archived' })).toBeVisible({ timeout: 30_000 });
    expect(await feedIds('employee')).not.toContain(everyoneNoticeId);
    expect(await feedIds('manager')).not.toContain(everyoneNoticeId);
    noConsoleProblems('everyone and archive');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Announcements', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') await expect(row(page, TEAM_NOTICE).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
          // The tables reflow on the next frame after a resize; measure once that has happened.
          await page.waitForTimeout(600);
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
