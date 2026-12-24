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
 * Flow AU - DP-MASTER WP-13.S4. The service catalogue, request types with forms and request submission
 * (/service-catalog) driven through the real UI of apps/web, with the persisted outcome asserted beside
 * every visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR creates a hidden item (a refusal is named for an empty name) and adds a request type with a
 * form (a refusal is named for a missing key, a missing label and a choice without options); the employee
 * searches for it and finds nothing because it is hidden; HR makes it visible and the employee finds it,
 * is refused until the required answers are given, submits, and sees the request; the stored row holds
 * the requester, the form it was answered against and the answers; the manager can neither fetch nor
 * cancel it and HR opens it from all requests; the employee cancels it. Every page is checked at 390,
 * 768 and 1280 px for sideways scroll and critical/serious axe violations (twice in a row) and fails on a
 * console error.
 *
 * REPEATABILITY: every item and type carries RUN in its name; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409|429)/;

const PATH = '/service-catalog';
const ITEM = `Equipment desk ${RUN}`;
const TYPE = `Laptop request ${RUN}`;
const HIDDEN_QUERY = `desk ${RUN}`;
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

test.describe('Flow AU - service catalogue', () => {
  test.describe.configure({ mode: 'serial' });
  let requestId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const searchFor = async (page: Page, text: string) => {
    await field(page, 'Search the catalogue').fill(text);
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
      await attempt('flow AU rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "ServiceRequest" where "catalogItemId" in (select id from "ServiceCatalogItem" where name ilike $1)', [`%${RUN}%`]);
          await db.query('delete from "ServiceRequestType" where "catalogItemId" in (select id from "ServiceCatalogItem" where name ilike $1)', [`%${RUN}%`]);
          await db.query('delete from "ServiceCatalogItem" where name ilike $1', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AU CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR creates a hidden item and a request type with a form, with a reason for every refusal', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Service catalogue', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New item', exact: true }), 'New item');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give the item a name.');
    await field(dialog, 'Name').fill(ITEM);
    await field(dialog, 'Description').fill('Things you can ask the IT desk for.');
    await dialog.getByRole('checkbox', { name: 'Visible to everyone' }).uncheck();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const itemRow = row(page, ITEM).filter({ hasText: 'Hidden' });
    await expect(itemRow).toBeVisible({ timeout: 30_000 });

    const typeDialog = await clickOpening(page, itemRow.getByRole('button', { name: 'Add request type', exact: true }), `Add request type to ${ITEM}`);
    await field(typeDialog, 'Name').fill(TYPE);
    await typeDialog.getByRole('button', { name: 'Add field', exact: true }).click();
    const save = typeDialog.getByRole('button', { name: 'Save', exact: true });
    await save.click();
    await expect(typeDialog.getByRole('alert')).toContainText('Field 1: the key needs letters and digits');
    await field(typeDialog, 'Field 1 key').fill('reason');
    await save.click();
    await expect(typeDialog.getByRole('alert')).toContainText('Field 1: give it a label.');
    await field(typeDialog, 'Field 1 label').fill('Reason');
    await typeDialog.getByRole('checkbox', { name: 'Field 1 required' }).check();
    await typeDialog.getByRole('button', { name: 'Add field', exact: true }).click();
    await field(typeDialog, 'Field 2 key').fill('kind');
    await field(typeDialog, 'Field 2 label').fill('Kind');
    await choose(page, typeDialog, 'Field 2 type', 'Choice');
    await save.click();
    await expect(typeDialog.getByRole('alert')).toContainText('Field 2: list at least one option.');
    await field(typeDialog, 'Field 2 options, one per line').fill('Laptop\nPhone');
    await typeDialog.getByRole('button', { name: 'Add field', exact: true }).click();
    await field(typeDialog, 'Field 3 key').fill('agree');
    await field(typeDialog, 'Field 3 label').fill('I have my manager approval');
    await choose(page, typeDialog, 'Field 3 type', 'Tick box');
    await typeDialog.getByRole('checkbox', { name: 'Field 3 required' }).check();
    await save.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, ITEM)).toContainText(TYPE);
    const stored = await withGuiDb(async (db) =>
      (await db.query('select t."formFields", t.revision, i."isVisible" from "ServiceRequestType" t join "ServiceCatalogItem" i on i.id = t."catalogItemId" where t.name = $1', [TYPE])).rows[0] as {
        formFields: Array<{ key: string; type: string; required: boolean }>;
        revision: number;
        isVisible: boolean;
      },
    );
    expect(stored.isVisible).toBe(false);
    expect(stored.revision).toBe(1);
    expect(stored.formFields.map((f) => [f.key, f.type, f.required])).toEqual([
      ['reason', 'TEXT', true],
      ['kind', 'SELECT', false],
      ['agree', 'CHECKBOX', true],
    ]);
    const refused = await ws.a.raw('employee', 'POST', '/api/service-catalog/items', { name: `Nope ${RUN}` });
    expect(refused.status).toBe(403);
    noConsoleProblems('build');
  });

  test('a hidden item is not found by the employee; once visible it is, and the form refuses until it is complete', async () => {
    test.setTimeout(420_000);
    const employee = await openAs('employee', PATH);
    await expect(employee.getByRole('heading', { name: 'Service catalogue', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await searchFor(employee, HIDDEN_QUERY);
    await expect(employee.getByText('Nothing matches.')).toBeVisible({ timeout: 30_000 });
    await expect(employee.getByRole('button', { name: `Request ${TYPE}`, exact: true })).toHaveCount(0);
    await ws.a.release(employee);

    const hr = await openAs('hr', PATH);
    const edit = await clickOpening(hr, row(hr, ITEM).getByRole('button', { name: 'Edit item', exact: true }), 'Edit item');
    await edit.getByRole('checkbox', { name: 'Visible to everyone' }).check();
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(hr, ITEM).filter({ hasText: 'Visible' })).toBeVisible({ timeout: 30_000 });
    await ws.a.release(hr);

    const again = await openAs('employee', PATH);
    await searchFor(again, HIDDEN_QUERY);
    const request = again.getByRole('button', { name: `Request ${TYPE}`, exact: true });
    await expect(request).toBeVisible({ timeout: 30_000 });
    const dialog = await clickOpening(again, request, `${ITEM}: ${TYPE}`);
    const submit = dialog.getByRole('button', { name: 'Submit request', exact: true });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('Reason is required.');
    await field(dialog, 'Reason').fill('New starter needs a machine');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('I have my manager approval is required.');
    await dialog.getByRole('checkbox', { name: 'I have my manager approval' }).check();
    await choose(again, dialog, 'Kind', 'Laptop');
    await submit.click();
    await expect(again.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(again, TYPE).filter({ hasText: 'Submitted' })).toBeVisible({ timeout: 30_000 });
    const stored = await withGuiDb(async (db) =>
      (await db.query('select id, "typeRevision", answers, "formSnapshot", status, "requesterUserId" from "ServiceRequest" where "typeName" = $1', [TYPE])).rows[0] as {
        id: string;
        typeRevision: number;
        answers: Record<string, unknown>;
        formSnapshot: Array<{ key: string }>;
        status: string;
        requesterUserId: string;
      },
    );
    expect(stored.status).toBe('SUBMITTED');
    expect(stored.typeRevision).toBe(1);
    expect(stored.answers).toEqual({ reason: 'New starter needs a machine', kind: 'Laptop', agree: true });
    expect(stored.formSnapshot.map((f) => f.key)).toEqual(['reason', 'kind', 'agree']);
    requestId = stored.id;
    noConsoleProblems('request');
  });

  test('the manager can neither fetch nor cancel it, HR opens it, and the employee cancels it', async () => {
    test.setTimeout(420_000);
    const byId = await ws.a.raw('manager', 'GET', `/api/service-catalog/requests/mine/${requestId}`);
    expect(byId.status).toBe(404);
    const cancelled = await ws.a.raw('manager', 'POST', `/api/service-catalog/requests/mine/${requestId}/cancel`, {});
    expect(cancelled.status).toBe(404);
    const denied = await ws.a.raw('manager', 'GET', '/api/service-catalog/manage/requests');
    expect(denied.status).toBe(403);

    const hr = await openAs('hr', PATH);
    const view = await clickOpening(hr, row(hr, TYPE).filter({ hasText: 'Submitted' }).getByRole('button', { name: 'Open request', exact: true }), `${ITEM}: ${TYPE}`);
    await expect(view).toContainText('New starter needs a machine');
    await expect(view).toContainText('Laptop');
    await expect(view).toContainText('Yes');
    await view.getByRole('button', { name: 'Close', exact: true }).last().click();
    await ws.a.release(hr);

    const employee = await openAs('employee', PATH);
    await expect(row(employee, TYPE).filter({ hasText: 'Submitted' })).toBeVisible({ timeout: 60_000 });
    await row(employee, TYPE).getByRole('button', { name: 'Cancel request', exact: true }).click();
    await expect(row(employee, TYPE).filter({ hasText: 'Cancelled' })).toBeVisible({ timeout: 30_000 });
    const after = await withGuiDb(async (db) => (await db.query('select status from "ServiceRequest" where id = $1', [requestId])).rows[0].status as string);
    expect(after).toBe('CANCELLED');
    noConsoleProblems('cancel');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Service catalogue', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') await expect(row(page, TYPE).first()).toBeVisible({ timeout: 60_000 });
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
