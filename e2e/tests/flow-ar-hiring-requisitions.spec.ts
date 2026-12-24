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
 * Flow AR - DP-MASTER WP-07.S1. Hiring requisitions with a headcount budget and an approval
 * (/recruitment/requisitions) driven through the real UI of apps/web, with the persisted outcome
 * asserted beside every visible one. Environment as Flow AB (docs/development/work-gui-stack.md);
 * needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR sets a department headcount budget of 2 (an empty form is refused with a reason). The
 * manager raises a requisition for 1 (refusals named), submits it, and cannot decide it (no Approve
 * button, and the API refuses). The manager's own manager (HR here) approves it; admin opens the
 * position exactly once (a second attempt is refused). A requisition for 3 goes past the remaining
 * budget: the approval is refused with the reason, then HR approves it as an explicit exception with a
 * note. Every page is checked at 390, 768 and 1280 px for sideways scroll and critical/serious axe
 * violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every record carries RUN in its name; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

const PATH = '/recruitment/requisitions';
const SMALL = `Support analyst ${RUN}`;
const BIG = `Support lead ${RUN}`;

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

test.describe('Flow AR - hiring requisitions', () => {
  test.describe.configure({ mode: 'serial' });
  let originalManager: string | null = null;
  let departmentName = '';
  let smallId = '';
  let bigId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const decide = (role: 'employee' | 'manager' | 'hr' | 'admin', id: string, body: object) =>
    ws.a.raw(role, 'POST', `/api/hiring-requisitions/${id}/decision`, body);

  async function raise(page: Page, title: string, headcount: string) {
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New requisition', exact: true }), 'New requisition');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Name the position.');
    await field(dialog, 'Position').fill(title);
    await field(dialog, 'Headcount').fill('0');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Headcount must be a whole number of at least 1.');
    await field(dialog, 'Headcount').fill(headcount);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose the department.');
    await chooseSettled(page, dialog, 'Department', departmentName);
    await field(dialog, 'Needed by').fill('2027-03-15');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the justification.');
    await field(dialog, 'Justification').fill('Growth in the support queue');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, title)).toContainText('Draft', { timeout: 30_000 });
    await row(page, title).getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(row(page, title)).toContainText('Awaiting approval', { timeout: 30_000 });
  }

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
    // The manager reports to HR for this run, so HR is the hiring manager's manager; the original
    // line is put back afterwards.
    await withGuiDb(async (db) => {
      const current = await db.query('select "managerEmployeeId" from "Employee" where id = $1', [ws.a.employeeIds.manager]);
      originalManager = (current.rows[0]?.managerEmployeeId as string | null) ?? null;
      await db.query('update "Employee" set "managerEmployeeId" = $2 where id = $1', [ws.a.employeeIds.manager, ws.a.employeeIds.hr]);
    });
    const options = (await ws.a.api('manager', 'GET', '/api/hiring-requisitions/options')) as { departments: Array<{ id: string; name: string }> };
    departmentName = options.departments[0]?.name ?? '';
    expect(departmentName, 'the tenant has a department').not.toBe('');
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
      await attempt('flow AR rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "JobOpening" where "requisitionId" in (select id from "HiringRequisition" where "positionTitle" ilike $1)', [like]);
          await db.query('delete from "HiringRequisitionEvent" where "requisitionId" in (select id from "HiringRequisition" where "positionTitle" ilike $1)', [like]);
          await db.query('delete from "HiringRequisition" where "positionTitle" ilike $1', [like]);
          await db.query('delete from "HeadcountBudget" where "periodStart" = $1::date and "periodEnd" = $2::date', ['2027-01-01', '2027-12-31']);
          if (ws.a?.employeeIds?.manager) {
            await db.query('update "Employee" set "managerEmployeeId" = $2 where id = $1', [ws.a.employeeIds.manager, originalManager]);
          }
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AR CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR sets a headcount budget, with a reason for every refusal', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Hiring requisitions', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Set budget', exact: true }), 'Set headcount budget');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose the department.');
    await chooseSettled(page, dialog, 'Department', departmentName);
    await field(dialog, 'Period start').fill('2027-01-01');
    await field(dialog, 'Period end').fill('2027-12-31');
    await field(dialog, 'Approved headcount').fill('2');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, departmentName).filter({ hasText: '2027' }).first()).toBeVisible({ timeout: 30_000 });
    const stored = (await ws.a.api('hr', 'GET', '/api/hiring-requisitions/budgets')) as Array<{ approvedHeadcount: number; periodStart: string }>;
    expect(stored.find((b) => b.periodStart === '2027-01-01')?.approvedHeadcount).toBe(2);
    const refused = await ws.a.raw('manager', 'PUT', '/api/hiring-requisitions/budgets', {
      departmentId: (await ws.a.api('manager', 'GET', '/api/hiring-requisitions/options') as { departments: Array<{ id: string }> }).departments[0].id,
      periodStart: '2028-01-01',
      periodEnd: '2028-12-31',
      approvedHeadcount: 9,
    });
    expect(refused.status).toBe(403);
    noConsoleProblems('budget');
  });

  test('the manager raises and submits a requisition, and cannot decide it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('manager', PATH);
    await expect(page.getByRole('heading', { name: 'Hiring requisitions', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await raise(page, SMALL, '1');
    await expect(row(page, SMALL).getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    const stored = (await ws.a.api('manager', 'GET', '/api/hiring-requisitions?pageSize=100')) as { items: Array<{ id: string; positionTitle: string; status: string; approvalVersion: number }> };
    const mine = stored.items.find((r) => r.positionTitle === SMALL);
    expect(mine?.status).toBe('SUBMITTED');
    expect(mine?.approvalVersion).toBe(1);
    smallId = mine?.id ?? '';
    const own = await decide('manager', smallId, { decision: 'APPROVE' });
    expect(own.status).toBe(403);
    noConsoleProblems('raise');
  });

  test("the hiring manager's manager approves it within the budget, and the position opens exactly once", async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    await clickOpening(hr, row(hr, SMALL).getByRole('button', { name: 'Approve', exact: true }), /^Approve/);
    const dialog = await dialogOf(hr, /^Approve/);
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(hr, SMALL)).toContainText('Approved', { timeout: 30_000 });
    await ws.a.release(hr);

    const admin = await openAs('admin', PATH);
    await expect(row(admin, SMALL).getByRole('button', { name: 'Create opening', exact: true })).toBeVisible({ timeout: 60_000 });
    await row(admin, SMALL).getByRole('button', { name: 'Create opening', exact: true }).click();
    await expect(row(admin, SMALL).getByRole('button', { name: 'Create opening', exact: true })).toHaveCount(0, { timeout: 30_000 });
    const again = await ws.a.raw('admin', 'POST', `/api/hiring-requisitions/${smallId}/opening`, {});
    expect(again.status).toBe(409);
    expect(again.body.errorCode).toBe('REQUISITION_OPENING_EXISTS');
    const count = await withGuiDb(async (db) => (await db.query('select count(*)::int as n from "JobOpening" where "requisitionId" = $1', [smallId])).rows[0].n as number);
    expect(count).toBe(1);
    noConsoleProblems('approve and open');
  });

  test('a headcount past the budget is refused, then approved only as an explicit exception with a note', async () => {
    test.setTimeout(420_000);
    const manager = await openAs('manager', PATH);
    await raise(manager, BIG, '3');
    await ws.a.release(manager);
    const stored = (await ws.a.api('hr', 'GET', '/api/hiring-requisitions?pageSize=100')) as { items: Array<{ id: string; positionTitle: string }> };
    bigId = stored.items.find((r) => r.positionTitle === BIG)?.id ?? '';

    const hr = await openAs('hr', PATH);
    await clickOpening(hr, row(hr, BIG).getByRole('button', { name: 'Approve', exact: true }), /^Approve/);
    const dialog = await dialogOf(hr, /^Approve/);
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('past the headcount budget', { timeout: 30_000 });
    await dialog.getByRole('checkbox', { name: 'Approve past the headcount budget' }).check();
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Say why it is approved past the budget.');
    await field(dialog, 'Note').fill('Contract win needs the cover');
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(hr, BIG)).toContainText('Approved', { timeout: 30_000 });
    const after = (await ws.a.api('hr', 'GET', `/api/hiring-requisitions/${bigId}`)) as { status: string; exceptionApproved: boolean; history: Array<{ action: string }> };
    expect(after.status).toBe('APPROVED');
    expect(after.exceptionApproved).toBe(true);
    expect(after.history.map((h) => h.action)).toContain('APPROVED_WITH_EXCEPTION');
    noConsoleProblems('exception');
  });

  test('widths and axe hold for the manager, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['manager', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Hiring requisitions', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(row(page, SMALL)).toBeVisible({ timeout: 60_000 });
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
