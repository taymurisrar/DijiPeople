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
 * Flow AV - DP-MASTER WP-13.S7. The knowledge base: versioned articles with audiences (/knowledge) driven through the real UI of apps/web, with the persisted outcome asserted beside
 * every visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR drafts an article (a refusal is named for an empty title), the employee finds nothing while it is
 * a draft, HR publishes it and the employee finds it by a word in its body and reads markup as plain
 * text; HR edits it (a new draft, version 2) and the employee still reads version 1 until HR publishes,
 * after which version 1 is stored as superseded; an article addressed to another role is invisible to the
 * employee in search and by id. Every page is checked at 390, 768 and 1280 px for sideways scroll and
 * critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every article carries RUN in its title; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409|429)/;

const PATH = '/knowledge';
const TITLE = `Parking rules ${RUN}`;
const WORD = `kbword${RUN.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
const MARKUP = `<b>bold</b> ${WORD} first body`;
const HR_ONLY = `Payroll cutoff ${RUN}`;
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

test.describe('Flow AV - knowledge base', () => {
  test.describe.configure({ mode: 'serial' });
  let articleId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  /** The manage table's row: the search results carry the same title but no Versions button. */
  const mrow = (page: Page, text: string) => row(page, text).filter({ has: page.getByRole('button', { name: 'Versions', exact: true }) });
  const searchFor = async (page: Page, text: string) => {
    await field(page, 'Search articles').fill(text);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
  };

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
      await attempt('flow AV rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "KnowledgeArticle" where id in (select "articleId" from "KnowledgeArticleVersion" where title ilike $1)', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AV CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR drafts an article with a reason for the refusal; the employee finds nothing while it is a draft', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Knowledge base', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New article', exact: true }), 'New article');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the article a title.');
    await field(dialog, 'Title').fill(TITLE);
    await field(dialog, 'Article').fill(MARKUP);
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(mrow(page, TITLE).filter({ hasText: 'Draft' }).first()).toBeVisible({ timeout: 30_000 });
    const stored = await withGuiDb(async (db) =>
      (await db.query('select a.status, a."publishedVersion", v.state, v."versionNo", v.body from "KnowledgeArticle" a join "KnowledgeArticleVersion" v on v."articleId" = a.id where v.title = $1', [TITLE])).rows[0] as {
        status: string;
        publishedVersion: number | null;
        state: string;
        versionNo: number;
        body: string;
      },
    );
    expect(stored).toMatchObject({ status: 'DRAFT', publishedVersion: null, state: 'DRAFT', versionNo: 1, body: MARKUP });
    articleId = (await withGuiDb(async (db) => (await db.query('select "articleId" from "KnowledgeArticleVersion" where title = $1', [TITLE])).rows[0].articleId as string));
    const refused = await ws.a.raw('employee', 'POST', '/api/knowledge', { title: `Nope ${RUN}`, body: 'x', audiences: [{ type: 'ALL' }] });
    expect(refused.status).toBe(403);
    await ws.a.release(page);

    const employee = await openAs('employee', PATH);
    await expect(employee.getByRole('heading', { name: 'Knowledge base', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await searchFor(employee, WORD);
    await expect(employee.getByText('No articles found.')).toBeVisible({ timeout: 30_000 });
    const byId = await ws.a.raw('employee', 'GET', `/api/knowledge/${articleId}`);
    expect(byId.status).toBe(404);
    noConsoleProblems('draft');
  });

  test('HR publishes it and the employee finds it by a word in the body and reads markup as plain text', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    const published = mrow(hr, TITLE).first();
    await expect(published).toBeVisible({ timeout: 60_000 });
    await published.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(mrow(hr, TITLE).filter({ hasText: 'Published' }).first()).toBeVisible({ timeout: 30_000 });
    await expect(mrow(hr, TITLE).first()).toContainText('v1');
    await ws.a.release(hr);

    const employee = await openAs('employee', PATH);
    await searchFor(employee, WORD);
    const hit = row(employee, TITLE).first();
    await expect(hit).toBeVisible({ timeout: 30_000 });
    const dialog = await clickOpening(employee, hit.getByRole('button', { name: 'Open', exact: true }), TITLE);
    await expect(dialog).toContainText('<b>bold</b>');
    await expect(dialog.locator('b')).toHaveCount(0);
    await expect(dialog).toContainText('Version 1');
    noConsoleProblems('publish');
  });

  test('an edit is a new draft and the employee keeps reading version 1 until HR publishes version 2', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    const edit = await clickOpening(hr, mrow(hr, TITLE).first().getByRole('button', { name: 'Edit', exact: true }), 'Edit article');
    await field(edit, 'Article').fill(`${WORD} second body`);
    await edit.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(mrow(hr, TITLE).first()).toContainText('Open draft', { timeout: 30_000 });

    const during = await ws.a.raw('employee', 'GET', `/api/knowledge/${articleId}`);
    expect(during.status).toBe(200);
    expect(JSON.stringify(during.body)).toContain('first body');

    await mrow(hr, TITLE).first().getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(mrow(hr, TITLE).first()).toContainText('v2', { timeout: 30_000 });
    const states = await withGuiDb(async (db) =>
      (await db.query('select "versionNo", state from "KnowledgeArticleVersion" where "articleId" = $1 order by "versionNo"', [articleId])).rows as Array<{ versionNo: number; state: string }>,
    );
    expect(states).toEqual([
      { versionNo: 1, state: 'SUPERSEDED' },
      { versionNo: 2, state: 'PUBLISHED' },
    ]);
    const after = await ws.a.raw('employee', 'GET', `/api/knowledge/${articleId}`);
    expect(JSON.stringify(after.body)).toContain('second body');
    noConsoleProblems('version');
  });

  test('an article addressed to another role is invisible to the employee in search and by id', async () => {
    test.setTimeout(300_000);
    const options = await ws.a.raw('hr', 'GET', '/api/knowledge/audience-options');
    expect(options.status).toBe(200);
    const hrRole = (options.body.roles as Array<{ id: string; name: string }>).find((r) => /^hr$/i.test(r.name) || /hr/i.test(r.name));
    expect(hrRole, 'an HR role exists').toBeTruthy();
    const made = await ws.a.raw('hr', 'POST', '/api/knowledge', { title: HR_ONLY, body: `${WORD} payroll`, audiences: [{ type: 'ROLE', targetId: hrRole!.id }] });
    expect(made.status).toBe(201);
    const publish = await ws.a.raw('hr', 'POST', `/api/knowledge/${made.body.id}/publish`, {});
    expect(publish.status).toBe(201);
    const employee = await openAs('employee', PATH);
    await searchFor(employee, WORD);
    await expect(row(employee, TITLE).first()).toBeVisible({ timeout: 30_000 });
    await expect(row(employee, HR_ONLY)).toHaveCount(0);
    const byId = await ws.a.raw('employee', 'GET', `/api/knowledge/${made.body.id}`);
    expect(byId.status).toBe(404);
    const hr = await openAs('hr', PATH);
    await searchFor(hr, WORD);
    await expect(row(hr, HR_ONLY).first()).toBeVisible({ timeout: 30_000 });
    noConsoleProblems('audience');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Knowledge base', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') {
        await searchFor(page, WORD);
        await expect(row(page, TITLE).first()).toBeVisible({ timeout: 60_000 });
      }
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
