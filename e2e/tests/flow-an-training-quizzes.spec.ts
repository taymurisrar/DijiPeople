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
 * Flow AN - DP-MASTER WP-12.S5. Training quizzes driven through the real UI of apps/web, with the
 * persisted outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and skips
 * loudly without it.
 *
 * Journey: HR builds a quiz on a course through the dialog (an empty submit and an ungradable
 * question are refused with a reason); the employee sees the questions without any answer key,
 * cannot submit the training before passing, fails one attempt (2 of 5 points, 40 %), passes the
 * next (5 of 5) and then submits; HR can no longer edit the attempted quiz, archives it and
 * restores it. Every page is checked at 390, 768 and 1280 px for sideways scroll and
 * critical/serious axe violations (twice in a row) and fails on a console error.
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
const PATH = '/work/training/assignments';
const DOOR = `Green door ${RUN}`;
const LIFT = `Lift ${RUN}`;
const LOT = `Car park ${RUN}`;
const ROOF = `Roof ${RUN}`;

type Attempt = { attemptNo: number; score: number; maxScore: number; percent: number; passed: boolean };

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

test.describe('Flow AN - training quizzes', () => {
  test.describe.configure({ mode: 'serial' });
  let courseId = '';
  let assignmentId = '';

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
    const warm = await ws.a.contexts.hr.newPage();
    await warm.goto(`${WEB}/work/training/${courseId}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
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
      await attempt('flow AN rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          const versions = '(select id from "TrainingCourseVersion" where title ilike $1)';
          const mine = `(select a.id from "TrainingAssignment" a where a."versionId" in ${versions})`;
          const quizzes = `(select q.id from "TrainingQuiz" q join "TrainingCourse" c on c.id = q."courseId" where c.key like $1)`;
          const key = `%${RUN.toLowerCase()}%`;
          await db.query(`delete from "TrainingQuizAttempt" where "assignmentId" in ${mine}`, [like]);
          await db.query(`delete from "TrainingQuizOption" where "questionId" in (select id from "TrainingQuizQuestion" where "quizId" in ${quizzes})`, [key]);
          await db.query(`delete from "TrainingQuizQuestion" where "quizId" in ${quizzes}`, [key]);
          await db.query(`delete from "TrainingQuiz" where id in ${quizzes}`, [key]);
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
    if (cleanupFailures.length) console.error(`FLOW AN CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR builds a quiz; an empty submit and an ungradable question are refused with a reason', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', `/work/training/${courseId}`);
    await expect(page.getByRole('heading', { name: 'Course', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Create quiz', exact: true }), 'Create quiz');
    await dialog.getByRole('button', { name: 'Save quiz', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Enter a quiz title.');
    await field(dialog, 'Quiz title').fill(`Fire quiz ${RUN}`);
    await field(dialog, 'Pass mark percent').fill('70');
    await field(dialog, 'Attempts allowed').fill('2');
    await field(dialog, 'Question 1 text').fill('Which door is the exit?');
    await field(dialog, 'Question 1 points').fill('2');
    await field(dialog, 'Option 1 of question 1').fill(DOOR);
    await field(dialog, 'Option 2 of question 1').fill(LIFT);
    await dialog.getByRole('button', { name: 'Add question', exact: true }).click();
    await field(dialog, 'Question 2 text').fill('Where do we assemble?');
    await field(dialog, 'Question 2 points').fill('3');
    await field(dialog, 'Option 1 of question 2').fill(LOT);
    await field(dialog, 'Option 2 of question 2').fill(ROOF);
    // Every option marked correct cannot be graded.
    await dialog.getByRole('checkbox', { name: 'Correct option 2 of question 1' }).check();
    await dialog.getByRole('button', { name: 'Save quiz', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Question 1 needs at least one correct and one incorrect option.');
    await dialog.getByRole('checkbox', { name: 'Correct option 2 of question 1' }).uncheck();
    await dialog.getByRole('button', { name: 'Save quiz', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('Pass mark 70%, 2 questions, 2 attempts, 0 attempts made')).toBeVisible({ timeout: 30_000 });
    const stored = (await ws.a.api('hr', 'GET', `/api/training-quizzes/by-course/${courseId}`)) as {
      quiz: { passPercent: number; maxAttempts: number; questions: Array<{ points: number }> };
    };
    expect(stored.quiz).toMatchObject({ passPercent: 70, maxAttempts: 2 });
    expect(stored.quiz.questions.map((q) => q.points)).toEqual([2, 3]);
    noConsoleProblems('quiz authoring');
  });

  test('the employee sees no answer key and cannot submit the training before passing', async () => {
    test.setTimeout(300_000);
    const made = (await ws.a.api('hr', 'POST', '/api/training-assignments', {
      courseId,
      employeeIds: [ws.a.employeeIds.employee],
      dueOn: plusDays(5),
    })) as { results: Array<{ assignmentId: string }> };
    assignmentId = made.results[0].assignmentId;
    const page = await openAs('employee', PATH);
    const detail = await clickOpening(page, page.getByRole('button', { name: COURSE, exact: true }).first(), COURSE);
    await expect(detail.getByRole('region', { name: `Quiz: Fire quiz ${RUN}` })).toBeVisible({ timeout: 30_000 });
    await expect(detail.getByRole('checkbox', { name: DOOR })).toBeVisible();
    const quiz = (await ws.a.api('employee', 'GET', `/api/training-assignments/${assignmentId}/quiz`)) as object;
    expect(JSON.stringify(quiz)).not.toContain('isCorrect');
    await detail.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(detail.getByRole('button', { name: 'Mark done' })).toHaveCount(2, { timeout: 30_000 });
    for (let i = 0; i < 2; i += 1) {
      await detail.getByRole('button', { name: 'Mark done' }).first().click();
      await expect(detail.getByRole('button', { name: 'Mark done' })).toHaveCount(1 - i, { timeout: 30_000 });
    }
    await detail.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(detail.getByRole('alert')).toContainText('Pass the quiz before submitting this training.');
    expect(((await ws.a.api('employee', 'GET', `/api/training-assignments/${assignmentId}`)) as { status: string }).status).toBe('IN_PROGRESS');
    noConsoleProblems('quiz gate');
  });

  test('a failing attempt is scored and kept; a passing attempt lets the training be submitted', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    const detail = await clickOpening(page, page.getByRole('button', { name: COURSE, exact: true }).first(), COURSE);
    const quiz = detail.getByRole('region', { name: `Quiz: Fire quiz ${RUN}` });
    await expect(quiz).toBeVisible({ timeout: 30_000 });
    await quiz.getByRole('checkbox', { name: DOOR }).check();
    await quiz.getByRole('checkbox', { name: ROOF }).check();
    await quiz.getByRole('button', { name: 'Submit answers', exact: true }).click();
    await expect(quiz.getByRole('status')).toContainText('Attempt 1: 2 of 5 points (40%) - not passed', { timeout: 30_000 });
    await expect(quiz).toContainText('Attempts used 1 of 2');
    await quiz.getByRole('checkbox', { name: DOOR }).check();
    await quiz.getByRole('checkbox', { name: LOT }).check();
    await quiz.getByRole('button', { name: 'Submit answers', exact: true }).click();
    await expect(page.getByRole('region', { name: `Quiz: Fire quiz ${RUN}` })).toContainText('Passed', { timeout: 30_000 });
    const history = (await ws.a.api('employee', 'GET', `/api/training-assignments/${assignmentId}/quiz/attempts`)) as { items: Attempt[] };
    expect(history.items.map((a) => [a.attemptNo, a.score, a.maxScore, a.percent, a.passed])).toEqual([
      [1, 2, 5, 40, false],
      [2, 5, 5, 100, true],
    ]);
    await page.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: COURSE })).toContainText('Completed', { timeout: 30_000 });
    expect(((await ws.a.api('employee', 'GET', `/api/training-assignments/${assignmentId}`)) as { status: string }).status).toBe('COMPLETED');
    noConsoleProblems('quiz attempts');
  });

  test('an attempted quiz cannot be edited; HR archives and restores it', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', `/work/training/${courseId}`);
    await expect(page.getByText('2 attempts made')).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Edit quiz', exact: true }), 'Edit quiz');
    await dialog.getByRole('button', { name: 'Save quiz', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('can no longer change');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Archive quiz', exact: true }).click();
    await expect(page.getByText('Archived', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    expect(((await ws.a.api('hr', 'GET', `/api/training-quizzes/by-course/${courseId}`)) as { quiz: { isArchived: boolean } }).quiz.isArchived).toBe(true);
    await page.getByRole('button', { name: 'Restore quiz', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Archive quiz', exact: true })).toBeVisible({ timeout: 30_000 });
    expect(((await ws.a.api('hr', 'GET', `/api/training-quizzes/by-course/${courseId}`)) as { quiz: { isArchived: boolean } }).quiz.isArchived).toBe(false);
    noConsoleProblems('quiz archive');
  });

  test('widths and axe hold for the course page (HR) and the assignments page (employee), twice', async () => {
    test.setTimeout(480_000);
    const cases = [
      { role: 'hr' as const, path: `/work/training/${courseId}`, heading: 'Course' },
      { role: 'employee' as const, path: PATH, heading: 'Training assignments' },
    ];
    for (const c of cases) {
      const page = await openAs(c.role, c.path);
      const heading = page.getByRole('heading', { name: c.heading, level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(c.role === 'hr' ? 'Pass mark 70%' : COURSE).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${c.path} (${c.role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${c.path} ${c.role}`);
    }
  });
});
