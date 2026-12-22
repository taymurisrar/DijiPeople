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
 * Flow AT - DP-MASTER WP-13.S3. Policy acknowledgement campaigns and acknowledgement capture
 * (/policy-acknowledgements) driven through the real UI of apps/web, with the persisted outcome asserted
 * beside every visible one. Environment as Flow AB (docs/development/work-gui-stack.md); needs
 * E2E_DATABASE_URL (a throwaway database) and skips loudly without it.
 *
 * Journey: HR launches a request for one department (a refusal is named for an empty form, no policy,
 * no summary and no audience); the employee in that department reviews it, is refused until a name is
 * typed and the statement accepted, then acknowledges by typing; the stored row carries signer, method,
 * the policy version, the content hash and the statement, and the manager outside the department can
 * neither see nor acknowledge it. A second request is acknowledged with a drawn signature. HR sees who
 * has acknowledged and sends a reminder (a second one the same day is refused with a reason), then the
 * policy moves to a new version and HR asks again: the old request is superseded, its acknowledgement
 * stays, and the employee is asked afresh. Every page is checked at 390, 768 and 1280 px for sideways
 * scroll and critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: every record carries RUN in its name or title; afterAll removes exactly those rows and
 * puts the manager's department back.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409|429)/;

const PATH = '/policy-acknowledgements';
const POLICY_A = `Code of conduct ${RUN}`;
const POLICY_B = `Device policy ${RUN}`;
const TITLE_A = `Please acknowledge conduct ${RUN}`;
const TITLE_B = `Please acknowledge devices ${RUN}`;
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

test.describe('Flow AT - policy acknowledgements', () => {
  test.describe.configure({ mode: 'serial' });
  let employeeDepartment = '';
  let employeeDepartmentName = '';
  let managerOriginalDepartment: string | null = null;
  let tenantId = '';
  let policyAId = '';
  let policyBId = '';
  let campaignAId = '';

  const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const addPolicy = async (name: string) =>
    withGuiDb(async (db) =>
      (
        await db.query(
          `insert into "Policy" (id, "tenantId", "policyType", name, description, version, status, "effectiveFrom", "updatedAt")
           values (gen_random_uuid()::text, $1, 'LEAVE', $2, 'Be kind.', 1, 'ACTIVE', now(), now()) returning id`,
          [tenantId, name],
        )
      ).rows[0].id as string,
    );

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
    await withGuiDb(async (db) => {
      const departments = (await db.query('select id, name from "Department" order by name limit 2')).rows as Array<{ id: string; name: string }>;
      expect(departments.length, 'the tenant has two departments').toBe(2);
      const current = await db.query('select "departmentId", "tenantId" from "Employee" where id = $1', [ws.a.employeeIds.manager]);
      managerOriginalDepartment = (current.rows[0]?.departmentId as string | null) ?? null;
      tenantId = current.rows[0].tenantId as string;
      employeeDepartment = departments[0].id;
      employeeDepartmentName = departments[0].name;
      await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.employee, departments[0].id]);
      await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.manager, departments[1].id]);
    });
    policyAId = await addPolicy(POLICY_A);
    policyBId = await addPolicy(POLICY_B);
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
      await attempt('flow AT rows', () =>
        withGuiDb(async (db) => {
          await db.query('delete from "PolicyAcknowledgement" where "campaignId" in (select id from "PolicyAcknowledgementCampaign" where title ilike $1)', [`%${RUN}%`]);
          await db.query('delete from "PolicyAcknowledgementCampaign" where title ilike $1', [`%${RUN}%`]);
          await db.query('delete from "Policy" where name ilike $1', [`%${RUN}%`]);
          if (ws.a?.employeeIds?.manager) {
            await db.query('update "Employee" set "departmentId" = $2 where id = $1', [ws.a.employeeIds.manager, managerOriginalDepartment]);
          }
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AT CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  const launch = async (page: Page, title: string, policy: string) => {
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New request', exact: true }), 'New acknowledgement request');
    await field(dialog, 'Title').fill(title);
    await choose(page, dialog, 'Policy', policy);
    await field(dialog, 'Summary').fill('Please read the policy and acknowledge it.');
    await dialog.getByRole('checkbox', { name: 'Everyone' }).uncheck();
    await dialog.getByRole('checkbox', { name: employeeDepartmentName, exact: true }).check();
    await dialog.getByRole('button', { name: 'Send request', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, title)).toBeVisible({ timeout: 30_000 });
  };

  test('HR launches a request for one department, with a reason for every refusal', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Policy acknowledgements', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New request', exact: true }), 'New acknowledgement request');
    const send = dialog.getByRole('button', { name: 'Send request', exact: true });
    await send.click();
    await expect(dialog.getByRole('alert')).toContainText('Give the request a title.');
    await field(dialog, 'Title').fill(TITLE_A);
    await send.click();
    await expect(dialog.getByRole('alert')).toContainText('Choose the policy.');
    await choose(page, dialog, 'Policy', POLICY_A);
    await send.click();
    await expect(dialog.getByRole('alert')).toContainText('Write what people are agreeing to read.');
    await field(dialog, 'Summary').fill('Please read the code of conduct and acknowledge it.');
    await dialog.getByRole('checkbox', { name: 'Everyone' }).uncheck();
    await send.click();
    await expect(dialog.getByRole('alert')).toContainText('Choose who this reaches.');
    await dialog.getByRole('checkbox', { name: employeeDepartmentName, exact: true }).check();
    await send.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(page, TITLE_A)).toContainText('Open');
    const stored = await withGuiDb(async (db) =>
      (await db.query('select id, status, "policyVersion", "contentHash", "policyId" from "PolicyAcknowledgementCampaign" where title = $1', [TITLE_A])).rows[0] as {
        id: string;
        status: string;
        policyVersion: number;
        contentHash: string;
        policyId: string;
      },
    );
    expect(stored).toMatchObject({ status: 'ACTIVE', policyVersion: 1, policyId: policyAId });
    expect(stored.contentHash).toMatch(/^[0-9a-f]{64}$/);
    campaignAId = stored.id;
    const audience = await withGuiDb(async (db) =>
      (await db.query('select type, "targetId" from "PolicyCampaignAudience" where "campaignId" = $1', [campaignAId])).rows as Array<{ type: string; targetId: string }>,
    );
    expect(audience).toEqual([{ type: 'DEPARTMENT', targetId: employeeDepartment }]);
    const refused = await ws.a.raw('employee', 'POST', '/api/policy-acknowledgements/campaigns', { title: `Nope ${RUN}`, policyId: policyAId, summary: 'x', audiences: [{ type: 'ALL' }] });
    expect(refused.status).toBe(403);
    noConsoleProblems('launch');
  });

  test('the addressed employee acknowledges by typing, and the manager outside the department cannot', async () => {
    test.setTimeout(300_000);
    const employee = await openAs('employee', PATH);
    await expect(row(employee, TITLE_A).filter({ hasText: 'To acknowledge' })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(employee, row(employee, TITLE_A).getByRole('button', { name: 'Review', exact: true }), TITLE_A);
    await expect(dialog).toContainText('I have read and understood this policy.');
    await expect(dialog).toContainText('placeholder pending legal review');
    const submit = dialog.getByRole('button', { name: 'Acknowledge', exact: true });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('Type your full name.');
    await field(dialog, 'Full name').fill('Eve Employee');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('Accept the statement to continue.');
    await dialog.getByRole('checkbox', { name: 'I have read and understood this policy.' }).check();
    await submit.click();
    await expect(dialog).toContainText('Acknowledged by Eve Employee');
    await employee.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(row(employee, TITLE_A).filter({ hasText: 'Acknowledged' })).toBeVisible({ timeout: 30_000 });
    const ack = await withGuiDb(async (db) =>
      (await db.query('select "signerName", method, "policyVersion", "contentHash", statement, "signatureImage", "acknowledgedAt" from "PolicyAcknowledgement" where "campaignId" = $1', [campaignAId])).rows as Array<Record<string, unknown>>,
    );
    expect(ack).toHaveLength(1);
    expect(ack[0]).toMatchObject({ signerName: 'Eve Employee', method: 'TYPED', policyVersion: 1, statement: 'I have read and understood this policy.', signatureImage: null });
    const campaign = await withGuiDb(async (db) => (await db.query('select "contentHash" from "PolicyAcknowledgementCampaign" where id = $1', [campaignAId])).rows[0].contentHash as string);
    expect(ack[0].contentHash).toBe(campaign);
    await ws.a.release(employee);

    const manager = await openAs('manager', PATH);
    await expect(manager.getByRole('heading', { name: 'Policy acknowledgements', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(row(manager, TITLE_A)).toHaveCount(0);
    const byId = await ws.a.raw('manager', 'GET', `/api/policy-acknowledgements/mine/${campaignAId}`);
    expect(byId.status).toBe(404);
    const forged = await ws.a.raw('manager', 'POST', `/api/policy-acknowledgements/mine/${campaignAId}/acknowledge`, { method: 'TYPED', signerName: 'Mary Manager', statementAccepted: true });
    expect(forged.status).toBe(404);
    const rows = await withGuiDb(async (db) => (await db.query('select count(*)::int as n from "PolicyAcknowledgement" where "campaignId" = $1', [campaignAId])).rows[0].n as number);
    expect(rows).toBe(1);
    noConsoleProblems('acknowledge');
  });

  test('a second request is acknowledged with a drawn signature', async () => {
    test.setTimeout(300_000);
    const hr = await openAs('hr', PATH);
    await expect(hr.getByRole('heading', { name: 'Policy acknowledgements', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await launch(hr, TITLE_B, POLICY_B);
    await ws.a.release(hr);
    const employee = await openAs('employee', PATH);
    const dialog = await clickOpening(employee, row(employee, TITLE_B).getByRole('button', { name: 'Review', exact: true }), TITLE_B);
    await choose(employee, dialog, 'How do you want to sign', 'Draw my signature');
    await field(dialog, 'Full name').fill('Eve Employee');
    await dialog.getByRole('checkbox', { name: 'I have read and understood this policy.' }).check();
    await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Draw your signature in the box.');
    const box = await dialog.getByLabel('Signature box').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await employee.mouse.move(box.x + 20, box.y + 40);
      await employee.mouse.down();
      await employee.mouse.move(box.x + 80, box.y + 90, { steps: 8 });
      await employee.mouse.move(box.x + 140, box.y + 40, { steps: 8 });
      await employee.mouse.up();
    }
    await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(dialog).toContainText('Acknowledged by Eve Employee');
    const stored = await withGuiDb(async (db) =>
      (await db.query('select method, "signatureImage" from "PolicyAcknowledgement" a join "PolicyAcknowledgementCampaign" c on c.id = a."campaignId" where c.title = $1', [TITLE_B])).rows[0] as { method: string; signatureImage: string },
    );
    expect(stored.method).toBe('DRAWN');
    expect(stored.signatureImage.startsWith('data:image/png;base64,')).toBe(true);
    noConsoleProblems('drawn');
  });

  test('HR sees who has acknowledged, reminds at most once a day, and asks again for a new version', async () => {
    test.setTimeout(420_000);
    const hr = await openAs('hr', PATH);
    await expect(row(hr, TITLE_A)).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(hr, row(hr, TITLE_A).getByRole('button', { name: 'Who has acknowledged', exact: true }), /^Who has acknowledged/);
    await expect(dialog).toContainText(/1 of \d+ have acknowledged version 1\./);
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await row(hr, TITLE_A).getByRole('button', { name: 'Send reminder', exact: true }).click();
    await expect.poll(async () => withGuiDb(async (db) => (await db.query('select "reminderCount" as n from "PolicyAcknowledgementCampaign" where id = $1', [campaignAId])).rows[0].n as number), { timeout: 30_000 }).toBe(1);
    await row(hr, TITLE_A).getByRole('button', { name: 'Send reminder', exact: true }).click();
    await expect(hr.getByRole('alert').filter({ hasText: /\S/ }).first()).toContainText(/already sent|too soon|last day/i, { timeout: 30_000 });
    const count = await withGuiDb(async (db) => (await db.query('select "reminderCount" as n from "PolicyAcknowledgementCampaign" where id = $1', [campaignAId])).rows[0].n as number);
    expect(count).toBe(1);

    await withGuiDb(async (db) => db.query(`update "Policy" set version = 2, description = 'Be kind and honest.' where id = $1`, [policyAId]));
    await hr.reload({ waitUntil: 'domcontentloaded' });
    const again = await clickOpening(hr, row(hr, TITLE_A).filter({ hasText: 'Open' }).getByRole('button', { name: 'Who has acknowledged', exact: true }), /^Who has acknowledged/);
    await again.getByRole('button', { name: 'Ask again for the new version', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(row(hr, TITLE_A).filter({ hasText: 'Replaced by a newer version' })).toBeVisible({ timeout: 30_000 });
    const rows = await withGuiDb(async (db) =>
      (await db.query('select status, "policyVersion", "previousCampaignId" from "PolicyAcknowledgementCampaign" where title = $1 order by "launchedAt"', [TITLE_A])).rows as Array<{ status: string; policyVersion: number; previousCampaignId: string | null }>,
    );
    expect(rows.map((r) => [r.status, r.policyVersion])).toEqual([['SUPERSEDED', 1], ['ACTIVE', 2]]);
    expect(rows[1].previousCampaignId).toBe(campaignAId);
    const kept = await withGuiDb(async (db) => (await db.query('select count(*)::int as n from "PolicyAcknowledgement" where "campaignId" = $1', [campaignAId])).rows[0].n as number);
    expect(kept).toBe(1);
    await ws.a.release(hr);

    const employee = await openAs('employee', PATH);
    await expect(row(employee, TITLE_A).filter({ hasText: 'To acknowledge' })).toBeVisible({ timeout: 60_000 });
    await expect(row(employee, TITLE_A).filter({ hasText: 'version 2' })).toBeVisible();
    noConsoleProblems('new version');
  });

  test('widths and axe hold for the employee, HR and admin, twice in a row', async () => {
    test.setTimeout(600_000);
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Policy acknowledgements', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      if (role !== 'admin') await expect(row(page, TITLE_A).first()).toBeVisible({ timeout: 60_000 });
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
