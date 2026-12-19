import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, choose, escapeRe, field, newTenantTarget, RUN, WEB, ymd } from '../fixtures/work-hardening';
import { guiDatabaseUrl, restoreEntitlements, setTenantPlan, snapshotEntitlements, withGuiDb, type EntitlementSnapshot } from '../fixtures/work-database';

/**
 * Flow AB - operational incidents, investigation, corrective action and closure
 * (DP-MASTER WP-37.S2), driven through the real UI of apps/web with the persisted outcome
 * asserted beside every visible one. Environment as Flow AA (docs/development/work-gui-stack.md);
 * it needs E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Roles: employee (reports, owns an action), manager (the assigned investigator), hr (assigns,
 * verifies, closes). The page is checked at 390, 768 and 1280 px for horizontal overflow and
 * critical/serious axe violations, TWICE in a row, and the dialogs are driven by keyboard.
 *
 * REPEATABILITY: every record carries RUN in its title; afterAll removes exactly those rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const TITLE = `Guard missing ${RUN}`;
const ACTION = `Refit the interlock ${RUN}`;

const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];

async function checkWidths(page: Page, what: string, settle: () => Promise<unknown>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await settle();
    // A resize reflows over a few frames; give it a bounded moment before judging.
    await expect.poll(() => scrollsSideways(page), { timeout: 3_000 }).toBe(false).catch(() => undefined);
    const sideways = await scrollsSideways(page);
    const culprit = sideways ? await page.evaluate(() => { const w = document.documentElement.clientWidth; return Array.from(document.querySelectorAll('body *')).filter((e) => e.getBoundingClientRect().right > w + 1).slice(0, 5).map((e) => e.tagName + '.' + String(e.className).slice(0, 80) + ' ' + Math.round(e.getBoundingClientRect().right)).join(' | '); }) : '';
    expect(sideways, `${what} scrolls sideways at ${width}px: ${culprit}`).toBe(false);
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

/** The list hydrates after its first paint; click again until the dialog is really there. */
async function clickOpening(page: Page, button: ReturnType<Page['getByRole']>, name: RegExp | string) {
  await expect(async () => {
    await button.click();
    await expect(page.getByRole('dialog', { name })).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  return dialogOf(page, name);
}

async function incidentId() {
  const mine = (await ws.a.api('employee', 'GET', '/api/work-incidents/mine?pageSize=100')) as {
    items: Array<{ id: string; title: string }>;
  };
  return mine.items.find((i) => i.title === TITLE)?.id ?? '';
}

test.describe('Flow AB - incidents, investigation, corrective action, closure', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');
    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr']);
    const warm = await ws.a.contexts.hr.newPage();
    await warm.goto(`${WEB}/work/incidents`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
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
      await attempt('flow AB rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "WorkIncidentAction" where title like $1', [like]);
          await db.query('delete from "WorkIncident" where title like $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AB CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('an employee reports a hazard through the form and finds it in their own list', async () => {
    test.setTimeout(240_000);
    const page = await ws.a.open('employee', '/work/incidents');
    await expect(page.getByRole('heading', { name: 'Incidents', level: 2 })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Report an incident', exact: true }).first(), /Report an incident/);
    await choose(page, dialog, 'Severity', 'High');
    await field(dialog, 'Title').fill(TITLE);
    await field(dialog, 'What happened').fill('The light curtain was bypassed during a changeover.');
    await field(dialog, 'When date').fill(ymd(-1));
    await field(dialog, 'When time').fill('09:00');
    await dialog.getByRole('button', { name: 'Submit report' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: TITLE })).toBeVisible({ timeout: 60_000 });
    const id = await incidentId();
    expect(id).not.toBe('');
    const mine = (await ws.a.api('employee', 'GET', `/api/work-incidents/mine/${id}`)) as Record<string, unknown>;
    expect(mine).toMatchObject({ status: 'REPORTED', severity: 'HIGH', isOwnReport: true });
  });

  test('a reporter-only employee cannot read the tenant list, and cannot void or close', async () => {
    const id = await incidentId();
    expect((await ws.a.raw('employee', 'GET', '/api/work-incidents')).status).toBe(403);
    expect((await ws.a.raw('employee', 'POST', `/api/work-incidents/${id}/void`, { reason: 'make it go away' })).status).toBe(403);
    expect((await ws.a.raw('employee', 'POST', `/api/work-incidents/${id}/close`, { closureNote: 'closing it myself' })).status).toBe(403);
    expect((await ws.a.raw('employee', 'DELETE', `/api/work-incidents/${id}`)).status).toBe(404);
  });

  test('hr assigns the manager as investigator; the manager records findings and raises an action', async () => {
    test.setTimeout(420_000);
    const id = await incidentId();
    const me = (await ws.a.api('hr', 'GET', `/api/employees/${ws.a.employeeIds.manager}`)) as { fullName?: string; firstName?: string; lastName?: string };
    const managerName = me.fullName ?? `${me.firstName} ${me.lastName}`;

    const hr = await ws.a.open('hr', '/work/incidents');
    const row = hr.getByRole('row').filter({ hasText: TITLE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await clickOpening(hr, row.getByRole('button', { name: /Open report/ }), new RegExp(TITLE));
    const detail = hr.getByRole('dialog');
    await clickOpening(hr, detail.getByRole('button', { name: 'Assign investigator' }), /Assign investigator/);
    const assign = hr.getByRole('dialog', { name: /Assign investigator/ });
    await choose(hr, assign, 'Investigator', new RegExp(escapeRe(managerName)));
    await assign.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect.poll(async () => ((await ws.a.api('hr', 'GET', `/api/work-incidents/${id}`)) as { status: string }).status, { timeout: 30_000 }).toBe('INVESTIGATING');

    const mgr = await ws.a.open('manager', '/work/incidents');
    const mrow = mgr.getByRole('row').filter({ hasText: TITLE });
    await expect(mrow).toBeVisible({ timeout: 60_000 });
    await clickOpening(mgr, mrow.getByRole('button', { name: /Open report/ }), new RegExp(TITLE));
    await clickOpening(mgr, mgr.getByRole('dialog').getByRole('button', { name: 'Record findings' }), /Investigation/);
    const form = mgr.getByRole('dialog', { name: /Investigation/ });
    await field(form, 'Findings').fill('The interlock was jumpered to speed up changeovers.');
    await field(form, 'Root cause').fill('The changeover takes 40 minutes without the bypass.');
    await choose(mgr, form, 'Who could control the cause', 'Management or process');
    await form.getByRole('button', { name: 'Save findings' }).click();
    await expect.poll(async () => ((await ws.a.api('manager', 'GET', `/api/work-incidents/${id}`)) as { rootCauseClass: string | null }).rootCauseClass, { timeout: 30_000 }).toBe('MANAGEMENT');

    await clickOpening(mgr, mgr.getByRole('dialog').getByRole('button', { name: 'Raise action' }), /Raise a corrective/);
    const act = mgr.getByRole('dialog', { name: /Raise a corrective/ });
    await field(act, 'Action').fill(ACTION);
    // The owner is the reporting employee, who completes it from their own list.
    const ownerName = ((await ws.a.api('hr', 'GET', `/api/employees/${ws.a.employeeIds.employee}`)) as { fullName?: string }).fullName ?? '';
    await choose(mgr, act, 'Owner', new RegExp(escapeRe(ownerName)));
    await field(act, 'Due').fill(ymd(7));
    await act.getByRole('button', { name: 'Raise action' }).click();
    await expect.poll(async () => ((await ws.a.api('manager', 'GET', `/api/work-incidents/${id}`)) as { actionCount: number }).actionCount, { timeout: 30_000 }).toBe(1);
  });

  test('the owner completes their action; hr verifies, closes it and closes the incident; nobody verifies their own', async () => {
    test.setTimeout(420_000);
    const id = await incidentId();
    const emp = await ws.a.open('employee', '/work/incidents');
    await emp.getByRole('radio', { name: 'Actions' }).click();
    const arow = emp.getByRole('row').filter({ hasText: ACTION });
    await expect(arow).toBeVisible({ timeout: 60_000 });
    await clickOpening(emp, arow.getByRole('button', { name: /Complete action/ }), /Mark complete/);
    const done = emp.getByRole('dialog', { name: /Mark complete/ });
    await field(done, 'What was done').fill('Interlock refitted and tested on three cycles.');
    await done.getByRole('button', { name: 'Mark complete' }).click();
    await expect(emp.getByRole('row').filter({ hasText: ACTION }).getByText('Awaiting verification')).toBeVisible({ timeout: 30_000 });

    // The owner holds neither verify nor close.
    const actionId = (((await ws.a.api('hr', 'GET', `/api/work-incidents/${id}`)) as { actions: Array<{ id: string }> }).actions[0]).id;
    expect((await ws.a.raw('employee', 'POST', `/api/work-incidents/${id}/actions/${actionId}/verify`, { note: 'I verified my own work' })).status).toBe(403);

    const hr = await ws.a.open('hr', '/work/incidents');
    const row = hr.getByRole('row').filter({ hasText: TITLE });
    await clickOpening(hr, row.getByRole('button', { name: /Open report/ }), new RegExp(TITLE));
    await clickOpening(hr, hr.getByRole('dialog').getByRole('button', { name: `Verify: ${ACTION}` }), /Verify/);
    await field(hr.getByRole('dialog', { name: /Verify/ }), 'Verification note').fill('Tested the interlock on site.');
    await hr.getByRole('dialog', { name: /Verify/ }).getByRole('button', { name: 'Verify', exact: true }).click();
    await clickOpening(hr, hr.getByRole('dialog').getByRole('button', { name: `Close action: ${ACTION}` }), /Close action/);
    await field(hr.getByRole('dialog', { name: /Close action/ }), 'Evidence').fill('Inspection record IR-114 attached.');
    await hr.getByRole('dialog', { name: /Close action/ }).getByRole('button', { name: 'Close action', exact: true }).click();
    await clickOpening(hr, hr.getByRole('dialog').getByRole('button', { name: 'Close incident' }), /Close incident/);
    const close = hr.getByRole('dialog', { name: /Close incident/ });
    await field(close, 'How it was resolved').fill('Interlock restored, changeover sheet reissued.');
    await close.getByRole('button', { name: 'Close incident' }).click();
    await expect.poll(async () => ((await ws.a.api('hr', 'GET', `/api/work-incidents/${id}`)) as { status: string }).status, { timeout: 30_000 }).toBe('CLOSED');
    const after = (await ws.a.api('hr', 'GET', `/api/work-incidents/${id}`)) as { actions: Array<{ status: string }> };
    expect(after.actions.map((a) => a.status)).toEqual(['CLOSED']);
    // Immutable after closure.
    expect((await ws.a.raw('manager', 'PATCH', `/api/work-incidents/${id}/investigation`, { findings: 'rewriting history' })).status).toBe(409);
  });

  test('widths, axe (twice in a row) and keyboard hold for the reporter and the manager', async () => {
    test.setTimeout(420_000);
    for (const role of ['employee', 'hr'] as const) {
      const page = await ws.a.open(role, '/work/incidents');
      const heading = page.getByRole('heading', { name: 'Incidents', level: 2 });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `incidents (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
    }
    const emp = await ws.a.open('employee', '/work/incidents');
    const opener = emp.getByRole('button', { name: 'Report an incident', exact: true }).first();
    await expect(opener).toBeVisible({ timeout: 60_000 });
    await opener.focus();
    await emp.keyboard.press('Enter');
    const dialog = await dialogOf(emp, /Report an incident/);
    for (let i = 0; i < 8; i += 1) {
      await emp.keyboard.press('Tab');
      expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await emp.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
