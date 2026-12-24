import { expect, test, type Page } from '@playwright/test';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import { guiDatabaseUrl, withGuiDb } from '../fixtures/work-database';

/**
 * Flow AQ - tenant locale and timezone completeness (DP-MASTER WP-22.S5).
 *
 * The tenant is given settings that disagree on purpose, so a screen that picks
 * the wrong source, or falls back to a hard-coded en-US, cannot pass by luck:
 *
 *   organization.timezone   Pacific/Auckland      system.defaultTimezone  UTC
 *   organization.dateFormat dd/MM/yyyy            system.dateFormat       MM/dd/yyyy
 *   system.locale           de-DE                 system.timeFormat       24h
 *
 *   AQ1  API    - the resolver answers organisation first (the order the web follows)
 *   AQ2  SERVER - attendance daily defaults "today" to the Auckland date, not UTC
 *   AQ3  PAINT  - a date in a client table is identical in the server HTML and after
 *                 the resolved-context fetch lands (no flip, no hydration error)
 *   AQ4  EDITOR - the monthly timesheet words months and weeks in the tenant locale
 *   AQ5  PAYROLL- the payroll preview formats totals with the tenant number format
 *   AQ6  FORM   - a manual attendance form defaults its date to the tenant's today
 *   AQ7  A11Y   - no blocking axe violation and no sideways scroll at 390, 768, 1280
 *
 * REPEATABILITY: settings, the touched role row and the payroll rows are put back
 * (or removed) in afterAll through the guarded DB fixture.
 */
const SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const ZONE = 'Pacific/Auckland';
const WIDTHS = [390, 768, 1280] as const;

let ws: Workspace;
const hydrationProblems: string[] = [];
let touchedEmployee: { id: string; hireDate: Date | null; code: string } | null = null;
let payrollRunId = '';
let settingsBackup: Array<{ category: string; key: string; value: unknown | undefined }> = [];

const SETTINGS: Array<[string, string, string]> = [
  ['organization', 'timezone', ZONE],
  ['organization', 'dateFormat', 'dd/MM/yyyy'],
  ['system', 'defaultTimezone', 'UTC'],
  ['system', 'dateFormat', 'MM/dd/yyyy'],
  ['system', 'locale', 'de-DE'],
  ['system', 'timeFormat', '24h'],
];

function zoneToday(zone: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

function watch(page: Page) {
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && /hydrat|did not match|#418|#423/i.test(text)) {
      hydrationProblems.push(`${page.url()} :: ${text.slice(0, 200)}`);
    }
  });
  page.on('pageerror', (error) => {
    if (/hydrat|#418|#423/i.test(error.message)) hydrationProblems.push(`${page.url()} :: ${error.message}`);
  });
}

async function openPage(role: 'admin' | 'employee', path: string): Promise<Page> {
  // A route's first compile in next dev can abort the navigation that triggered it.
  for (let attempt = 1; ; attempt += 1) {
    try {
      const page = await ws.open(role, path);
      watch(page);
      return page;
    } catch (error) {
      if (attempt >= 4 || !/ERR_ABORTED|detached|Timeout/.test(String(error))) throw error;
    }
  }
}

/** The HTML the server sent for a route, fetched with the page's own session. */
async function serverHtml(page: Page, path: string): Promise<string> {
  return page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: 'include', headers: { Accept: 'text/html' } });
    return response.text();
  }, path);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  // The provider refreshes the resolved context from an effect; give it room to land.
  await page.waitForTimeout(3_000);
}

test.describe('Flow AQ - tenant locale and timezone', () => {
  // next dev compiles a route on first use, which can take minutes on a busy machine.
  test.describe.configure({ mode: 'serial', timeout: 480_000 });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset (a throwaway _gui/_e2e database is required)');
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!SLUG, 'E2E_TENANT_SLUG is unset');

    await withGuiDb(async (db) => {
      const tenant = (await db.query('select id from "Tenant" where slug = $1', [SLUG])).rows[0].id as string;
      const existing = await db.query(
        `select category, key, value from "TenantSetting" where "tenantId" = $1 and (category, key) in (${SETTINGS.map((_, i) => `($${i * 2 + 2}, $${i * 2 + 3})`).join(',')})`,
        [tenant, ...SETTINGS.flatMap(([c, k]) => [c, k])],
      );
      settingsBackup = SETTINGS.map(([category, key]) => {
        const row = existing.rows.find((r) => r.category === category && r.key === key);
        return { category, key, value: row ? row.value : undefined };
      });
      for (const [category, key, value] of SETTINGS) {
        await db.query(
          `insert into "TenantSetting" (id, "tenantId", category, key, value, "updatedAt")
           values (gen_random_uuid()::text, $1, $2, $3, $4::jsonb, now())
           on conflict ("tenantId", category, key) do update set value = excluded.value, "updatedAt" = now()`,
          [tenant, category, key, JSON.stringify(value)],
        );
      }

      // One employee hired on 4 March 2026: "04/03/2026" day first, "03/04/2026" if the
      // wrong format wins. Date-only, so the zone cannot move it (AQ2/AQ4/AQ6 cover zones).
      const employee = (
        await db.query(
          `select id, "employeeCode" as code, "hireDate" from "Employee" where "tenantId" = $1 and "isDeleted" = false order by ("employeeCode" = 'DP-1003') desc, "employeeCode" limit 1`,
          [tenant],
        )
      ).rows[0];
      touchedEmployee = { id: employee.id, code: employee.code, hireDate: employee.hireDate };
      await db.query(`update "Employee" set "hireDate" = '2026-03-04T00:00:00Z' where id = $1`, [employee.id]);

      const calendar = (
        await db.query(
          `insert into "PayrollCalendar" (id, "tenantId", name, frequency, "currencyCode", "updatedAt")
           values (gen_random_uuid()::text, $1, $2, 'MONTHLY', 'USD', now()) returning id`,
          [tenant, `AQ calendar ${RUN}`],
        )
      ).rows[0].id as string;
      const period = (
        await db.query(
          `insert into "PayrollPeriod" (id, "tenantId", "payrollCalendarId", name, "periodStart", "periodEnd", "updatedAt")
           values (gen_random_uuid()::text, $1, $2, $3, '2026-01-01', '2026-01-31', now()) returning id`,
          [tenant, calendar, `AQ period ${RUN}`],
        )
      ).rows[0].id as string;
      payrollRunId = (
        await db.query(
          `insert into "PayrollRun" (id, "tenantId", "payrollPeriodId", "updatedAt")
           values (gen_random_uuid()::text, $1, $2, now()) returning id`,
          [tenant, period],
        )
      ).rows[0].id as string;
      const runEmployee = (
        await db.query(
          `insert into "PayrollRunEmployee" (id, "tenantId", "payrollRunId", "employeeId", "currencyCode", "netPay", "updatedAt")
           values (gen_random_uuid()::text, $1, $2, $3, 'USD', 1234.5, now()) returning id`,
          [tenant, payrollRunId, employee.id],
        )
      ).rows[0].id as string;
      await db.query(
        `insert into "PayrollRunLineItem" (id, "tenantId", "payrollRunEmployeeId", category, label, amount, "currencyCode", "updatedAt")
         values (gen_random_uuid()::text, $1, $2, 'EARNING', 'Base salary', 1234.5, 'USD', now())`,
        [tenant, runEmployee],
      );
    });

    ws = new Workspace(WEB, newTenantTarget(SLUG));
    await ws.signIn(browser, ['admin', 'employee']);
  });

  test.afterAll(async () => {
    if (!HAVE_DB || !SLUG) return;
    await ws?.close().catch(() => undefined);
    await withGuiDb(async (db) => {
      const tenant = (await db.query('select id from "Tenant" where slug = $1', [SLUG])).rows[0]?.id as string | undefined;
      if (!tenant) return;
      for (const { category, key, value } of settingsBackup) {
        if (value === undefined) {
          await db.query('delete from "TenantSetting" where "tenantId" = $1 and category = $2 and key = $3', [tenant, category, key]);
        } else {
          await db.query(
            'update "TenantSetting" set value = $4::jsonb where "tenantId" = $1 and category = $2 and key = $3',
            [tenant, category, key, JSON.stringify(value)],
          );
        }
      }
      if (touchedEmployee) await db.query('update "Employee" set "hireDate" = $2 where id = $1', [touchedEmployee.id, touchedEmployee.hireDate]);
      if (payrollRunId) {
        const run = (await db.query('select "payrollPeriodId" as p from "PayrollRun" where id = $1', [payrollRunId])).rows[0];
        await db.query('delete from "PayrollRunLineItem" where "payrollRunEmployeeId" in (select id from "PayrollRunEmployee" where "payrollRunId" = $1)', [payrollRunId]);
        await db.query('delete from "PayrollRunEmployee" where "payrollRunId" = $1', [payrollRunId]);
        await db.query('delete from "PayrollRun" where id = $1', [payrollRunId]);
        if (run) {
          const period = (await db.query('select "payrollCalendarId" as c from "PayrollPeriod" where id = $1', [run.p])).rows[0];
          await db.query('delete from "PayrollPeriod" where id = $1', [run.p]);
          if (period) await db.query('delete from "PayrollCalendar" where id = $1', [period.c]);
        }
      }
    });
  });

  test('AQ1 the API resolves the organisation zone and date format first', async () => {
    const context = await ws.api('admin', 'GET', '/api/settings/resolved-context');
    expect(context.timezone).toBe(ZONE);
    expect(context.dateFormat).toBe('dd/MM/yyyy');
    expect(context.locale).toBe('de-DE');
    const resolved = await ws.api('admin', 'GET', '/api/tenant-settings/resolved');
    expect(resolved.organization.timezone).toBe(ZONE);
    expect(resolved.system.defaultTimezone).toBe('UTC');
  });

  test('AQ2 attendance daily defaults today to the tenant zone, on the server', async () => {
    const page = await openPage('admin', '/attendance/daily');
    const html = await serverHtml(page, '/attendance/daily');
    const expected = zoneToday(ZONE);
    expect(html, 'the server-rendered range ends on the tenant\'s today').toMatch(new RegExp(`to ${expected}`));
    await settle(page);
    await expect(page.getByText(new RegExp(`to ${expected}`)).first()).toBeVisible();
    await ws.release(page);
  });

  test('AQ3 a client-rendered date is identical before and after the context fetch', async () => {
    const path = '/employees';
    const page = await openPage('admin', path);
    const html = await serverHtml(page, path);
    await settle(page);
    const body = await page.locator('body').innerText();
    const wanted = '04/03/2026';
    const tokens = (text: string) =>
      [...new Set(text.match(/\b\d{2}[/.]\d{2}[/.]\d{4}\b|\b[A-Z][a-z]{2} \d{1,2}, \d{4}\b/g) ?? [])].join(' ');
    expect(tokens(html), 'dates in the server HTML').toBe(tokens(body));
    expect(html, `server HTML already carries the tenant date format (dom: ${tokens(body)})`).toContain(wanted);
    expect(body, 'the page still shows it after the resolved context landed').toContain(wanted);
    expect(body).not.toContain('03/04/2026');
    await ws.release(page);
  });

  test('AQ4 the monthly timesheet words months and weeks in the tenant locale', async () => {
    const page = await openPage('employee', '/timesheets/new');
    await settle(page);
    const monthly = await ws.api('employee', 'GET', '/api/timesheets/mine/monthly');
    const monthName = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(Date.UTC(monthly.year, monthly.month - 1, 1)),
    );
    await expect(page.getByText(monthName).first()).toBeVisible();
    const week = monthly.weeks?.[0];
    if (week) {
      const label = new Intl.DateTimeFormat('de-DE', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
        new Date(week.startDate),
      );
      expect(await page.locator('body').innerText()).toContain(label);
    }
    await ws.release(page);
  });

  test('AQ5 the payroll preview formats totals with the tenant number format', async () => {
    const path = `/payroll/runs/${payrollRunId}/preview`;
    const page = await openPage('admin', path);
    await settle(page);
    const body = await page.locator('body').innerText();
    expect(body).toMatch(/USD\s1\.234,50/);
    expect(body).not.toMatch(/USD\s1,234\.50/);
    await ws.release(page);
  });

  test('AQ6 the manual attendance form defaults its date to the tenant today', async () => {
    const page = await openPage('admin', '/attendance/team');
    await settle(page);
    const values = await page.locator('input[type="date"]').evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );
    expect(values, 'a date input defaulted to the tenant\'s today').toContain(zoneToday(ZONE));
    await ws.release(page);
  });

  test('AQ7 no blocking accessibility violation and no sideways scroll at 390, 768, 1280', async () => {
    const targets: Array<[('admin' | 'employee'), string]> = [
      ['admin', '/attendance/daily'],
      ['admin', '/employees'],
      ['employee', '/timesheets/new'],
      ['admin', `/payroll/runs/${payrollRunId}/preview`],
      ['admin', '/'],
    ];
    for (const [role, path] of targets) {
      const page = await openPage(role, path);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await settle(page);
        const violations = blocking(await auditPage(page));
        expect(violations, `${path} @${width}: ${describeViolations(violations)}`).toEqual([]);
        expect(await scrollsSideways(page), `${path} scrolls sideways at ${width}`).toBe(false);
      }
      await ws.release(page);
    }
    expect(hydrationProblems, hydrationProblems.join('\n')).toEqual([]);
  });
});
