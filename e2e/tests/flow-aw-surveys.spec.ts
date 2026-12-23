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
 * Flow AW - DP-MASTER WP-13.S8. Surveys and pulse checks with anonymity thresholds (/surveys) driven through the real UI of apps/web, with the persisted outcome asserted beside
 * every visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR builds a survey (a refusal is named for a missing title and for an unchosen anonymity mode),
 * opens it; the employee sees the statement that the survey is anonymous, is refused until the required
 * answer is given, answers once and sees it as answered, and the stored answer set carries no user id
 * while the participation row exists separately; the manager is refused the results; HR closes the
 * survey and, with fewer than the minimum respondents, is shown no results and not even a count; a
 * confidential survey tells the employee that identity is kept and shows them their own answers. Every
 * page is checked at 390, 768 and 1280 px for sideways scroll and critical/serious axe violations
 * (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every survey carries RUN in its title; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409|429)/;

const PATH = '/surveys';
const ANON = `Engagement ${RUN}`;
const CONF = `Pulse ${RUN}`;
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

test.describe('Flow AW - surveys', () => {
  test.describe.configure({ mode: 'serial' });
  let surveyId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  /** The manage table's row: it carries the Open survey / Close survey / Results actions. */
  const mrow = (page: Page, text: string) =>
    row(page, text).filter({ has: page.getByRole('button', { name: /^(Edit|Open survey|Send reminder|Results)$/ }) });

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
      await attempt('flow AW rows', () =>
        withGuiDb(async (db) => {
          const ids = '(select id from "Survey" where title ilike $1)';
          await db.query(`delete from "SurveyResponse" where "surveyId" in ${ids}`, [`%${RUN}%`]);
          await db.query(`delete from "SurveyParticipation" where "surveyId" in ${ids}`, [`%${RUN}%`]);
          await db.query('delete from "Survey" where title ilike $1', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AW CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR builds an anonymous survey with a reason for each refusal, and opens it', async () => {
    test.setTimeout(420_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Surveys', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New survey', exact: true }), 'New survey');
    const save = dialog.getByRole('button', { name: 'Save draft', exact: true });
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Give the survey a title.');
    await field(dialog, 'Title').fill(ANON);
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Choose whether answers are anonymous or confidential.');
    await choose(page, dialog, 'Answers are', /^Anonymous$/);
    await dialog.getByRole('checkbox', { name: 'Break results down by department' }).check();
    await field(dialog, 'Question 1 text').fill('How satisfied are you with your workplace?');
    await dialog.getByRole('checkbox', { name: 'Question 1 required' }).check();
    await dialog.getByRole('button', { name: 'Add question', exact: true }).click();
    await field(dialog, 'Question 2 text').fill('Which benefit matters most?');
    await choose(page, dialog, 'Question 2 type', 'Choice');
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Question 2: list at least two options.');
    await field(dialog, 'Question 2 options, one per line').fill('Pay\nTime off');
    await dialog.getByRole('button', { name: 'Add question', exact: true }).click();
    await field(dialog, 'Question 3 text').fill('Anything to add?');
    await choose(page, dialog, 'Question 3 type', 'Free text');
    await save.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const created = mrow(page, ANON).first();
    await expect(created).toContainText('Draft', { timeout: 30_000 });
    await created.getByRole('button', { name: 'Open survey', exact: true }).click();
    await expect(mrow(page, ANON).first()).toContainText('Open', { timeout: 30_000 });
    const stored = await withGuiDb(async (db) =>
      (await db.query('select id, status, anonymity, "collectDepartment", "minRespondents", (select count(*) from "SurveyQuestion" q where q."surveyId" = s.id)::int as questions from "Survey" s where title = $1', [ANON])).rows[0] as {
        id: string;
        status: string;
        anonymity: string;
        collectDepartment: boolean;
        minRespondents: number;
        questions: number;
      },
    );
    expect(stored).toMatchObject({ status: 'OPEN', anonymity: 'ANONYMOUS', collectDepartment: true, minRespondents: 5, questions: 3 });
    surveyId = stored.id;
    const refused = await ws.a.raw('employee', 'POST', '/api/surveys', { title: `Nope ${RUN}` });
    expect(refused.status).toBe(403);
    noConsoleProblems('build');
  });

  test('the employee is told it is anonymous, answers once, and the stored answers carry no identity', async () => {
    test.setTimeout(420_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Surveys', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const mine = row(page, ANON).first();
    await expect(mine).toContainText('To answer', { timeout: 60_000 });
    const dialog = await clickOpening(page, mine.getByRole('button', { name: 'Answer', exact: true }), ANON);
    await expect(dialog.getByTestId('identity-statement')).toContainText('Anonymous.');
    await expect(dialog.getByTestId('identity-statement')).toContainText('groups of 5 or more');
    const submit = dialog.getByRole('button', { name: 'Submit answers', exact: true });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('Question 1 needs an answer.');
    await choose(page, dialog, /^1\. How satisfied/, /^4$/);
    await choose(page, dialog, /^2\. Which benefit/, 'Pay');
    await field(dialog, '3. Anything to add?').fill('More quiet rooms please');
    await submit.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, ANON).first()).toContainText('Answered', { timeout: 30_000 });
    const stored = await withGuiDb(async (db) => ({
      responses: (await db.query('select "respondentUserId", "departmentId", answers from "SurveyResponse" where "surveyId" = $1', [surveyId])).rows as Array<{
        respondentUserId: string | null;
        departmentId: string | null;
        answers: Record<string, unknown>;
      }>,
      participations: (await db.query('select count(*)::int as n from "SurveyParticipation" where "surveyId" = $1', [surveyId])).rows[0].n as number,
    }));
    expect(stored.participations).toBe(1);
    expect(stored.responses).toHaveLength(1);
    expect(stored.responses[0].respondentUserId).toBeNull();
    expect(Object.values(stored.responses[0].answers)).toContain('More quiet rooms please');
    const again = await ws.a.raw('employee', 'POST', `/api/surveys/${surveyId}/respond`, { answers: [{ questionId: '00000000-0000-4000-8000-000000000000', value: 3 }] });
    expect([400, 409]).toContain(again.status);
    const view = await clickOpening(page, row(page, ANON).first().getByRole('button', { name: 'View', exact: true }), ANON);
    await expect(view).toContainText('You have answered this survey.');
    noConsoleProblems('answer');
  });

  test('the manager cannot read results; HR closes it and, under the minimum, is shown nothing', async () => {
    test.setTimeout(420_000);
    const denied = await ws.a.raw('manager', 'GET', `/api/surveys/${surveyId}/results`);
    expect(denied.status).toBe(403);
    const hr = await openAs('hr', PATH);
    await expect(mrow(hr, ANON).first()).toBeVisible({ timeout: 60_000 });
    await expect(mrow(hr, ANON).first()).toContainText('1 of');
    const early = await ws.a.raw('hr', 'GET', `/api/surveys/${surveyId}/results`);
    expect(early.status).toBe(409);
    await mrow(hr, ANON).first().getByRole('button', { name: 'Close survey', exact: true }).click();
    await expect(mrow(hr, ANON).first()).toContainText('Closed', { timeout: 30_000 });
    await expect(mrow(hr, ANON).first()).toContainText('Fewer than 5');
    const dialog = await clickOpening(hr, mrow(hr, ANON).first().getByRole('button', { name: 'Results', exact: true }), `Results: ${ANON}`);
    await expect(dialog).toContainText('Fewer than 5 people responded, so no results are shown.');
    await expect(dialog).not.toContainText('More quiet rooms');
    const api = await ws.a.raw('hr', 'GET', `/api/surveys/${surveyId}/results`);
    expect(api.status).toBe(200);
    expect(JSON.stringify(api.body)).not.toContain('More quiet rooms');
    expect(api.body).toMatchObject({ released: false, respondents: null });
    noConsoleProblems('results');
  });

  test('a confidential survey says identity is kept and shows the employee their own answers', async () => {
    test.setTimeout(420_000);
    const made = await ws.a.raw('hr', 'POST', '/api/surveys', {
      title: CONF,
      kind: 'PULSE',
      anonymity: 'CONFIDENTIAL',
      audiences: [{ type: 'ALL' }],
      questions: [{ prompt: 'How was your week?', type: 'SCALE', required: true }],
    });
    expect(made.status).toBe(201);
    const open = await ws.a.raw('hr', 'POST', `/api/surveys/${made.body.id}/open`, {});
    expect(open.status).toBe(201);
    const page = await openAs('employee', PATH);
    const mine = row(page, CONF).first();
    await expect(mine).toContainText('Confidential, not anonymous', { timeout: 60_000 });
    const dialog = await clickOpening(page, mine.getByRole('button', { name: 'Answer', exact: true }), CONF);
    await expect(dialog.getByTestId('identity-statement')).toContainText('Confidential, not anonymous');
    await choose(page, dialog, /^1\. How was your week/, /^5$/);
    await dialog.getByRole('button', { name: 'Submit answers', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const view = await clickOpening(page, row(page, CONF).first().getByRole('button', { name: 'View', exact: true }), CONF);
    await expect(view).toContainText('How was your week?');
    await expect(view).toContainText('5');
    const stored = await withGuiDb(async (db) =>
      (await db.query('select "respondentUserId" from "SurveyResponse" where "surveyId" = $1', [made.body.id])).rows as Array<{ respondentUserId: string | null }>,
    );
    expect(stored).toHaveLength(1);
    expect(stored[0].respondentUserId).not.toBeNull();
    const hrView = await ws.a.raw('hr', 'GET', `/api/surveys/manage/${made.body.id}`);
    expect(JSON.stringify(hrView.body)).not.toContain(stored[0].respondentUserId as string);
    noConsoleProblems('confidential');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Surveys', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') await expect(row(page, CONF).first()).toBeVisible({ timeout: 60_000 });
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
