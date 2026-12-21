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
 * Flow AO - DP-MASTER WP-12.S7. Queue qualification gate (/work/qualifications) driven through
 * the real UI of apps/web, with the persisted outcome asserted beside every visible one.
 * Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a
 * throwaway database) and skips loudly without it.
 *
 * Journey: HR adds a certificate requirement to a queue through the dialog (an empty submit is
 * refused with a reason) and a course requirement; the employee sees the queue as not yet
 * qualified with each requirement and why, and the API refuses to give them the queue's work
 * naming both; once the certificate is verified and the course completed the page shows the
 * queue as qualified and the same assignment succeeds; HR archives a requirement and restores
 * it. Every page is checked at 390, 768 and 1280 px for sideways scroll and critical/serious axe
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

const COURSE = `Induction ${RUN}`;
const TYPE = `Forklift licence ${RUN}`;
const QUEUE = `Forklift bay ${RUN}`;
const PATH = '/work/qualifications';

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

test.describe('Flow AO - qualification gate', () => {
  test.describe.configure({ mode: 'serial' });
  let courseId = '';
  let typeId = '';
  let queueId = '';

  const giveWork = (title: string) =>
    ws.a.raw('hr', 'POST', '/api/work-items', {
      kind: 'TASK',
      title: `${title} ${RUN}`,
      queueId,
      ownerEmployeeId: ws.a.employeeIds.employee,
    });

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
    typeId = ((await ws.a.api('hr', 'POST', '/api/certification-types', { name: TYPE, validityMonths: 24 })) as { id: string }).id;
    queueId = ((await ws.a.api('hr', 'POST', '/api/work-queues', { key: `fb-${RUN.toLowerCase()}`, name: QUEUE })) as { id: string }).id;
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
      await attempt('flow AO rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          const key = `%${RUN.toLowerCase()}%`;
          const queues = '(select id from "WorkQueue" where name ilike $1)';
          const versions = '(select id from "TrainingCourseVersion" where title ilike $1)';
          const mine = `(select a.id from "TrainingAssignment" a where a."versionId" in ${versions})`;
          await db.query(`delete from "QualificationRequirement" where "queueId" in ${queues}`, [like]);
          await db.query(`delete from "WorkItemOwnerChange" where "workItemId" in (select id from "WorkItem" where "queueId" in ${queues})`, [like]);
          await db.query(`delete from "WorkItem" where "queueId" in ${queues}`, [like]);
          await db.query('delete from "WorkQueue" where name ilike $1', [like]);
          await db.query('update "EmployeeCertification" set "renewedFromId" = null where "typeId" in (select id from "CertificationType" where name ilike $1)', [like]);
          await db.query('delete from "CertificationReminder" where "certificationId" in (select c.id from "EmployeeCertification" c join "CertificationType" t on t.id = c."typeId" where t.name ilike $1)', [like]);
          await db.query('delete from "EmployeeCertification" where "typeId" in (select id from "CertificationType" where name ilike $1)', [like]);
          await db.query('delete from "CertificationType" where name ilike $1', [like]);
          await db.query(`delete from "TrainingReminder" where "assignmentId" in ${mine}`, [like]);
          await db.query(`delete from "TrainingProgress" where "assignmentId" in ${mine}`, [like]);
          await db.query(`delete from "TrainingAssignment" where id in ${mine}`, [like]);
          await db.query('update "TrainingCourse" set "publishedVersionId" = null where id in (select "courseId" from "TrainingCourseVersion" where title ilike $1)', [like]);
          await db.query('delete from "TrainingContentItem" where "versionId" in (select id from "TrainingCourseVersion" where title ilike $1)', [like]);
          await db.query('delete from "TrainingCourseVersion" where title ilike $1', [like]);
          await db.query('delete from "TrainingCourse" where key like $1', [key]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AO CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR adds a certificate requirement to a queue; an empty submit is refused with a reason', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Qualifications', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Add requirement', exact: true }), 'Add requirement');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a queue.');
    await chooseSettled(page, dialog, 'Queue', QUEUE);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose whether it is a certificate or a course.');
    await chooseSettled(page, dialog, 'Kind', 'Certificate');
    await chooseSettled(page, dialog, 'Required', TYPE);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Active');
    await ws.a.api('hr', 'POST', '/api/qualifications/requirements', { queueId, subjectKind: 'TRAINING_COURSE', subjectId: courseId });
    const stored = (await ws.a.api('hr', 'GET', `/api/qualifications/requirements?queueId=${queueId}`)) as { items: Array<{ subjectKind: string; isActive: boolean }> };
    expect(stored.items.map((r) => r.subjectKind).sort()).toEqual(['CERTIFICATION_TYPE', 'TRAINING_COURSE']);
    noConsoleProblems('qualification requirement');
  });

  test('the employee sees what the queue needs and why they do not meet it; the API refuses the work', async () => {
    test.setTimeout(300_000);
    const page = await openAs('employee', PATH);
    const group = page.getByRole('region', { name: `Queue ${QUEUE}` });
    await expect(group).toBeVisible({ timeout: 60_000 });
    await expect(group).toContainText('Not yet qualified');
    await expect(group).toContainText(`Certificate: ${TYPE}`);
    await expect(group).toContainText(`Course: ${COURSE}`);
    await expect(group.getByText('Not held')).toHaveCount(2);
    await expect(page.getByRole('button', { name: /Add requirement|Archive|Restore/ })).toHaveCount(0);
    const refused = await giveWork('Pallet');
    expect(refused.status).toBe(409);
    expect(refused.body.errorCode).toBe('QUALIFICATION_REQUIRED');
    expect(String(refused.body.message)).toContain(`${TYPE} (not held)`);
    expect(String(refused.body.message)).toContain(`${COURSE} (not held)`);
    noConsoleProblems('qualification employee view');
  });

  test('once the certificate is verified and the course completed the queue shows qualified and the work is allowed', async () => {
    test.setTimeout(420_000);
    const made = (await ws.a.api('employee', 'POST', '/api/certifications', { typeId, issuedOn: plusDays(-10), expiresOn: plusDays(400) })) as { id: string };
    const pending = await giveWork('Pending');
    expect(pending.status).toBe(409);
    expect(String(pending.body.message)).toContain(`${TYPE} (awaiting verification)`);
    await ws.a.api('hr', 'POST', `/api/certifications/${made.id}/verify`, {});
    const assigned = (await ws.a.api('hr', 'POST', '/api/training-assignments', { courseId, employeeIds: [ws.a.employeeIds.employee] })) as { results: Array<{ assignmentId: string }> };
    const id = assigned.results[0].assignmentId;
    await ws.a.api('employee', 'POST', `/api/training-assignments/${id}/start`, {});
    const items = (await ws.a.api('employee', 'GET', `/api/training-assignments/${id}`)) as { content: Array<{ id: string }> };
    for (const item of items.content) await ws.a.api('employee', 'POST', `/api/training-assignments/${id}/progress`, { contentItemId: item.id });
    await ws.a.api('employee', 'POST', `/api/training-assignments/${id}/submit`, {});
    const page = await openAs('employee', PATH);
    const group = page.getByRole('region', { name: `Queue ${QUEUE}` });
    await expect(group).toContainText('Qualified', { timeout: 60_000 });
    await expect(group.getByText('Met')).toHaveCount(2);
    const allowed = await giveWork('Allowed');
    expect(allowed.status).toBe(201);
    noConsoleProblems('qualification qualified');
  });

  test('HR archives a requirement and restores it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    const row = page.getByRole('row').filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByRole('row').filter({ hasText: TYPE })).toContainText('Archived', { timeout: 30_000 });
    const list = (await ws.a.api('hr', 'GET', `/api/qualifications/requirements?queueId=${queueId}`)) as { items: unknown[] };
    expect(list.items).toHaveLength(1);
    await page.getByRole('row').filter({ hasText: TYPE }).getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('row').filter({ hasText: TYPE })).toContainText('Active', { timeout: 30_000 });
    noConsoleProblems('qualification archive');
  });

  test('widths and axe hold for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Qualifications', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('region', { name: `Queue ${QUEUE}` })).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
