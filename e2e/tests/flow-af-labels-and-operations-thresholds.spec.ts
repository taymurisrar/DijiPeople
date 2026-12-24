import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, newTenantTarget, WEB } from '../fixtures/work-hardening';
import { guiDatabaseUrl, withGuiDb } from '../fixtures/work-database';

/**
 * Flow AF - names instead of identifiers (WP-22.S1 ITEM-0261) and the operations
 * alert thresholds screen (WP-18.S2), driven through apps/web as signed-in roles.
 *
 *   1  DLP        - the review shows the employee's name and code, never the uuid
 *   2  THRESHOLDS - an administrator edits a threshold, is refused out of range,
 *                   saves, reloads to the stored value, and resets to the default;
 *                   an employee is refused the screen
 *   3  AXE        - both screens at 390 / 768 / 1280 px, audited twice in a row,
 *                   no sideways scroll, no console or page errors
 *
 * REPEATABILITY: the DLP rows are tagged with this run and removed in afterAll,
 * and the threshold is reset to its default at the end of the journey.
 */
const SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const OVERTIME_LABEL = /^Sustained overtime \(/;
const WIDTHS = [390, 768, 1280] as const;

let ws: Workspace;
let employeeId = '';
let employeeLabel = '';
let tenantId = '';
const alertIds: string[] = [];
const captureIds: string[] = [];

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/Failed to load resource|net::ERR_ABORTED|429/.test(text)) return;
    problems.push(`console.error: ${text.slice(0, 300)}`);
  });
  return problems;
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  await expect(page.locator('main, [role="main"]').first()).toBeVisible({ timeout: 60_000 });
}

test.describe('Flow AF - labels and operations thresholds', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!SLUG, 'E2E_TENANT_SLUG is unset');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`)
      .then((r) => r.status < 500)
      .catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    ws = new Workspace(WEB, newTenantTarget(SLUG));
    await ws.signIn(browser, ['admin', 'employee']);
    employeeId = ws.employeeIds.employee;

    await withGuiDb(async (db) => {
      const row = (
        await db.query(
          'select e."tenantId", e."firstName", e."lastName", e."employeeCode" from "Employee" e where e.id = $1',
          [employeeId],
        )
      ).rows[0];
      tenantId = row.tenantId;
      employeeLabel = `${row.firstName} ${row.lastName} (${row.employeeCode})`;
      const alert = await db.query(
        `insert into "DlpAlert" (id, "tenantId", "employeeId", "ruleId", "occurredAt", status, "updatedAt")
         values ($1, $2, $3, $4, now(), 'OPEN', now()) returning id`,
        [randomUUID(), tenantId, employeeId, randomUUID()],
      );
      alertIds.push(alert.rows[0].id);
      const capture = await db.query(
        `insert into "ClipboardCaptureEvent"
           (id, "tenantId", "employeeId", "userId", "sessionId", "deviceId", "occurredAt", "contentBytes", "contentSha256", "agentVersion", "dedupeKey")
         values ($1, $2, $3, $4, $5, $6, now(), 1, 'x', '1', $7) returning id`,
        [randomUUID(), tenantId, employeeId, randomUUID(), randomUUID(), randomUUID(), randomUUID()],
      );
      captureIds.push(capture.rows[0].id);
    });
  });

  test.afterAll(async () => {
    if (HAVE_DB) {
      await withGuiDb(async (db) => {
        await db.query('delete from "DlpAlert" where id = any($1)', [alertIds]);
        await db.query('delete from "ClipboardCaptureEvent" where id = any($1)', [captureIds]);
      }).catch((error) => console.error(`cleanup failed: ${String(error)}`));
    }
    await ws?.close();
  });

  test.afterEach(async () => {
    await ws?.releaseAll();
  });

  test('1 - the DLP review names the employee and never prints the id', async () => {
    const page = await ws.open('admin', '/dlp-review');
    const problems = watchConsole(page);
    await settle(page);
    await expect(page.getByText(employeeLabel).first()).toBeVisible({ timeout: 60_000 });
    const text = (await page.locator('main').innerText()) ?? '';
    expect(text).not.toContain(employeeId);
    expect(text).not.toMatch(/Employee [0-9a-f]{8}-[0-9a-f]{4}/);
    expect(problems).toEqual([]);
  });

  test('2 - an administrator edits, is refused out of range, saves, reloads and resets', async () => {
    test.setTimeout(300_000);
    const page = await ws.open('admin', '/settings/operations-alerts');
    const problems = watchConsole(page);
    await settle(page);
    const field = page.getByLabel(OVERTIME_LABEL);
    const save = page.getByRole('button', { name: 'Save thresholds' });
    const reset = page.getByRole('button', { name: /Reset Sustained overtime to default/ });

    try {
      await field.fill('0');
      await expect(page.getByText('Must be from 1 to 100.')).toBeVisible();
      await expect(save).toBeDisabled();

      await field.fill('15');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
      await expect(reset).toBeEnabled();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      await expect(page.getByLabel(OVERTIME_LABEL)).toHaveValue('15');
      await expect(page.getByText('Default 10').first()).toBeVisible();

      await reset.click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
      await expect(page.getByLabel(OVERTIME_LABEL)).toHaveValue('10');
      await expect(reset).toBeDisabled();
    } finally {
      // Leave the tenant on the defaults whatever happened above.
      await ws.raw('admin', 'PATCH', '/api/tenant-settings/system', {
        updates: [{ category: 'system', key: 'workOpsOvertimePercent', value: 10 }],
      });
    }
    expect(problems).toEqual([]);
  });

  test('2b - an employee is not given the screen', async () => {
    const page = await ws.open('employee', '/settings/operations-alerts');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByLabel(OVERTIME_LABEL)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save thresholds' })).toHaveCount(0);
  });

  for (const screen of [
    { name: 'operations alerts settings', path: '/settings/operations-alerts' },
    { name: 'dlp review', path: '/dlp-review' },
  ]) {
    test(`3 - axe, layout and console on ${screen.name}, twice, at 390 / 768 / 1280`, async () => {
      test.setTimeout(600_000);
      const page = await ws.contexts.admin.newPage();
      ws.pages.add(page);
      const problems = watchConsole(page);
      const failures: string[] = [];
      for (const run of [1, 2]) {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.goto(`${WEB}${screen.path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
          await settle(page);
          const serious = blocking(await auditPage(page));
          if (serious.length) failures.push(`run ${run} @${width}: ${describeViolations(serious)}`);
          if (await scrollsSideways(page)) failures.push(`run ${run} scrolls sideways at ${width}px`);
        }
      }
      expect(failures, failures.join('\n')).toEqual([]);
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
});
