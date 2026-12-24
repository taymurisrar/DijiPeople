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
 * Flow AG - DP-MASTER WP-12.S4. Training assignment (/work/training/assignments) driven
 * through the real UI of apps/web, with the persisted outcome asserted beside every visible
 * one. Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL
 * (a throwaway database) and skips loudly without it.
 *
 * Journey: HR assigns a mandatory course with a due date through the dialog (empty submits are
 * refused with a reason); the employee works it (start, mark both items done, submit) and it
 * completes; a work-time assignment needs the minutes, waits for approval, cannot be approved
 * by the employee, and HR's approval records exactly one verified training entry of those
 * minutes; HR sends a submission back with a reason the employee then sees; an assignment past
 * its due day shows as overdue to both and in HR's overdue filter. Every page is checked at
 * 390, 768 and 1280 px for sideways scroll and critical/serious axe violations (twice in a
 * row) and fails on a console error.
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

const COURSE = `Fire drill ${RUN}`;
const COURSE_LATE = `Late course ${RUN}`;
const PATH = '/work/training/assignments';

type Assignment = {
  id: string;
  title: string;
  status: string;
  isMandatory: boolean;
  dueOn: string | null;
  overdue: boolean;
  claimedMinutes: number | null;
  rejectionReason: string | null;
  contributionEntryId: string | null;
};
type Page_ = { items: Assignment[] };

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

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

const mineOf = async () => ((await ws.a.api('employee', 'GET', '/api/training-assignments/mine?pageSize=100')) as Page_).items;
const teamOf = async (query = '') =>
  ((await ws.a.api('hr', 'GET', `/api/training-assignments?pageSize=100${query}`)) as Page_).items;
const titled = (items: Assignment[], title: string) => items.filter((a) => a.title === title);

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

test.describe('Flow AG - training assignments', () => {
  test.describe.configure({ mode: 'serial' });
  let courseId = '';
  let lateCourseId = '';
  let employeeName = '';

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
    courseId = await publishedCourse(COURSE);
    lateCourseId = await publishedCourse(COURSE_LATE);
    const who = (await ws.a.api('hr', 'GET', `/api/employees/${ws.a.employeeIds.employee}`)) as {
      firstName?: string;
      lastName?: string;
      fullName?: string;
    };
    employeeName = who.fullName ?? `${who.firstName ?? ''} ${who.lastName ?? ''}`.trim();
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
      await attempt('flow AG rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          const mine = '(select a.id from "TrainingAssignment" a join "TrainingCourseVersion" v on v.id = a."versionId" where v.title ilike $1)';
          await db.query(`delete from "ContributionEntry" where "sourceSystem" = 'training' and "sourceRef" in ${mine}`, [like]);
          await db.query(`delete from "TrainingReminder" where "assignmentId" in ${mine}`, [like]);
          await db.query(`delete from "TrainingProgress" where "assignmentId" in ${mine}`, [like]);
          await db.query(`delete from "TrainingAssignment" where id in ${mine}`, [like]);
          await db.query('delete from "TrainingAssignmentRule" where name ilike $1', [like]);
          await db.query(
            'update "TrainingCourse" set "publishedVersionId" = null where id in (select "courseId" from "TrainingCourseVersion" where title ilike $1)',
            [like],
          );
          await db.query('delete from "TrainingContentItem" where "versionId" in (select id from "TrainingCourseVersion" where title ilike $1)', [like]);
          await db.query('delete from "TrainingCourseVersion" where title ilike $1', [like]);
          await db.query('delete from "TrainingCourse" where key like $1', [`%${RUN.toLowerCase()}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AG CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR assigns a mandatory course with a due date; empty submits are refused with a reason', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Training assignments', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Assign training', exact: true }).first(), 'Assign training');
    await dialog.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a course.');
    await chooseSettled(page, dialog, 'Course', COURSE);
    await dialog.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose at least one person.');
    await dialog.getByRole('checkbox', { name: new RegExp(employeeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().check();
    await field(dialog, 'Due date').fill(plusDays(7));
    await dialog.getByRole('checkbox', { name: 'Mandatory' }).check();
    await dialog.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: COURSE });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Assigned');
    const stored = titled(await teamOf(), COURSE);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ status: 'ASSIGNED', isMandatory: true, dueOn: plusDays(7), overdue: false });
    noConsoleProblems('training assign');
  });

  test('the employee starts, marks both items done and submits; it completes without approval', async () => {
    test.setTimeout(300_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Training assignments', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('row').filter({ hasText: COURSE })).toContainText('Mandatory', { timeout: 60_000 });
    // No assigning, reviewing or rules for an employee.
    await expect(page.getByRole('button', { name: /Assign training|New rule|Approve|Send back/ })).toHaveCount(0);
    expect((await ws.a.raw('employee', 'POST', '/api/training-assignments', { courseId, employeeIds: [ws.a.employeeIds.employee] })).status).toBe(403);
    const detail = await clickOpening(page, page.getByRole('button', { name: COURSE, exact: true }).first(), COURSE);
    await detail.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(detail.getByRole('button', { name: 'Mark done' })).toHaveCount(2, { timeout: 30_000 });
    // Not every item is done and there is no evidence: refused.
    await detail.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(detail.getByRole('alert')).toContainText('Mark every item done, or describe your evidence.');
    for (let i = 0; i < 2; i += 1) {
      await detail.getByRole('button', { name: 'Mark done' }).first().click();
      await expect(detail.getByRole('button', { name: 'Mark done' })).toHaveCount(1 - i, { timeout: 30_000 });
    }
    await detail.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: COURSE })).toContainText('Completed', { timeout: 30_000 });
    expect(titled(await mineOf(), COURSE)[0]).toMatchObject({ status: 'COMPLETED' });
    noConsoleProblems('training employee flow');
  });

  test('work-time training needs minutes, waits for approval, and approval records one verified entry', async () => {
    test.setTimeout(420_000);
    const made = (await ws.a.api('hr', 'POST', '/api/training-assignments', {
      courseId,
      employeeIds: [ws.a.employeeIds.employee],
      countsAsWorkTime: true,
      dueOn: plusDays(1),
    })) as { results: Array<{ assignmentId: string }> };
    const id = made.results[0].assignmentId;
    const page = await openAs('employee', PATH);
    const detail = await clickOpening(page, page.getByRole('button', { name: COURSE, exact: true }).first(), COURSE);
    await field(detail, 'Evidence').fill(`Attended the drill ${RUN}`);
    await detail.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(detail.getByRole('alert')).toContainText('Enter the minutes spent');
    await field(detail, 'Minutes spent').fill('60');
    await detail.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: COURSE }).first()).toContainText('Awaiting approval', { timeout: 30_000 });
    expect(titled(await mineOf(), COURSE).find((a) => a.id === id)).toMatchObject({ status: 'SUBMITTED', claimedMinutes: 60 });
    // The employee cannot approve their own training.
    expect((await ws.a.raw('employee', 'POST', `/api/training-assignments/${id}/approve`, {})).status).toBe(403);
    expect(await withGuiDb(async (db) => (await db.query('select count(*)::int as n from "ContributionEntry" where "sourceRef" = $1', [id])).rows[0].n)).toBe(0);

    const hr = await openAs('hr', PATH);
    const row = hr.getByRole('row').filter({ hasText: 'Awaiting approval' }).filter({ hasText: COURSE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(hr.getByRole('row').filter({ hasText: COURSE }).filter({ hasText: 'Awaiting approval' })).toHaveCount(0, { timeout: 30_000 });
    const done = titled(await mineOf(), COURSE).find((a) => a.id === id);
    expect(done).toMatchObject({ status: 'COMPLETED' });
    const entries = await withGuiDb(async (db) =>
      (await db.query(
        'select category, measure, verification, extract(epoch from ("endsAt" - "startsAt"))::int as seconds from "ContributionEntry" where "sourceRef" = $1',
        [id],
      )).rows,
    );
    expect(entries).toEqual([{ category: 'TRAINING', measure: 'INTERVAL', verification: 'VERIFIED', seconds: 3600 }]);
    noConsoleProblems('training work time');
  });

  test('HR sends a submission back with a reason and the employee sees it', async () => {
    test.setTimeout(420_000);
    const made = (await ws.a.api('hr', 'POST', '/api/training-assignments', {
      courseId,
      employeeIds: [ws.a.employeeIds.employee],
      countsAsWorkTime: true,
      dueOn: plusDays(1),
    })) as { results: Array<{ assignmentId: string }> };
    const id = made.results[0].assignmentId;
    await ws.a.api('employee', 'POST', `/api/training-assignments/${id}/submit`, {
      evidenceNote: `Certificate ${RUN}`,
      claimedMinutes: 30,
    });
    const hr = await openAs('hr', PATH);
    const row = hr.getByRole('row').filter({ hasText: 'Awaiting approval' }).filter({ hasText: COURSE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(hr, row.getByRole('button', { name: 'Send back' }), /^Send back/);
    await dialog.getByRole('button', { name: 'Send back', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give a reason.');
    await field(dialog, 'Reason').fill('Attach the certificate');
    await dialog.getByRole('button', { name: 'Send back', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const back = titled(await mineOf(), COURSE).find((a) => a.id === id);
    expect(back).toMatchObject({ status: 'IN_PROGRESS', rejectionReason: 'Attach the certificate' });
    const page = await openAs('employee', PATH);
    const detail = await clickOpening(page, page.getByRole('button', { name: COURSE, exact: true }).first(), COURSE);
    await expect(detail.getByText('Sent back: Attach the certificate')).toBeVisible({ timeout: 30_000 });
    await detail.getByRole('button', { name: 'Cancel', exact: true }).click();
    await ws.a.api('hr', 'POST', `/api/training-assignments/${id}/cancel`, {});
    expect(titled(await mineOf(), COURSE).find((a) => a.id === id)).toMatchObject({ status: 'CANCELLED' });
    noConsoleProblems('training send back');
  });

  test('an assignment past its due day is overdue for both, and the overdue filter lists it', async () => {
    test.setTimeout(300_000);
    await ws.a.api('hr', 'POST', '/api/training-assignments', {
      courseId: lateCourseId,
      employeeIds: [ws.a.employeeIds.employee],
      dueOn: '2020-01-02',
      isMandatory: true,
    });
    const hr = await openAs('hr', PATH);
    const late = hr.getByRole('row').filter({ hasText: COURSE_LATE });
    await expect(late).toBeVisible({ timeout: 60_000 });
    await expect(late).toContainText('Overdue');
    await hr.getByRole('checkbox', { name: 'Overdue only' }).check();
    await expect(hr.getByRole('row').filter({ hasText: COURSE_LATE }).first()).toBeVisible({ timeout: 30_000 });
    expect(titled(await teamOf('&overdue=true'), COURSE_LATE)[0]).toMatchObject({ overdue: true, status: 'ASSIGNED' });
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('row').filter({ hasText: COURSE_LATE })).toContainText('Overdue', { timeout: 60_000 });
    noConsoleProblems('training overdue');
  });

  test('widths and axe hold for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Training assignments', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: COURSE_LATE }).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
