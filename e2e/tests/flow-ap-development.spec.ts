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
 * Flow AP - DP-MASTER WP-12.S8. Development plans and internal opportunities (/work/development) driven through
 * the real UI of apps/web, with the persisted outcome asserted beside every visible one.
 * Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a
 * throwaway database) and skips loudly without it.
 *
 * Journey: an employee drafts a plan (an empty title and an untitled step are refused with a reason),
 * links a step to a course, submits it; their manager sends it back with a reason, the employee
 * edits and resubmits it, the manager approves it; the employee cannot decide their own plan (the
 * API refuses). HR publishes an opportunity, the employee applies, the manager approves the
 * application, HR closes and reopens the opportunity. Every page is checked at 390, 768 and 1280 px
 * for sideways scroll and critical/serious axe violations (twice in a row) and fails on a console
 * error.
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

const COURSE = `Induction ${RUN}`;
const PATH = '/work/development';
const PLAN = `Grow plan ${RUN}`;
const OPP = `Shift lead ${RUN}`;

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

async function publishedCourse(title: string) {
  const made = (await ws.a.api('hr', 'POST', '/api/training-courses', {
    title,
    content: [
      { kind: 'EXTERNAL_LINK', title: `Guide A ${RUN}`, url: 'https://example.com/a' },
      { kind: 'EXTERNAL_LINK', title: `Guide B ${RUN}`, url: 'https://example.com/b' },
    ],
  })) as { id: string; versionId: string };
  await ws.a.api('hr', 'POST', `/api/training-courses/${made.id}/versions/${made.versionId}/publish`);
  return made.id;
}

test.describe('Flow AP - development plans and opportunities', () => {
  test.describe.configure({ mode: 'serial' });
  let courseId = '';
  let originalManager: string | null = null;
  let planId = '';

  const planRow = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const review = (role: 'employee' | 'manager' | 'hr', id: string, body: object) =>
    ws.a.raw(role, 'POST', `/api/development/plans/${id}/review`, body);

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
    await ws.a.signIn(browser, ['employee', 'manager', 'hr']);
    // The employee reports to the manager for this run; the original line is put back afterwards.
    await withGuiDb(async (db) => {
      const row = await db.query('select "managerEmployeeId" from "Employee" where id = $1', [ws.a.employeeIds.employee]);
      originalManager = (row.rows[0]?.managerEmployeeId as string | null) ?? null;
      await db.query('update "Employee" set "managerEmployeeId" = $2 where id = $1', [ws.a.employeeIds.employee, ws.a.employeeIds.manager]);
    });
    const made = (await ws.a.api('hr', 'POST', '/api/training-courses', {
      title: COURSE,
      content: [{ kind: 'EXTERNAL_LINK', title: `Guide ${RUN}`, url: 'https://example.com/a' }],
    })) as { id: string; versionId: string };
    await ws.a.api('hr', 'POST', `/api/training-courses/${made.id}/versions/${made.versionId}/publish`);
    courseId = made.id;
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
      await attempt('flow AP rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          const key = `%${RUN.toLowerCase()}%`;
          await db.query('delete from "OpportunityApplication" where "opportunityId" in (select id from "InternalOpportunity" where title ilike $1)', [like]);
          await db.query('delete from "InternalOpportunity" where title ilike $1', [like]);
          await db.query('delete from "DevelopmentPlanItem" where "planId" in (select id from "DevelopmentPlan" where title ilike $1)', [like]);
          await db.query('delete from "DevelopmentPlan" where title ilike $1', [like]);
          await db.query('update "TrainingCourse" set "publishedVersionId" = null where id in (select "courseId" from "TrainingCourseVersion" where title ilike $1)', [like]);
          await db.query('delete from "TrainingContentItem" where "versionId" in (select id from "TrainingCourseVersion" where title ilike $1)', [like]);
          await db.query('delete from "TrainingCourseVersion" where title ilike $1', [like]);
          await db.query('delete from "TrainingCourse" where key like $1', [key]);
          if (ws.a?.employeeIds?.employee) {
            await db.query('update "Employee" set "managerEmployeeId" = $2 where id = $1', [ws.a.employeeIds.employee, originalManager]);
          }
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AP CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('the employee drafts a plan with a reason for every refusal, then submits it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Development', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New plan', exact: true }), 'New plan');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the plan a title.');
    await field(dialog, 'Title').fill(PLAN);
    await dialog.getByRole('button', { name: 'Add step', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give step 1 a title.');
    await field(dialog, 'Step 1 title').fill('Finish the induction');
    await chooseSettled(page, dialog, 'Step 1 link', `Course: ${COURSE}`);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = planRow(page, PLAN);
    await expect(row).toContainText('Draft', { timeout: 30_000 });
    await row.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(planRow(page, PLAN)).toContainText('Awaiting review', { timeout: 30_000 });
    const stored = (await ws.a.api('employee', 'GET', '/api/development/plans?mine=true')) as { items: Array<{ id: string; title: string; status: string; items: Array<{ courseId: string | null }> }> };
    const mine = stored.items.find((p) => p.title === PLAN);
    expect(mine?.status).toBe('SUBMITTED');
    expect(mine?.items[0].courseId).toBe(courseId);
    planId = mine?.id ?? '';
    noConsoleProblems('plan draft');
  });

  test('nobody decides their own plan; the manager sends it back with a reason and approves it after the edit', async () => {
    test.setTimeout(420_000);
    const own = await review('employee', planId, { decision: 'APPROVE' });
    expect(own.status).toBe(403);
    expect(own.body.errorCode).toBe('DEVELOPMENT_SELF_REVIEW');

    let manager = await openAs('manager', PATH);
    const region = manager.getByRole('region', { name: 'Plans to review' });
    await expect(region).toBeVisible({ timeout: 60_000 });
    await region.getByRole('row').filter({ hasText: PLAN }).getByRole('button', { name: 'Send back', exact: true }).click();
    const dialog = await dialogOf(manager, /^Send back/);
    await dialog.getByRole('button', { name: 'Send back', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Say why it is being sent back.');
    await field(dialog, 'Note').fill('Add a target date');
    await dialog.getByRole('button', { name: 'Send back', exact: true }).click();
    await expect(manager.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await ws.a.release(manager);

    const employee = await openAs('employee', PATH);
    const row = planRow(employee, PLAN);
    await expect(row).toContainText('Sent back', { timeout: 60_000 });
    await expect(row).toContainText('Add a target date');
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = await dialogOf(employee, 'Edit plan');
    await field(edit, 'Step 1 target date').fill('2027-06-01');
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(employee.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await planRow(employee, PLAN).getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(planRow(employee, PLAN)).toContainText('Awaiting review', { timeout: 30_000 });
    await ws.a.release(employee);

    manager = await openAs('manager', PATH);
    const again = manager.getByRole('region', { name: 'Plans to review' });
    await again.getByRole('row').filter({ hasText: PLAN }).getByRole('button', { name: 'Approve', exact: true }).click();
    const approve = await dialogOf(manager, /^Approve/);
    await approve.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(manager.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await ws.a.release(manager);
    const after = await openAs('employee', PATH);
    await expect(planRow(after, PLAN)).toContainText('Approved', { timeout: 60_000 });
    const stored = (await ws.a.api('employee', 'GET', `/api/development/plans/${planId}`)) as { status: string; items: Array<{ targetDate: string | null }> };
    expect(stored.status).toBe('APPROVED');
    expect(stored.items[0].targetDate).toBe('2027-06-01');
    noConsoleProblems('plan review');
  });

  test('HR publishes an opportunity; the employee applies and the manager approves; HR closes and reopens it', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    const dialog = await clickOpening(hr, hr.getByRole('button', { name: 'Add opportunity', exact: true }), 'Add opportunity');
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the opportunity a title.');
    await field(dialog, 'Title').fill(OPP);
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(planRow(hr, OPP)).toContainText('Open', { timeout: 30_000 });

    const employee = await openAs('employee', PATH);
    await expect(employee.getByRole('button', { name: 'Add opportunity' })).toHaveCount(0);
    await planRow(employee, OPP).getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(planRow(employee, OPP)).toContainText('Awaiting decision', { timeout: 30_000 });
    await expect(planRow(employee, OPP).getByRole('button', { name: 'Withdraw', exact: true })).toBeVisible();

    const manager = await openAs('manager', PATH);
    const region = manager.getByRole('region', { name: 'Applications to review' });
    await expect(region).toBeVisible({ timeout: 60_000 });
    await region.getByRole('row').filter({ hasText: OPP }).getByRole('button', { name: 'Approve', exact: true }).click();
    const approve = await dialogOf(manager, /^Approve/);
    await approve.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(manager.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await ws.a.release(manager);
    await ws.a.release(employee);
    const after = await openAs('employee', PATH);
    await expect(planRow(after, OPP)).toContainText('Approved', { timeout: 60_000 });
    await ws.a.release(after);
    const apps = (await ws.a.api('employee', 'GET', '/api/development/applications?mine=true')) as { items: Array<{ id: string; opportunityTitle: string; status: string }> };
    const mineApp = apps.items.find((a) => a.opportunityTitle === OPP);
    expect(mineApp?.status).toBe('APPROVED');
    const self = await ws.a.raw('employee', 'POST', `/api/development/applications/${mineApp?.id}/review`, { decision: 'APPROVE' });
    expect([403, 409]).toContain(self.status);

    await planRow(hr, OPP).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(planRow(hr, OPP)).toContainText('Closed', { timeout: 30_000 });
    await planRow(hr, OPP).getByRole('button', { name: 'Reopen', exact: true }).click();
    await expect(planRow(hr, OPP)).toContainText('Open', { timeout: 30_000 });
    noConsoleProblems('opportunities');
  });

  test('widths and axe hold for the employee, the manager and HR, twice in a row', async () => {
    test.setTimeout(600_000);
    // Leave something for the manager to review so the review sections are on the page.
    const draft = (await ws.a.api('employee', 'POST', '/api/development/plans', { title: `${PLAN} second`, items: [{ title: 'Read the guide' }] })) as { id: string };
    await ws.a.api('employee', 'POST', `/api/development/plans/${draft.id}/submit`, {});
    for (const role of ['employee', 'manager', 'hr'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Development', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(planRow(page, OPP)).toBeVisible({ timeout: 60_000 });
      if (role === 'manager') await expect(page.getByRole('region', { name: 'Plans to review' })).toBeVisible({ timeout: 60_000 });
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
