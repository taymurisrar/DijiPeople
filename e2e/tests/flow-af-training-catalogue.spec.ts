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
 * Flow AF - DP-MASTER WP-12.S3. The training catalogue (/work/training and
 * /work/training/:id) driven through the real UI of apps/web, with the persisted outcome
 * asserted beside every visible one. Environment as Flow AB (docs/development/work-gui-stack.md);
 * needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR authors a course with a video link, publishes v1, revises it into v2 and
 * publishes that; the version rows show v1 untouched. An employee sees the course offered to
 * them and has no control to author, publish, version or archive; a course for another
 * audience is not listed for them and answers 404 by id. Every page is checked at 390, 768
 * and 1280 px for sideways scroll and critical/serious axe violations (twice in a row) and
 * fails on a console error.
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
const COURSE_V2 = `Fire drill ${RUN} revised`;
const HIDDEN = `Managers only ${RUN}`;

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

type Detail = {
  course: { id: string; publishedVersion: { versionNumber: number } | null; versionCount: number };
  versions: Array<{ versionNumber: number; status: string; title: string }>;
};
const listOf = async (role: 'hr' | 'employee') =>
  (((await ws.a.api(role, 'GET', '/api/training-courses?pageSize=100')) as { courses: Array<{ id: string; key: string }> }).courses);
const detailOf = async (role: 'hr' | 'employee', id: string) =>
  (await ws.a.api(role, 'GET', `/api/training-courses/${id}`)) as Detail;

test.describe('Flow AF - training catalogue', () => {
  test.describe.configure({ mode: 'serial' });
  let courseId = '';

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
    const warm = await ws.a.contexts.hr.newPage();
    for (const path of ['/work/training']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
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
      await attempt('flow AF rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query(
            'update "TrainingCourse" set "publishedVersionId" = null where id in (select "courseId" from "TrainingCourseVersion" where title ilike $1)',
            [like],
          );
          await db.query('delete from "TrainingCourseVersion" where title ilike $1', [like]);
          await db.query('delete from "TrainingCourse" where key like $1', [`%${RUN.toLowerCase()}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AF CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR authors a course with a video link; an empty title and a plain http link are refused', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', '/work/training');
    await expect(page.getByRole('heading', { name: 'Training', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const create = await clickOpening(page, page.getByRole('button', { name: 'New course', exact: true }).first(), 'New course');
    await create.getByRole('button', { name: 'Create course' }).click();
    await expect(create.getByRole('alert')).toContainText('Enter a course title.');
    await field(create, 'Title').fill(COURSE);
    await field(create, 'Category').fill('Safety');
    await create.getByRole('button', { name: 'Add content item' }).click();
    await chooseSettled(page, create, 'Item 1 type', 'Video link');
    await field(create, 'Item 1 title').fill('Walkthrough');
    await field(create, 'Item 1 address').fill('http://example.com/v');
    await create.getByRole('button', { name: 'Create course' }).click();
    await expect(create.getByRole('alert')).toContainText('plain https address');
    await field(create, 'Item 1 address').fill('https://example.com/v');
    await create.getByRole('button', { name: 'Create course' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: COURSE });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Draft');
    await expect(row).toContainText('Safety');
    const made = (await listOf('hr')).find((c) => c.key.includes(RUN.toLowerCase()));
    expect(made).toBeDefined();
    courseId = made?.id ?? '';
    const detail = await detailOf('hr', courseId);
    expect(detail.course).toMatchObject({ publishedVersion: null, versionCount: 1 });
    // A draft is offered to nobody else.
    expect((await listOf('employee')).some((c) => c.id === courseId)).toBe(false);
    noConsoleProblems('training create');
  });

  test('publishing v1 offers it to the employee; revising makes v2 while v1 stays as it was', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', `/work/training/${courseId}`);
    await expect(page.getByRole('heading', { name: 'Course', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const publish = await clickOpening(page, page.getByRole('button', { name: 'Publish version 1' }), 'Publish version 1');
    await publish.getByRole('button', { name: 'Publish version' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('Current', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await detailOf('hr', courseId)).course.publishedVersion?.versionNumber).toBe(1);
    expect((await listOf('employee')).some((c) => c.id === courseId)).toBe(true);

    // A published version has no edit control; a revision is a new draft.
    await expect(page.getByRole('button', { name: /^Edit draft/ })).toHaveCount(0);
    const revise = await clickOpening(page, page.getByRole('button', { name: 'New version', exact: true }), 'New version');
    await revise.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'New version', exact: true })).toBeDisabled();
    const edit = await clickOpening(page, page.getByRole('button', { name: 'Edit draft 2' }), /^Edit draft version 2/);
    await field(edit, 'Title').fill(COURSE_V2);
    await edit.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    // While v2 is a draft the employee still reads v1.
    expect((await detailOf('employee', courseId)).versions[0]).toMatchObject({ versionNumber: 1, title: COURSE });
    const publish2 = await clickOpening(page, page.getByRole('button', { name: 'Publish version 2' }), 'Publish version 2');
    await publish2.getByRole('button', { name: 'Publish version' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const after = await detailOf('hr', courseId);
    expect(after.course.publishedVersion?.versionNumber).toBe(2);
    expect(after.versions.map((v) => [v.versionNumber, v.status, v.title])).toEqual([
      [2, 'PUBLISHED', COURSE_V2],
      [1, 'PUBLISHED', COURSE],
    ]);
    expect((await detailOf('employee', courseId)).versions[0]).toMatchObject({ versionNumber: 2, title: COURSE_V2 });
    noConsoleProblems('training versions');
  });

  test('an employee sees the course and has no way to author, publish, version or archive it', async () => {
    test.setTimeout(240_000);
    const page = await openAs('employee', '/work/training');
    await expect(page.getByRole('heading', { name: 'Training', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('row').filter({ hasText: COURSE_V2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /New course|Archive|Restore|New version|Publish|Edit draft/ })).toHaveCount(0);
    const detail = await openAs('employee', `/work/training/${courseId}`);
    await expect(detail.getByText(`Version 2: ${COURSE_V2}`)).toBeVisible({ timeout: 60_000 });
    await expect(detail.getByText(`Version 1: ${COURSE}`)).toHaveCount(0);
    await expect(detail.getByRole('button', { name: /New version|Archive|Publish|Edit draft/ })).toHaveCount(0);
    const refused = await ws.a.raw('employee', 'POST', '/api/training-courses', { title: `nope ${RUN}` });
    expect(refused.status).toBe(403);
    noConsoleProblems('training employee');
  });

  test('a course for another audience is not listed for the employee and answers 404 by id', async () => {
    test.setTimeout(300_000);
    const made = (await ws.a.api('hr', 'POST', '/api/training-courses', {
      title: HIDDEN,
      audience: { roleKeys: ['manager'] },
      content: [{ kind: 'EXTERNAL_LINK', title: 'Guide', url: 'https://example.com/g' }],
    })) as { id: string; versionId: string };
    await ws.a.api('hr', 'POST', `/api/training-courses/${made.id}/versions/${made.versionId}/publish`);
    const page = await openAs('employee', '/work/training');
    await expect(page.getByRole('row').filter({ hasText: COURSE_V2 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('row').filter({ hasText: HIDDEN })).toHaveCount(0);
    expect((await ws.a.raw('employee', 'GET', `/api/training-courses/${made.id}`)).status).toBe(404);
    const hr = await openAs('hr', '/work/training');
    await expect(hr.getByRole('row').filter({ hasText: HIDDEN })).toBeVisible({ timeout: 60_000 });
    noConsoleProblems('training audience');
  });

  test('HR archives and restores a course without losing it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', `/work/training/${courseId}`);
    const archive = await clickOpening(page, page.getByRole('button', { name: 'Archive course', exact: true }).first(), 'Archive course');
    await archive.getByRole('button', { name: 'Archive course' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    expect((await listOf('employee')).some((c) => c.id === courseId)).toBe(false);
    const restore = await clickOpening(page, page.getByRole('button', { name: 'Restore course', exact: true }).first(), 'Restore course');
    await restore.getByRole('button', { name: 'Restore course' }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    expect((await listOf('employee')).some((c) => c.id === courseId)).toBe(true);
    noConsoleProblems('training archive');
  });

  test('widths and axe hold on both screens for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      for (const path of ['/work/training', `/work/training/${courseId}`]) {
        const page = await openAs(role, path);
        const heading = page.getByRole('heading', { level: 2 }).first();
        await expect(heading).toBeVisible({ timeout: 60_000 });
        for (const pass of [1, 2]) {
          await checkWidths(page, `${path} (${role}, pass ${pass})`, async () => {
            await expect(heading).toBeVisible();
          });
        }
        noConsoleProblems(`${path} ${role}`);
      }
    }
  });
});
