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
 * Flow AB - browser journeys for work modules that were integrated without any: the asset
 * register (work-assets), quality reviews (work-quality), the operations center
 * (work-operations), and the retainer and employee-skill panels of project planning.
 * Each journey signs in per role, acts through the real UI of apps/web, and asserts the
 * persisted outcome through the UI and beside it through the API. Every page is checked at
 * 390, 768 and 1280 px for sideways scroll and critical/serious axe violations, and every
 * journey fails on a console error or an uncaught page error.
 *
 * Environment as Flow W / AA (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL
 * (a throwaway database) and skips loudly without it.
 *
 * Retainers and skills have no editing screen in the product (planning only reads them), so
 * their records are written through the API as the role that owns the permission, and the
 * journey asserts what the planning screen then shows.
 *
 * REPEATABILITY: every record carries RUN in its name; afterAll removes exactly those rows
 * (cleanup failures are reported, not swallowed) and restores the plan rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const TODAY = new Date().toISOString().slice(0, 10);
const MONTH_START = `${TODAY.slice(0, 7)}-01`;

const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];

/** Resource-load noise from a refusal the journey provokes on purpose is filtered by status. */
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (403|404|409)/;

async function openAs(role: 'employee' | 'manager' | 'hr', path: string) {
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
            .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1)
            .slice(0, 8)
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)} sw=${el.scrollWidth} cw=${el.clientWidth}`),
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

/**
 * The lists hydrate after first paint and a click that lands before that is dropped: click
 * again until the dialog is really there (a retried action, not a sleep).
 */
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

async function money(role: 'employee' | 'manager' | 'hr', path: string) {
  return (await ws.a.raw(role, 'GET', path)).body as Record<string, any>;
}

const ASSET_KEY = `AB-${RUN}`.toUpperCase();
const ASSET_NAME = `Forklift ${RUN}`;
const ASSET_CATEGORY = `Vehicles ${RUN}`;
const PROJECT_NAME = `E2E Retainer ${RUN}`;
const SKILL_A = `welding ${RUN}`.toLowerCase();
const SKILL_B = `rigging ${RUN}`.toLowerCase();

test.describe('Flow AB - work module journeys', () => {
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

    const warm = await ws.a.contexts.hr.newPage();
    for (const path of ['/work/assets', '/work/quality', '/work/operations', '/work/planning']) {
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
    consoleProblems.length = 0;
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
      await attempt('flow AB rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "WorkAsset" where name like $1', [like]);
          await db.query(
            'delete from "WorkQualityReview" where "workItemId" in (select id from "WorkItem" where title like $1)',
            [like],
          );
          await db.query('delete from "WorkQualitySamplingPlan" where key like $1', [`%${RUN.toLowerCase()}%`]);
          await db.query('delete from "WorkQualityRubric" where key like $1', [`%${RUN.toLowerCase()}%`]);
          await db.query('delete from "WorkItem" where title like $1', [like]);
          await db.query('delete from "EmployeeSkill" where skill like $1', [like.toLowerCase()]);
          await db.query('delete from "ProjectRetainer" where "projectId" in (select id from "Project" where name like $1)', [like]);
          await db.query('delete from "Project" where name like $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AB CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  /* ============================================== 1. ASSET REGISTER ===== */

  test.describe('1 asset register', () => {
    test.describe.configure({ mode: 'serial' });
    let assetId = '';

    test('a manager registers an asset, assigns it, plans and completes maintenance, releases and retires it', async () => {
      test.setTimeout(420_000);
      const page = await openAs('manager', '/work/assets');
      await expect(page.getByRole('heading', { name: 'Assets', level: 2 }).or(page.getByRole('heading', { level: 2 }))).toBeVisible({ timeout: 60_000 });

      // Register
      const create = await clickOpening(page, page.getByRole('button', { name: 'Register asset', exact: true }), 'Register asset');
      await field(create, 'Code').fill(ASSET_KEY);
      await field(create, 'Name').fill(ASSET_NAME);
      await field(create, 'Category').fill(ASSET_CATEGORY);
      await create.getByRole('button', { name: 'Register asset', exact: true }).click();
      await expect(create).toBeHidden({ timeout: 30_000 });
      const row = page.getByRole('row').filter({ hasText: ASSET_NAME });
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(row).toContainText(ASSET_KEY);
      await expect(row).toContainText(ASSET_CATEGORY);
      await expect(row).toContainText('Active');
      const listed = await money('manager', `/api/work-assets?q=${encodeURIComponent(ASSET_KEY)}`);
      const stored = (listed.items as Array<Record<string, any>>).find((a) => a.key === ASSET_KEY);
      expect(stored, 'the asset persisted').toBeTruthy();
      assetId = stored!.id;
      expect(stored).toMatchObject({ name: ASSET_NAME, category: ASSET_CATEGORY, status: 'ACTIVE', currentAssignment: null });

      // Assign to a person
      const assign = await clickOpening(page, row.getByRole('button', { name: `Assign asset: ${ASSET_NAME}` }), `Assign asset: ${ASSET_NAME}`);
      await chooseSettled(page, assign, 'Assign to', 'Person');
      await chooseSettled(page, assign, 'Assignee', /Demo Employee/);
      await assign.getByRole('button', { name: 'Assign', exact: true }).click();
      await expect(assign).toBeHidden({ timeout: 30_000 });
      await expect(row).toContainText(/Person: Demo Employee/, { timeout: 30_000 });
      await expect(row.getByRole('button', { name: `End assignment: ${ASSET_NAME}` })).toBeVisible();
      expect((await money('manager', `/api/work-assets/${assetId}`)).currentAssignment).toMatchObject({ assigneeKind: 'EMPLOYEE' });
      // A reload renders the assignment date from server data: server and browser must agree on it (BUG-4789).
      await page.reload();
      await expect(row).toContainText(/Since /, { timeout: 60_000 });
      noConsoleProblems('asset register after reload');

      // Plan, then complete, maintenance
      const maint = await clickOpening(page, row.getByRole('button', { name: `Maintenance: ${ASSET_NAME}` }), `Maintenance: ${ASSET_NAME}`);
      await expect(maint.getByText('No maintenance recorded')).toBeVisible({ timeout: 30_000 });
      await maint.getByRole('button', { name: 'Plan maintenance', exact: true }).click();
      const plan = await dialogOf(page, 'Plan maintenance');
      await chooseSettled(page, plan, 'Kind', 'Preventive');
      await field(plan, 'Planned for date').fill(TODAY);
      await field(plan, 'Planned for time').fill('09:30');
      await field(plan, 'Notes').fill(`Grease the mast ${RUN}`);
      await plan.getByRole('button', { name: 'Plan maintenance', exact: true }).click();
      const complete = maint.getByRole('button', { name: 'Complete maintenance: Preventive' });
      await expect(complete).toBeVisible({ timeout: 30_000 });
      let tasks = (await money('manager', `/api/work-assets/${assetId}/maintenance`)) as any;
      let planned = (Array.isArray(tasks) ? tasks : tasks.items)[0];
      expect(planned).toMatchObject({ type: 'PREVENTIVE', status: 'PLANNED' });
      await complete.click();
      const done = await dialogOf(page, 'Complete maintenance: Preventive');
      await field(done, 'Performed date').fill(TODAY);
      await field(done, 'Performed time').fill('10:15');
      await done.getByRole('button', { name: 'Complete', exact: true }).click();
      await expect(done).toBeHidden({ timeout: 30_000 });
      await expect(maint.getByText(/Completed/i).first()).toBeVisible({ timeout: 30_000 });
      tasks = await money('manager', `/api/work-assets/${assetId}/maintenance`);
      planned = (Array.isArray(tasks) ? tasks : tasks.items)[0];
      expect(planned).toMatchObject({ status: 'COMPLETED' });
      await maint.getByRole('button', { name: 'Close', exact: true }).first().click();
      await expect(maint).toBeHidden();

      await checkWidths(page, 'assets', async () => {
        await expect(row).toBeVisible();
      });

      // Release the assignment
      await row.getByRole('button', { name: `End assignment: ${ASSET_NAME}` }).click();
      await expect(row.getByRole('button', { name: `Assign asset: ${ASSET_NAME}` })).toBeVisible({ timeout: 30_000 });
      expect((await money('manager', `/api/work-assets/${assetId}`)).currentAssignment).toBeNull();

      // Retire with a reason: it leaves the Active list and reads Retired under that filter
      const retire = await clickOpening(page, row.getByRole('button', { name: `Retire asset: ${ASSET_NAME}` }), `Retire asset: ${ASSET_NAME}`);
      await field(retire, 'Reason').fill(`Sold ${RUN}`);
      await retire.getByRole('button', { name: 'Retire asset', exact: true }).click();
      await expect(retire).toBeHidden({ timeout: 30_000 });
      await expect(row).toBeHidden({ timeout: 30_000 });
      await choose(page, page, 'Status', 'Retired');
      const retired = page.getByRole('row').filter({ hasText: ASSET_NAME });
      await expect(retired).toBeVisible({ timeout: 30_000 });
      await expect(retired).toContainText('Retired');
      expect(await money('manager', `/api/work-assets/${assetId}`)).toMatchObject({ status: 'RETIRED', retireReason: `Sold ${RUN}` });
      noConsoleProblems('asset register');
    });

    test('an employee has no register; a duplicate code and a client tenantId are refused', async () => {
      test.setTimeout(180_000);
      // WP-14.S1: an employee reads the register only as the assets they hold; the keeper routes stay shut.
      const own = await ws.a.raw('employee', 'GET', '/api/work-assets');
      expect(own.status).toBe(200);
      expect(JSON.stringify(own.body ?? own)).not.toContain(ASSET_KEY);
      expect((await ws.a.raw('employee', 'POST', '/api/work-assets', { key: `X-${RUN}`, name: `Nope ${RUN}` })).status).toBe(403);
      const dup = await ws.a.raw('manager', 'POST', '/api/work-assets', { key: ASSET_KEY, name: `Twin ${RUN}` });
      expect(dup.status).toBeGreaterThanOrEqual(400);
      expect(dup.status).toBeLessThan(500);
      const forged = await ws.a.raw('manager', 'POST', '/api/work-assets', { key: `F-${RUN}`, name: `Forged ${RUN}`, tenantId: 'other' });
      expect(forged.status).toBe(400);
      const page = await openAs('employee', '/work/assets');
      await expect(page.getByRole('button', { name: 'Register asset', exact: true })).toHaveCount(0);
      await expect(page.getByText(ASSET_NAME)).toHaveCount(0);
    });
  });

  /* =================================================== 2. QUALITY ===== */

  test.describe('2 quality reviews', () => {
    test.describe.configure({ mode: 'serial' });
    const itemIds: Record<'accept' | 'waive' | 'drawn', string> = { accept: '', waive: '', drawn: '' };
    let rubricId = '';
    let planId = '';

    async function finishedItem(title: string) {
      const item = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'IN_PROGRESS' });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'DONE' });
      return item.id as string;
    }

    test('hr submits one review, waives another with a reason, and the figures follow', async () => {
      test.setTimeout(420_000);
      const rubric = await ws.a.api('hr', 'POST', '/api/work-quality/rubrics', {
        key: `ab-${RUN.toLowerCase()}`,
        name: `E2E Rubric ${RUN}`,
        definition: { criteria: [{ key: 'accuracy', label: 'Accuracy', required: true }] },
      });
      rubricId = rubric.id;
      await ws.a.api('hr', 'POST', `/api/work-quality/rubrics/${rubric.id}/versions/${rubric.versions[0].id}/publish`, {});
      itemIds.accept = await finishedItem(`Accept me ${RUN}`);
      itemIds.waive = await finishedItem(`Waive me ${RUN}`);
      for (const workItemId of [itemIds.accept, itemIds.waive]) {
        await ws.a.api('hr', 'POST', '/api/work-quality/reviews', { workItemId, rubricId });
      }

      const page = await openAs('hr', '/work/quality');
      await expect(page.getByRole('heading', { name: 'Quality', level: 2 })).toBeVisible({ timeout: 60_000 });
      const reviews = page.getByRole('region', { name: 'Reviews' });
      const accept = reviews.getByRole('row').filter({ hasText: `Accept me ${RUN}` });
      await expect(accept).toBeVisible({ timeout: 60_000 });
      await expect(accept).toContainText('Waiting for review');

      // Submit: Accuracy passes, outcome Accepted
      const review = await clickOpening(page, accept.getByRole('button', { name: `Review: Accept me ${RUN}` }), `Review: Accept me ${RUN}`);
      await chooseSettled(page, review, 'Accuracy', 'Pass');
      await chooseSettled(page, review, 'Outcome', 'Accepted');
      await field(review, 'Note').fill(`Looks right ${RUN}`);
      await review.getByRole('button', { name: 'Submit review', exact: true }).click();
      await expect(review).toBeHidden({ timeout: 30_000 });
      await expect(accept).toContainText('Reviewed', { timeout: 30_000 });
      await expect(accept).toContainText('Accepted');
      await expect(accept.getByRole('button', { name: /^Review:/ })).toHaveCount(0);

      // Waive needs a reason: an empty one is refused inside the dialog, then it goes through
      const waiveRow = reviews.getByRole('row').filter({ hasText: `Waive me ${RUN}` });
      const waive = await clickOpening(page, waiveRow.getByRole('button', { name: `Waive: Waive me ${RUN}` }), `Waive: Waive me ${RUN}`);
      await waive.getByRole('button', { name: 'Waive sample', exact: true }).click();
      await expect(waive.getByRole('alert')).toBeVisible({ timeout: 30_000 });
      await field(waive, 'Reason').fill(`Same item as another sample ${RUN}`);
      await waive.getByRole('button', { name: 'Waive sample', exact: true }).click();
      await expect(waive).toBeHidden({ timeout: 30_000 });
      await expect(waiveRow).toContainText('Waived', { timeout: 30_000 });

      // The API agrees with the screen
      const stored = await money('hr', '/api/work-quality/reviews');
      const mine = (stored.items as Array<Record<string, any>>).filter((r) => String(r.workItem.title).endsWith(RUN));
      expect(mine.map((r) => [r.workItem.title.split(' ')[0], r.status, r.outcome ?? null]).sort()).toEqual([
        ['Accept', 'REVIEWED', 'ACCEPTED'],
        ['Waive', 'WAIVED', null],
      ]);

      // Figures follow the persisted reviews: the screen shows exactly what the API counts for the period
      await field(page, "Period start").fill(ymdDaysAgo(2));
      await field(page, "Period end").fill(TODAY);
      await page.getByRole("button", { name: "Show figures" }).click();
      const figures = page.getByRole("region", { name: "Quality figures" });
      const from = `${ymdDaysAgo(2)}T00:00:00.000Z`;
      const to = new Date(new Date(`${TODAY}T00:00:00.000Z`).getTime() + 86_400_000).toISOString();
      const metrics = await money("hr", `/api/work-quality/metrics?from=${from}&to=${to}`);
      expect(metrics.overall.waived).toBeGreaterThanOrEqual(1);
      expect(metrics.overall.acceptedRate).toBeTruthy();
      await expect(figures.getByText(`${metrics.overall.pending} waiting, ${metrics.overall.waived} waived`)).toBeVisible({ timeout: 30_000 });
      await checkWidths(page, 'quality', async () => {
        await expect(reviews).toBeVisible();
      });
      noConsoleProblems('quality');
    });

    test('hr draws a sample from a plan and the drawn review appears in the list', async () => {
      test.setTimeout(300_000);
      itemIds.drawn = await finishedItem(`Drawn ${RUN}`);
      const plan = await ws.a.api('hr', 'POST', '/api/work-quality/plans', {
        key: `ab-plan-${RUN.toLowerCase()}`,
        name: `E2E Plan ${RUN}`,
        rubricId,
        ratePercent: 100,
      });
      planId = plan.id;
      const page = await openAs('hr', '/work/quality');
      const draw = await clickOpening(
        page,
        page.getByRole('button', { name: `Draw sample: E2E Plan ${RUN}` }),
        `Draw sample: E2E Plan ${RUN}`,
      );
      await draw.getByRole('button', { name: 'Draw sample', exact: true }).click();
      await expect(draw).toBeHidden({ timeout: 30_000 });
      const row = page.getByRole('region', { name: 'Reviews' }).getByRole('row').filter({ hasText: `Drawn ${RUN}` });
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(row).toContainText('Waiting for review');
      await expect(row).toContainText(`E2E Plan ${RUN}`);
      const stored = await money('hr', '/api/work-quality/reviews?status=PENDING');
      expect((stored.items as Array<Record<string, any>>).some((r) => r.workItem.title === `Drawn ${RUN}` && r.plan?.name === `E2E Plan ${RUN}`)).toBe(true);
      noConsoleProblems('quality draw');
    });

    test('the employee whose work it is reaches no review and no figure', async () => {
      test.setTimeout(120_000);
      expect((await ws.a.raw('employee', 'GET', '/api/work-quality/reviews')).status).toBe(403);
      expect((await ws.a.raw('employee', 'GET', '/api/work-quality/metrics')).status).toBe(403);
      expect((await ws.a.raw('employee', 'POST', `/api/work-quality/plans/${planId}/draw`, {})).status).toBe(403);
    });
  });

  /* ============================================ 3. OPERATIONS CENTER ===== */

  test.describe('3 operations center', () => {
    test.describe.configure({ mode: 'serial' });

    test('a manager sees blocked and past-due work in the tiles and accountability, and the timeline follows a person', async () => {
      test.setTimeout(420_000);
      const before = await money('manager', '/api/work-operations/overview');
      const blockedBefore = (before.tiles as Array<Record<string, any>>).find((t) => t.key === 'blocked_work')!.value as number;
      const accBefore = await money('manager', '/api/work-operations/accountability');
      const pastBefore = (accBefore.rows as Array<Record<string, any>>).find((r) => r.name === 'Demo Employee')!.overdueWork.value as number;

      const blocked = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title: `Stuck job ${RUN}` });
      await ws.a.api('employee', 'POST', `/api/work-items/${blocked.id}/transition`, { to: 'IN_PROGRESS' });
      await ws.a.api('employee', 'POST', `/api/work-items/${blocked.id}/transition`, { to: 'BLOCKED', reason: `Waiting for parts ${RUN}` });
      const late = await ws.a.api('employee', 'POST', '/api/work-items', {
        kind: 'TASK',
        title: `Late job ${RUN}`,
        dueAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      });
      expect(late.id).toBeTruthy();

      const page = await openAs('manager', '/work/operations');
      await expect(page.getByRole('heading', { name: 'Operations center', level: 2 })).toBeVisible({ timeout: 60_000 });
      const blockedTile = page.getByTestId('tile-value-blocked_work');
      await expect(blockedTile).toHaveText(String(blockedBefore + 1), { timeout: 60_000 });
      await expect(page.getByRole('article', { name: 'Work marked blocked' })).toBeVisible();

      const accountability = page.getByRole('heading', { name: 'Accountability in reach' }).locator('xpath=ancestor::section[1]');
      const personRow = accountability.getByRole('row').filter({ hasText: 'Demo Employee' });
      await expect(personRow).toBeVisible({ timeout: 60_000 });
      await expect(personRow.getByRole('link', { name: 'Work past due for Demo Employee' })).toHaveText(String(pastBefore + 1));
      const accAfter = await money('manager', '/api/work-operations/accountability');
      expect((accAfter.rows as Array<Record<string, any>>).find((r) => r.name === 'Demo Employee')!.overdueWork.value).toBe(pastBefore + 1);

      // Alerts: the table lists exactly what the API reports for this reach, or says there are none
      const alerts = await money('manager', '/api/work-operations/health-alerts');
      const alertSection = page.getByRole('heading', { name: 'Workforce health alerts' }).locator('xpath=ancestor::section[1]');
      if ((alerts.alerts as unknown[]).length === 0) {
        await expect(alertSection.getByText('No alerts')).toBeVisible({ timeout: 30_000 });
      } else {
        await expect(alertSection.getByRole('link', { name: /^Open the figures behind/ })).toHaveCount((alerts.alerts as unknown[]).length);
      }

      // Timeline: the person's completed work shows as events
      const done = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title: `Done job ${RUN}` });
      await ws.a.api('employee', 'POST', `/api/work-items/${done.id}/transition`, { to: 'IN_PROGRESS' });
      await ws.a.api('employee', 'POST', `/api/work-items/${done.id}/transition`, { to: 'DONE' });
      await page.reload();
      await chooseSettled(page, page, 'Person', 'Demo Employee');
      const timeline = page.getByTestId('timeline');
      await expect(timeline).toContainText(`Done job ${RUN}`, { timeout: 60_000 });
      await expect(timeline).toContainText('Work completed');

      await checkWidths(page, 'operations center', async () => {
        await expect(page.getByTestId('timeline')).toBeVisible();
      });
      noConsoleProblems('operations center');
    });

    test('an employee reaches only their own operations view', async () => {
      test.setTimeout(180_000);
      const timeline = await ws.a.raw('employee', 'GET', `/api/work-operations/timeline?employeeId=${ws.a.employeeIds.manager}`);
      expect([403, 404]).toContain(timeline.status);
      const accountability = await ws.a.raw('employee', 'GET', '/api/work-operations/accountability');
      if (accountability.status === 200) {
        const names = (accountability.body.rows as Array<Record<string, any>>).map((r) => r.name);
        expect(names).not.toContain('Demo Manager');
      } else {
        expect(accountability.status).toBe(403);
      }
    });
  });

  /* ================================= 4. RETAINERS AND EMPLOYEE SKILLS ===== */

  test.describe('4 retainers and employee skills in project planning', () => {
    test.describe.configure({ mode: 'serial' });
    let projectId = '';
    let skillId = '';

    test('the planning screen shows the retainer period and names the skills the project needs', async () => {
      test.setTimeout(420_000);
      const units = await ws.a.api('manager', 'GET', '/api/business-units');
      const list = (Array.isArray(units) ? units : units.items) as Array<{ id: string }>;
      const project = await ws.a.api('manager', 'POST', '/api/projects', {
        name: PROJECT_NAME,
        code: `ABR-${RUN}`.toUpperCase().slice(0, 20),
        projectManagerEmployeeId: ws.a.employeeIds.manager,
        businessUnitId: list[0].id,
        requiredSkills: `${SKILL_A}, ${SKILL_B}`,
      });
      projectId = project.id;
      // Retainer setup has no web proxy and no screen (BACKLOG item), so the one row the planning
      // screen reads is written through the guarded DB helper.
      await withGuiDb((db) =>
        db.query(
          'insert into "ProjectRetainer" (id, "tenantId", "projectId", period, "intervalMonths", "anchorDate", "allocatedMinutes", "carryOver", "effectiveFrom", "updatedAt") select gen_random_uuid()::text, "tenantId", id, \'MONTHLY\', 1, $2::date, 2400, \'NONE\', $2::date, now() from "Project" where id = $1',
          [projectId, MONTH_START],
        ),
      );
      const item = await ws.a.api('employee', 'POST', '/api/work-items', {
        kind: 'TASK',
        title: `Retainer job ${RUN}`,
        projectId,
        ownerEmployeeId: ws.a.employeeIds.employee,
      });
      await ws.a.api('manager', 'PUT', `/api/work-items/${item.id}/contributors/${ws.a.employeeIds.employee}`, { estimateMinutes: 600 });

      // One person holds one of the two skills, unverified: the other is named as a gap
      const created = await ws.a.api('manager', 'POST', '/api/employee-skills', {
        employeeId: ws.a.employeeIds.employee,
        skill: SKILL_A,
        proficiency: 'ADVANCED',
        effectiveFrom: '2020-01-01',
      });
      skillId = created.skill.id;

      const page = await openAs('manager', '/work/planning');
      await expect(page.getByRole('heading', { name: 'Project planning', level: 2 })).toBeVisible({ timeout: 60_000 });
      await chooseSettled(page, page, 'Project', PROJECT_NAME);
      await page.getByRole('button', { name: 'Show planning' }).click();

      const retainer = page.getByTestId('retainer-result');
      await expect(retainer).toBeVisible({ timeout: 60_000 });
      // The project-costs read a manager is refused by design is optional: it must not raise the blocking error modal (BUG-4788).
      await expect(page.locator('[role="presentation"]').filter({ hasText: 'REFERENCE ID' })).toHaveCount(0);
      await expect(retainer.getByText('Allocated')).toBeVisible();
      await expect(retainer.getByText('40h', { exact: false }).first()).toBeVisible();
      const consumption = await money('manager', `/api/work-retainers/projects/${projectId}/consumption`);
      expect(consumption.retainer.available).toBe(true);
      expect(consumption.retainer.balance.allocatedMinutes).toBe(2400);

      const coverage = page.getByRole('list', { name: 'Skill coverage' });
      await expect(coverage).toBeVisible({ timeout: 60_000 });
      const have = coverage.getByRole('listitem').filter({ hasText: SKILL_A });
      const missing = coverage.getByRole('listitem').filter({ hasText: SKILL_B });
      await expect(have).toContainText('1 qualified, 0 verified');
      await expect(missing).toContainText('No one qualified');

      // A verifier confirms it: the same row now says one verified
      await ws.a.api('hr', 'POST', `/api/employee-skills/${skillId}/verify`, {});
      await page.getByRole('button', { name: 'Show planning' }).click();
      await expect(coverage.getByRole('listitem').filter({ hasText: SKILL_A })).toContainText('1 qualified, 1 verified', { timeout: 30_000 });

      await ws.a.api('hr', 'POST', `/api/employee-skills/${skillId}/revoke`, {});
      // Revoking removes the person from the count; with no skill on record for anyone the screen
      // says so instead of calling every requirement a gap
      await page.getByRole('button', { name: 'Show planning' }).click();
      await expect(page.getByText(/Skills: No skills are recorded/)).toBeVisible({ timeout: 30_000 });
      await expect(coverage).toHaveCount(0);

      await checkWidths(page, 'planning retainer and skills', async () => {
        await expect(retainer).toBeVisible();
      });
      noConsoleProblems('planning retainer and skills');
    });

    test('nobody edits their own skills, an overlapping claim is refused, and the employee reaches no retainer figures', async () => {
      test.setTimeout(180_000);
      const own = await ws.a.raw('employee', 'POST', '/api/employee-skills', {
        employeeId: ws.a.employeeIds.employee,
        skill: `self ${RUN}`.toLowerCase(),
        proficiency: 'EXPERT',
        effectiveFrom: '2020-01-01',
      });
      expect(own.status).toBe(403);
      const overlap = await ws.a.raw('manager', 'POST', '/api/employee-skills', {
        employeeId: ws.a.employeeIds.employee,
        skill: SKILL_B,
        proficiency: 'BEGINNER',
        effectiveFrom: '2020-01-01',
      });
      expect(overlap.status).toBe(201);
      const again = await ws.a.raw('manager', 'POST', '/api/employee-skills', {
        employeeId: ws.a.employeeIds.employee,
        skill: SKILL_B,
        proficiency: 'BEGINNER',
        effectiveFrom: '2020-06-01',
      });
      expect(again.status).toBe(409);
      // The employee holds no project-wide retainer reach: refused, never an empty 200 that reads as zero.
      expect([403, 404]).toContain((await ws.a.raw('employee', 'GET', `/api/work-retainers/projects/${projectId}/consumption`)).status);
    });
  });
});

function ymdDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}
