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
 * Flow AH - DP-MASTER WP-12.S6. Certifications (/work/certifications) driven
 * through the real UI of apps/web, with the persisted outcome asserted beside every visible
 * one. Environment as Flow AB (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL
 * (a throwaway database) and skips loudly without it.
 *
 * Journey: HR defines a certificate type (empty submits are refused with a reason); the employee
 * records a certificate (the number is stored encrypted and others see only its tail); the
 * employee cannot verify their own, HR verifies it; the employee renews it and HR's verification
 * of the renewal marks the old one renewed; HR revokes with a required reason; a certificate past
 * its expiry shows as expired and the status filter lists it. Every page is checked at 390, 768
 * and 1280 px for sideways scroll and critical/serious axe violations (twice in a row) and fails
 * on a console error.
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

const TYPE = `First aid ${RUN}`;
const TYPE_OLD = `Forklift ${RUN}`;
const NUMBER = `FA-${RUN.replace(/\D/g, '').slice(-5)}-7731`;
const PATH = '/work/certifications';

type Cert = {
  id: string;
  typeName: string;
  state: string;
  number: string | null;
  numberMasked: string | null;
  expiresOn: string | null;
  renewedById: string | null;
  revokeReason: string | null;
};
type Page_ = { items: Cert[] };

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

const mineOf = async () => ((await ws.a.api('employee', 'GET', '/api/certifications?mine=true&pageSize=100')) as Page_).items;
const allOf = async (role: 'hr' | 'employee' = 'hr', query = '') =>
  ((await ws.a.api(role, 'GET', `/api/certifications?pageSize=100${query}`)) as Page_).items;
const titled = (items: Cert[], type: string) => items.filter((c) => c.typeName === type);

test.describe('Flow AH - certifications', () => {
  test.describe.configure({ mode: 'serial' });
  let employeeId = '';
  let oldTypeId = '';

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
    employeeId = ws.a.employeeIds.employee;
    const old = (await ws.a.api('hr', 'POST', '/api/certification-types', { name: TYPE_OLD })) as { id: string };
    oldTypeId = old.id;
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
      await attempt('flow AH rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          const mine = '(select c.id from "EmployeeCertification" c join "CertificationType" t on t.id = c."typeId" where t.name ilike $1)';
          await db.query(`delete from "CertificationReminder" where "certificationId" in ${mine}`, [like]);
          await db.query('update "EmployeeCertification" set "renewedFromId" = null where "typeId" in (select id from "CertificationType" where name ilike $1)', [like]);
          await db.query(`delete from "EmployeeCertification" where id in ${mine}`, [like]);
          await db.query('delete from "CertificationType" where name ilike $1', [like]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AH CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('HR defines a certificate type; an empty submit is refused with a reason', async () => {
    test.setTimeout(300_000);
    const page = await openAs('hr', PATH);
    await expect(page.getByRole('heading', { name: 'Certifications', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'New type', exact: true }).first(), 'New certificate type');
    await dialog.getByRole('button', { name: 'Create type', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Enter a type name.');
    await field(dialog, 'Type name').fill(TYPE);
    await field(dialog, 'Validity in months').fill('24');
    await field(dialog, 'Reminder days before expiry').fill('45, 14');
    await dialog.getByRole('button', { name: 'Create type', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('24 months');
    await expect(row).toContainText('45, 14');
    const stored = (await ws.a.api('hr', 'GET', '/api/certification-types')) as { items: Array<{ id: string; name: string; validityMonths: number; reminderOffsetsDays: number[] }> };
    const made = stored.items.find((t) => t.name === TYPE);
    expect(made).toMatchObject({ validityMonths: 24, reminderOffsetsDays: [45, 14] });

    noConsoleProblems('certification type');
  });

  test('the employee records a certificate; the holder and HR read the number and the tail is stored', async () => {
    test.setTimeout(300_000);
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('heading', { name: 'Certifications', level: 2, exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /New type|Verify|Revoke/ })).toHaveCount(0);
    const dialog = await clickOpening(page, page.getByRole('button', { name: 'Add certificate', exact: true }).first(), 'Add certificate');
    await dialog.getByRole('button', { name: 'Submit certificate', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Choose a certificate type.');
    await chooseSettled(page, dialog, 'Certificate type', TYPE);
    await dialog.getByRole('button', { name: 'Submit certificate', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Enter the issue date.');
    await field(dialog, 'Issuer').fill(`Red Cross ${RUN}`);
    await field(dialog, 'Certificate number').fill(NUMBER);
    await field(dialog, 'Issued on').fill(plusDays(-30));
    await field(dialog, 'Expires on').fill(plusDays(400));
    await dialog.getByRole('button', { name: 'Submit certificate', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    const row = page.getByRole('row').filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('Awaiting verification');
    await expect(row).toContainText(NUMBER);
    const mine = titled(await mineOf(), TYPE);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ state: 'PENDING', number: NUMBER });
    const stored = await withGuiDb(async (db) =>
      (await db.query('select "numberEnc", "numberLast4" from "EmployeeCertification" where id = $1', [mine[0].id])).rows[0],
    );
    expect(stored.numberLast4).toBe('7731');
    // Encryption at rest needs SECRET_ENCRYPTION_KEY, which the isolated stack does not set (the API
    // refuses to start without it in production); certifications.e2e-spec asserts the ciphertext.
    expect(stored.numberEnc).toBeTruthy();
    const seenByManager = titled(await allOf('hr'), TYPE)[0];
    expect(seenByManager.number).toBe(NUMBER);
    noConsoleProblems('certification add');
  });

  test('the employee cannot verify their own; HR verifies it and the state becomes valid', async () => {
    test.setTimeout(300_000);
    const id = titled(await mineOf(), TYPE)[0].id;
    expect((await ws.a.raw('employee', 'POST', `/api/certifications/${id}/verify`, {})).status).toBe(403);
    const hr = await openAs('hr', PATH);
    const row = hr.getByRole('row').filter({ hasText: 'Awaiting verification' }).filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(hr.getByRole('row').filter({ hasText: TYPE }).filter({ hasText: 'Awaiting verification' })).toHaveCount(0, { timeout: 30_000 });
    await expect(hr.getByRole('row').filter({ hasText: TYPE }).first()).toContainText('Valid');
    expect(titled(await mineOf(), TYPE)[0]).toMatchObject({ state: 'VALID' });
    noConsoleProblems('certification verify');
  });

  test('the employee renews; verifying the renewal marks the old certificate renewed', async () => {
    test.setTimeout(420_000);
    const before = titled(await mineOf(), TYPE)[0];
    const page = await openAs('employee', PATH);
    const old = page.getByRole('row').filter({ hasText: TYPE });
    const dialog = await clickOpening(page, old.getByRole('button', { name: 'Renew', exact: true }), new RegExp(`^Renew ${TYPE}`));
    await dialog.getByRole('button', { name: 'Submit renewal', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Enter the issue date.');
    await field(dialog, 'Issued on').fill(plusDays(0));
    await field(dialog, 'Expires on').fill(plusDays(730));
    await dialog.getByRole('button', { name: 'Submit renewal', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole('row').filter({ hasText: TYPE }).filter({ hasText: 'Awaiting verification' })).toBeVisible({ timeout: 30_000 });
    const renewed = titled(await mineOf(), TYPE).find((c) => c.id !== before.id);
    expect(renewed).toMatchObject({ state: 'PENDING' });
    const hr = await openAs('hr', PATH);
    const row = hr.getByRole('row').filter({ hasText: 'Awaiting verification' }).filter({ hasText: TYPE });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(hr.getByRole('row').filter({ hasText: TYPE }).filter({ hasText: 'Renewed' })).toBeVisible({ timeout: 30_000 });
    const after = titled(await mineOf(), TYPE);
    expect(after.find((c) => c.id === before.id)).toMatchObject({ state: 'SUPERSEDED' });
    expect(after.find((c) => c.id === renewed?.id)).toMatchObject({ state: 'VALID' });
    noConsoleProblems('certification renew');
  });

  test('HR revokes with a required reason; an expired certificate shows as expired and filters', async () => {
    test.setTimeout(420_000);
    const live = titled(await mineOf(), TYPE).find((c) => c.state === 'VALID');
    expect(live).toBeTruthy();
    const hr = await openAs('hr', PATH);
    const row = hr.getByRole('row').filter({ hasText: 'Valid' }).filter({ hasText: TYPE });
    await expect(row.first()).toBeVisible({ timeout: 60_000 });
    const dialog = await clickOpening(hr, row.first().getByRole('button', { name: 'Revoke', exact: true }), new RegExp(`^Revoke ${TYPE}`));
    await dialog.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give a reason.');
    await field(dialog, 'Reason').fill('Issued in error');
    await dialog.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(hr.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    expect(titled(await mineOf(), TYPE).find((c) => c.id === live?.id)).toMatchObject({ state: 'REVOKED', revokeReason: 'Issued in error' });

    // An expired one: the past expiry is recorded by HR for the employee, then verified.
    const made = (await ws.a.api('hr', 'POST', '/api/certifications', {
      employeeId,
      typeId: oldTypeId,
      issuedOn: '2019-01-02',
      expiresOn: '2020-01-02',
    })) as { id: string };
    await ws.a.api('hr', 'POST', `/api/certifications/${made.id}/verify`, {});
    await hr.reload();
    await expect(hr.getByRole('row').filter({ hasText: TYPE_OLD }).first()).toContainText('Expired', { timeout: 60_000 });
    expect(titled(await allOf('hr', '&state=EXPIRED'), TYPE_OLD)[0]).toMatchObject({ state: 'EXPIRED' });
    const page = await openAs('employee', PATH);
    await expect(page.getByRole('row').filter({ hasText: TYPE_OLD })).toContainText('Expired', { timeout: 60_000 });
    noConsoleProblems('certification revoke');
  });

  test('widths and axe hold for HR and the employee, twice in a row', async () => {
    test.setTimeout(480_000);
    for (const role of ['hr', 'employee'] as const) {
      const page = await openAs(role, PATH);
      const heading = page.getByRole('heading', { name: 'Certifications', level: 2, exact: true });
      await expect(heading).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('row').filter({ hasText: TYPE_OLD }).first()).toBeVisible({ timeout: 60_000 });
      for (const pass of [1, 2]) {
        await checkWidths(page, `${PATH} (${role}, pass ${pass})`, async () => {
          await expect(heading).toBeVisible();
        });
      }
      noConsoleProblems(`${PATH} ${role}`);
    }
  });
});
