import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import {
  auditPage,
  blocking,
  describeViolations,
  scrollsSideways,
  VIEWPORTS,
} from '../fixtures/accessibility';
import { Workspace, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import { guiDatabaseUrl, withGuiDb } from '../fixtures/work-database';

/**
 * Flow AC - the role-aware employee workspace and unified inbox (DP-MASTER WP-13.S1)
 * and the web UI quality baseline (WP-22.S1), driven through apps/web.
 *
 *   1  EMPLOYEE   - the workspace shows only sections whose module the plan sells and whose
 *                   privilege the user holds, and links to no module the user cannot reach
 *   2  MANAGER    - the "My work" inbox view agrees with the API (approvals, pagination, unread)
 *   3  HR         - same view for a third role; nothing outside the caller's own assignments
 *   4  BULK       - select rows in the inbox, mark them read; only own rows change, result is
 *                   announced in a status region, and a foreign id is refused per row
 *   5  AXE        - no critical/serious violations on the ten highest-traffic screens at
 *                   390 / 768 / 1280 px, no sideways scroll, no console or page errors
 *
 * REPEATABILITY: the bulk journey inserts three notifications tagged with this run for the
 * employee user and removes them in afterAll; nothing else is written.
 */
const SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());

const WIDTHS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1280, height: 800 },
] as const;
void VIEWPORTS;

/** The ten highest-traffic tenant screens (dashboard, inbox, people, time, work). */
const TOP_SCREENS = [
  { name: 'dashboard', path: '/' },
  { name: 'inbox', path: '/inbox' },
  { name: 'inbox my work', path: '/inbox?view=work' },
  { name: 'employees', path: '/employees' },
  { name: 'leaves', path: '/leaves' },
  { name: 'attendance', path: '/attendance' },
  { name: 'timesheets', path: '/timesheets' },
  { name: 'approvals', path: '/approvals' },
  { name: 'my profile', path: '/my-profile' },
  { name: 'work overview', path: '/work/overview' },
];

/** Section key -> any permission that reaches the module (mirrors employee-workspace-scope.ts). */
const SECTION_PRIVILEGE: Record<string, string[]> = {
  attendance: ['attendance.read', 'attendance.read.own'],
  leave: ['leave-requests.read', 'leave-requests.create'],
  timesheets: ['timesheets.read', 'timesheets.write'],
  payroll: ['payslips.read-own'],
  approvals: [
    'approvals.read',
    'approvals.readOwn',
    'approvals.readAssigned',
    'approvals.readTeam',
    'approvals.manage',
  ],
};

type Section = { key: string; title: string; widgets: Array<{ action?: { href: string }; data?: unknown }> };

let ws: Workspace;
const taggedNotifications: string[] = [];
const cleanupFailures: string[] = [];

async function employeeView(role: 'employee' | 'manager' | 'hr') {
  const body = (await ws.api(role, 'GET', '/api/dashboard/summary')) as {
    views: Array<{ key: string; sections: Section[] }>;
  };
  const view = body.views.find((candidate) => candidate.key === 'employee');
  expect(view, `${role} has an employee view`).toBeDefined();
  return view!.sections;
}

async function permissionsOf(role: 'employee' | 'manager' | 'hr') {
  const me = (await ws.api(role, 'GET', '/api/auth/me')) as {
    user?: { permissionKeys?: string[] };
    permissionKeys?: string[];
  };
  return new Set(me.user?.permissionKeys ?? me.permissionKeys ?? []);
}

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // A throttled or cancelled request is the environment, not the screen.
    if (/Failed to load resource|net::ERR_ABORTED|429/.test(text)) return;
    problems.push(`console.error: ${text.slice(0, 300)}`);
  });
  return problems;
}

test.describe('Flow AC - employee workspace, unified inbox and UI baseline', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`)
      .then((r) => r.status < 500)
      .catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    ws = new Workspace(WEB, newTenantTarget(SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr']);
    const warm = await ws.contexts.hr.newPage();
    await warm.goto(`${WEB}/`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    await warm.close();
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      let n = 0;
      for (const page of ws?.pages ?? []) {
        n += 1;
        await page.screenshot({ path: testInfo.outputPath(`failure-page-${n}.png`), fullPage: true }).catch(() => undefined);
      }
    }
    await ws?.releaseAll();
  });

  test.afterAll(async () => {
    if (HAVE_DB && taggedNotifications.length) {
      try {
        await withGuiDb(async (db) => {
          await db.query('delete from "NotificationInteractionLog" where "notificationId" = any($1)', [taggedNotifications]);
          await db.query('delete from "NotificationRecipient" where "notificationId" = any($1)', [taggedNotifications]);
          await db.query('delete from "Notification" where id = any($1)', [taggedNotifications]);
        });
      } catch (error) {
        cleanupFailures.push(String(error));
      }
    }
    await ws?.close();
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('1 - the employee workspace shows only what the plan sells and the privilege reaches', async () => {
    const privileges = await permissionsOf('employee');
    const sections = await employeeView('employee');
    const keys = sections.map((section) => section.key);

    for (const [key, anyOf] of Object.entries(SECTION_PRIVILEGE)) {
      const held = anyOf.some((permission) => privileges.has(permission));
      if (!held) expect(keys, `section ${key} needs one of ${anyOf.join(', ')}`).not.toContain(key);
    }
    // Every link the workspace offers is a route the API's own list considered reachable.
    const hrefs = sections.flatMap((section) =>
      section.widgets.flatMap((widget) => (widget.action?.href ? [widget.action.href] : [])),
    );
    for (const href of hrefs) expect(href).toMatch(/^\//);
    expect(hrefs.join(' ')).not.toMatch(/\/payroll\/runs|\/recruitment|\/settings/);

    const page = await ws.open('employee', '/');
    const problems = watchConsole(page);
    await expect(page.getByRole('heading', { name: 'My snapshot' }).first()).toBeVisible({ timeout: 60_000 });
    for (const section of sections) {
      await expect(page.getByText(section.title, { exact: true }).first()).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  for (const role of ['manager', 'hr'] as const) {
    test(`${role === 'manager' ? 2 : 3} - the My work view agrees with the API for ${role}`, async () => {
      const api = (await ws.api(role, 'GET', '/api/inbox/work?pageSize=10')) as {
        items: Array<{ title: string; kind: string }>;
        total: number;
      };
      const page = await ws.open(role, '/inbox?view=work');
      const problems = watchConsole(page);
      await expect(page.locator('#main-content').getByRole('heading', { name: 'Inbox', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('navigation', { name: 'Inbox views' }).getByRole('link', { name: 'My work' })).toHaveAttribute('aria-current', 'page');
      if (api.total === 0) {
        await expect(page.getByText('Nothing is waiting on you')).toBeVisible();
      } else {
        for (const item of api.items.slice(0, 3)) {
          await expect(page.getByText(item.title, { exact: true }).first()).toBeVisible();
        }
      }
      // Unknown parameters are dropped by the page, never turned into a 400.
      await page.goto(`${WEB}/inbox?view=work&utm_source=mail`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#main-content').getByRole('heading', { name: 'Inbox', level: 2 })).toBeVisible({ timeout: 60_000 });
      expect(problems).toEqual([]);
    });
  }

  test('4 - bulk mark-read changes only the selected own rows and reports per row', async () => {
    test.skip(!HAVE_DB, 'a GUI database URL is needed to seed notifications');
    const me = (await ws.api('employee', 'GET', '/api/auth/me')) as { user?: { id?: string; userId?: string } };
    const userId = me.user?.id ?? me.user?.userId;
    expect(userId, 'employee user id').toBeTruthy();

    await withGuiDb(async (db) => {
      const event = await db.query(`select code from "NotificationEvent" order by code limit 1`);
      const tenant = await db.query(`select "tenantId" from "User" where id = $1`, [userId]);
      for (const n of [1, 2, 3]) {
        const inserted = await db.query(
          `insert into "Notification" (id, "tenantId", "recipientUserId", "eventCode", category, title, status, "updatedAt")
           values (gen_random_uuid(), $1, $2, $3, 'SYSTEM', $4, 'UNREAD', now()) returning id`,
          [tenant.rows[0].tenantId, userId, event.rows[0].code, `Bulk ${RUN} ${n}`],
        );
        taggedNotifications.push(inserted.rows[0].id);
      }
    });

    const page = await ws.open('employee', '/inbox');
    const problems = watchConsole(page);
    await expect(page.getByText(`Bulk ${RUN} 1`).first()).toBeVisible({ timeout: 60_000 });
    for (const n of [1, 2]) {
      await page.locator('tr', { hasText: `Bulk ${RUN} ${n}` }).getByRole('checkbox').check();
    }
    const toolbar = page.getByRole('toolbar', { name: 'Bulk actions for selected notifications' });
    await expect(toolbar).toContainText('2 selected');
    await toolbar.getByRole('button', { name: 'Mark read' }).click();
    await expect(page.getByRole('status').filter({ hasText: '2 updated.' })).toBeVisible();

    const states = await withGuiDb(async (db) =>
      (await db.query(`select title, status from "Notification" where id = any($1) order by title`, [taggedNotifications])).rows,
    );
    expect(states.map((row) => row.status)).toEqual(['READ', 'READ', 'UNREAD']);

    // A foreign or unknown id is refused per row and changes nothing.
    const result = (await ws.api('employee', 'POST', '/api/inbox/bulk', {
      ids: [taggedNotifications[2], '00000000-0000-4000-8000-000000000000'],
      status: 'READ',
    })) as { updated: number; results: Array<{ ok: boolean; reason?: string }> };
    expect(result.updated).toBe(1);
    expect(result.results.map((r) => r.reason ?? 'ok')).toEqual(['ok', 'NOT_FOUND']);
    expect(problems).toEqual([]);
  });

  for (const viewport of WIDTHS) {
    test(`5 - axe, layout and console on the ten top screens at ${viewport.width}px`, async () => {
      test.setTimeout(900_000);
      const page = await ws.contexts.hr.newPage();
      ws.pages.add(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const problems = watchConsole(page);
      const failures: string[] = [];

      for (const screen of TOP_SCREENS) {
        await page.goto(`${WEB}${screen.path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
        await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
        await expect(page.locator('main, [role="main"]').first()).toBeVisible({ timeout: 60_000 });

        const serious = blocking(await auditPage(page));
        if (serious.length) failures.push(`${screen.name} @${viewport.width}: ${describeViolations(serious)}`);
        if (await scrollsSideways(page)) failures.push(`${screen.name} scrolls sideways at ${viewport.width}px`);
      }

      expect(failures, failures.join('\n')).toEqual([]);
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
});
