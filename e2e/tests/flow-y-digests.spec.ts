import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import {
  auditPage,
  blocking,
  describeViolations,
  scrollsSideways,
} from '../fixtures/accessibility';
import {
  Workspace,
  alertText,
  choose,
  escapeRe,
  newTenantTarget,
  RUN,
  WEB,
} from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  restrictUserToRole,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow Y - stakeholder updates and digests (DP-MASTER WP-29.S1), driven through the
 * real UI of apps/web with an assertion on the persisted outcome (through the API)
 * beside every visible one.
 *
 *   1  EMPLOYEE    - cannot hold an audience beyond their reach; nothing is saved
 *   2  MANAGER     - subscribes, generates now twice (one run), reads the digest
 *   3  CEO         - executive digest; an open decision drills through to the register
 *   4  MANAGER     - customer report is held, redacted, approved, delivered once
 *    HR          - switches off a manager's subscription but cannot read their digest
 *   5  ISOLATION   - another tenant's run and subscription are 404
 *   6  ENTITLEMENT - Starter refuses the page and the API, Growth allows them
 *   7  RESPONSIVE  - no sideways scroll, dialog fits, three widths
 *   8  KEYBOARD    - no blocking axe violations; dialogs trap focus and Escape closes
 *
 * REPEATABILITY: rows carry the per-run prefix; subscriptions of the four role users
 * and this run's customer/project are removed through the guarded DB fixture.
 */
const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const P = `E2E-Y ${RUN}`;

let ws: Workspace;
const snapshots: EntitlementSnapshot[] = [];
let customerName = '';
let decisionTitle = '';

const dialogOf = (page: Page): Locator => page.getByRole('dialog');

async function openDialogWith(page: Page, opener: Locator) {
  await expect(async () => {
    await opener.click();
    await expect(dialogOf(page)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

async function showView(page: Page, name: string) {
  await page.getByRole('radio', { name, exact: true }).click();
}

async function digestsPage(role: 'employee' | 'manager' | 'hr' | 'ceo') {
  const page = await ws.open(role, '/work/digests');
  await expect(page.getByRole('heading', { name: 'Digests', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
  return page;
}

async function wipeSubscriptions() {
  if (!HAVE_DB) return;
  await withGuiDb(async (db) => {
    const users = await db.query(
      `select u.id from "User" u join "Tenant" t on t.id = u."tenantId" where t.slug = $1 and u.email = any($2)`,
      [A_SLUG, ['employee@dijipeople.local', 'manager@dijipeople.local', 'hr@dijipeople.local', 'ceo@dijipeople.local']],
    );
    const ids = users.rows.map((r) => r.id as string);
    await db.query(`delete from "DigestRun" where "subscriptionId" in (select id from "DigestSubscription" where "userId" = any($1))`, [ids]);
    await db.query(`delete from "DigestSubscription" where "userId" = any($1)`, [ids]);
  });
}

async function runsOf(role: 'manager' | 'hr' | 'ceo' | 'employee') {
  return ((await ws.api(role, 'GET', '/api/work-digests/runs?scope=own&take=100')) as {
    items: Array<{ id: string; status: string; audience: string; subscriptionId: string; approvedById: string | null }>;
  }).items;
}

test.describe('Flow Y - stakeholder digests', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    if (HAVE_DB) snapshots.push(await snapshotEntitlements(A_SLUG));
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);
    await wipeSubscriptions();

    // An open decision without an owner: an exception the executive digest drills into.
    decisionTitle = `${P} open decision`;
    await ws.api('manager', 'POST', '/api/work-decisions', { title: decisionTitle, decision: 'Pending', status: 'PROPOSED' });

    // A customer with one project, for the customer report.
    customerName = `${P} customer`;
    if (HAVE_DB) {
      await withGuiDb(async (db) => {
        const tenant = await db.query(`select id from "Tenant" where slug = $1`, [A_SLUG]);
        const tenantId = tenant.rows[0].id as string;
        const unit = await db.query(`select "businessUnitId" as bu, "organizationId" as org from "BusinessUnit" b join "User" u on u."businessUnitId" = b.id where u."tenantId" = $1 and u.email = 'manager@dijipeople.local'`, [tenantId]);
        const customer = await db.query(
          `insert into "Customer" (id, "tenantId", name, code, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id`,
          [tenantId, customerName, `Y${RUN}`],
        );
        await db.query(
          `insert into "Project" (id, "tenantId", "organizationId", "businessUnitId", "customerId", name, code, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, now())`,
          [tenantId, unit.rows[0]?.org ?? null, unit.rows[0]?.bu ?? null, customer.rows[0].id, `${P} project`, `YP${RUN}`],
        );
      });
    }

    const warm = await ws.contexts.ceo.newPage();
    await warm.goto(`${WEB}/work/digests`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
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
    if (HAVE_DB) {
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
      await wipeSubscriptions().catch(() => undefined);
      await withGuiDb(async (db) => {
        await db.query(`delete from "Project" where name like $1`, [`E2E-Y %`]);
        await db.query(`delete from "Customer" where name like $1`, [`E2E-Y %`]);
        await db.query(`delete from "DecisionAction" where "decisionId" in (select id from "WorkDecision" where title like $1)`, [`${P}%`]);
        await db.query(`delete from "WorkDecision" where title like $1`, [`E2E-Y %`]);
      }).catch(() => undefined);
    }
    await ws?.close();
  });

  /* ======================================================== 1. EMPLOYEE ==== */

  test('1 employee: an audience beyond their reach is refused with a message and nothing is saved', async () => {
    const page = await digestsPage('employee');
    await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
    const dialog = dialogOf(page);
    await choose(page, dialog, 'Audience', 'Executive');
    await dialog.getByRole('button', { name: 'Subscribe', exact: true }).click();
    expect(await alertText(dialog)).toMatch(/tenant-wide reach/i);
    const own = (await ws.api('employee', 'GET', '/api/work-digests/subscriptions')) as { items: unknown[]; total: number };
    expect(own.total).toBe(0);
    const direct = await ws.raw('employee', 'POST', '/api/work-digests/subscriptions', { audience: 'CUSTOMER', cadence: 'DAILY', customerId: globalThis.crypto.randomUUID() });
    expect(direct.status).toBeGreaterThanOrEqual(400);
    expect(direct.status).toBeLessThan(500);
  });

  /* ========================================================= 2. MANAGER ===== */

  test('2 manager: subscribes, generates now twice into one run, and reads the digest', async () => {
    const page = await digestsPage('manager');
    await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
    let dialog = dialogOf(page);
    await dialog.getByRole('button', { name: 'Subscribe', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    const subs = (await ws.api('manager', 'GET', '/api/work-digests/subscriptions')) as { items: Array<{ id: string; audience: string; cadence: string }> };
    expect(subs.items).toHaveLength(1);
    expect(subs.items[0]).toMatchObject({ audience: 'MANAGER', cadence: 'DAILY' });

    // The same subscription twice is a clear conflict.
    await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
    dialog = dialogOf(page);
    await dialog.getByRole('button', { name: 'Subscribe', exact: true }).click();
    expect(await alertText(dialog)).toMatch(/already hold/i);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.getByRole('button', { name: 'Generate now', exact: true }).first().click();
    dialog = dialogOf(page);
    await expect(dialog.getByRole('heading', { name: 'Team digest' })).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByText('Delivered', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await showView(page, 'My subscriptions');
    await page.getByRole('button', { name: 'Generate now', exact: true }).first().click();
    await expect(dialogOf(page).getByRole('heading', { name: 'Team digest' })).toBeVisible({ timeout: 60_000 });

    const runs = await runsOf('manager');
    expect(runs.filter((r) => r.audience === 'MANAGER')).toHaveLength(1);
    expect(runs[0].status).toBe('DELIVERED');
  });

  /* ============================================================ 3. CEO ====== */

  test('3 ceo: the executive digest lists the open decision, and the link opens it in the register', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to give the demo account the real CEO role');
    // The demo ceo@ account is a global admin; the CEO ROLE reads work and cannot write it.
    const ceoRole = await restrictUserToRole(A_SLUG, 'ceo@dijipeople.local', 'ceo');
    try {
    const page = await digestsPage('ceo');
    await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
    const dialog = dialogOf(page);
    await choose(page, dialog, 'Audience', 'Executive');
    await dialog.getByRole('button', { name: 'Subscribe', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Generate now', exact: true }).first().click();
    const run = dialogOf(page);
    await expect(run.getByRole('heading', { name: 'Executive digest' })).toBeVisible({ timeout: 60_000 });
    const open = run.getByRole('region', { name: 'Open decisions' });
    await expect(open.getByRole('link', { name: decisionTitle })).toBeVisible();
    await expect(open).toContainText('Owner Demo Manager');
    await open.getByRole('link', { name: decisionTitle }).click();
    await page.waitForURL(/\/work\/decisions\?open=/, { timeout: 60_000 });
    await expect(dialogOf(page).getByRole('heading', { name: decisionTitle })).toBeVisible({ timeout: 60_000 });
    } finally {
      await ceoRole.restore();
    }
  });

  /* ============================================================= 4. HR ====== */

  test('4 manager: a customer report is held until approved, redacted, and delivered once', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL for the customer and project');
    const page = await digestsPage('manager');
    await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
    const dialog = dialogOf(page);
    await choose(page, dialog, 'Audience', 'Customer report');
    await dialog.getByRole('combobox', { name: /^Customer/ }).click();
    await page.getByRole('option', { name: new RegExp(escapeRe(customerName)) }).first().click();
    await dialog.getByRole('button', { name: 'Subscribe', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole('row').filter({ hasText: customerName }).getByRole('button', { name: 'Generate now', exact: true }).click();
    const run = dialogOf(page);
    await expect(run.getByRole('heading', { name: new RegExp(`Progress report: ${escapeRe(customerName)}`) })).toBeVisible({ timeout: 60_000 });
    await expect(run.getByText('Awaiting approval', { exact: true })).toBeVisible();
    await expect(run.getByRole('button', { name: 'Approve and send' })).toHaveCount(0);
    const held = (await runsOf('manager')).find((r) => r.audience === 'CUSTOMER')!;
    expect(held.status).toBe('PENDING_APPROVAL');
    const detail = (await ws.api('manager', 'GET', `/api/work-digests/runs/${held.id}`)) as { content: unknown };
    const body = JSON.stringify(detail.content);
    for (const word of ['Demo Employee', 'Demo Manager', 'effort', 'blocker']) {
      expect(body.includes(word), word).toBe(false);
    }
    await run.getByRole('button', { name: 'Close', exact: true }).click();

    await showView(page, 'Approvals');
    const panel = page.getByRole('region', { name: 'Approvals' });
    await panel.getByRole('button', { name: 'Open', exact: true }).first().click();
    const approval = dialogOf(page);
    await approval.getByRole('button', { name: 'Approve and send' }).click();
    await expect(approval.getByText('Delivered', { exact: true })).toBeVisible({ timeout: 60_000 });
    const after = (await runsOf('manager')).find((r) => r.id === held.id)!;
    expect(after.status).toBe('DELIVERED');
    expect(after.approvedById).toBeTruthy();
    // Approving again is a no-op.
    const again = await ws.raw('manager', 'POST', `/api/work-digests/runs/${held.id}/approve`, { contentHash: 'a'.repeat(64) });
    expect(again.status).toBe(201);
    expect(again.body.approved).toBe(false);
  });

  test('4b hr: switches off the manager\'s subscription but cannot read their digest', async () => {
    const page = await digestsPage('hr');
    await showView(page, 'Team');
    const panel = page.getByRole('region', { name: 'Team subscriptions' });
    const row = panel.getByRole('row').filter({ hasText: 'Demo Manager' }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole('button', { name: 'Switch off', exact: true }).click();
    await expect(row.getByText('Off', { exact: true })).toBeVisible({ timeout: 30_000 });
    const managers = (await ws.api('manager', 'GET', '/api/work-digests/subscriptions')) as { items: Array<{ id: string; isActive: boolean; audience: string }> };
    const off = managers.items.filter((x) => !x.isActive);
    expect(off, JSON.stringify(managers.items)).toHaveLength(1);
    const theirs = (await runsOf('manager'))[0];
    expect((await ws.raw('hr', 'GET', `/api/work-digests/runs/${theirs.id}`)).status).toBe(404);
    await ws.api('manager', 'PATCH', `/api/work-digests/subscriptions/${off[0].id}`, { isActive: true });
  });

  /* ======================================================= 5. ISOLATION ===== */

  test('5 cross-tenant: another tenant\'s run and subscription are 404 over the API', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL (a second tenant is created in the throwaway database)');
    const slug = `e2e-y-${RUN}`.toLowerCase();
    const ids = await withGuiDb(async (db) => {
      const customer = await db.query(`select id from "CustomerAccount" limit 1`);
      const tenant = await db.query(
        `insert into "Tenant" (id, "customerAccountId", name, slug, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id`,
        [customer.rows[0]?.id, `E2E Y ${RUN}`, slug],
      );
      const tenantId = tenant.rows[0].id as string;
      const sub = await db.query(
        `insert into "DigestSubscription" (id, "tenantId", "userId", audience, cadence, "updatedAt") values (gen_random_uuid()::text, $1, gen_random_uuid()::text, 'EXECUTIVE', 'DAILY', now()) returning id`,
        [tenantId],
      );
      const run = await db.query(
        `insert into "DigestRun" (id, "tenantId", "subscriptionId", "periodKey", "periodStart", "periodEnd", status, "contentHash") values (gen_random_uuid()::text, $1, $2, 'D:2026-01-01', now(), now(), 'DELIVERED', $3) returning id`,
        [tenantId, sub.rows[0].id, 'b'.repeat(64)],
      );
      return { tenantId, sub: sub.rows[0].id as string, run: run.rows[0].id as string };
    });
    try {
      for (const role of ['employee', 'manager', 'hr', 'ceo'] as const) {
        expect((await ws.raw(role, 'GET', `/api/work-digests/runs/${ids.run}`)).status, `${role} run`).toBe(404);
        expect((await ws.raw(role, 'POST', `/api/work-digests/runs/${ids.run}/retry`)).status).toBe(404);
        expect((await ws.raw(role, 'POST', `/api/work-digests/runs/${ids.run}/approve`, { contentHash: 'b'.repeat(64) })).status).toBe(404);
        expect((await ws.raw(role, 'PATCH', `/api/work-digests/subscriptions/${ids.sub}`, { isActive: false })).status).toBe(404);
        expect((await ws.raw(role, 'POST', `/api/work-digests/generate-now?subscriptionId=${ids.sub}`)).status).toBe(404);
      }
      const page = await ws.open('manager', `/work/digests?run=${ids.run}`);
      await expect(dialogOf(page).getByRole('alert')).toBeVisible({ timeout: 60_000 });
    } finally {
      await withGuiDb(async (db) => {
        await db.query(`delete from "DigestRun" where "tenantId" = $1`, [ids.tenantId]);
        await db.query(`delete from "DigestSubscription" where "tenantId" = $1`, [ids.tenantId]);
        await db.query(`delete from "Tenant" where id = $1`, [ids.tenantId]);
      });
    }
  });

  /* ==================================================== 6. ENTITLEMENT ===== */

  test('6 entitlement: Starter refuses the page and the API; Growth allows them', async () => {
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to change the tenant plan');
    test.setTimeout(900_000);
    const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => null);
    const enforced = Boolean(health?.entitlementEnforcement?.enforced);
    const offered = async (present: boolean) => {
      await expect
        .poll(
          async () => {
            const r = await ws.raw('ceo', 'GET', '/work/digests');
            return !String(r.body).includes('not part of your current subscription');
          },
          { timeout: 180_000, intervals: [5_000], message: `Work management ${present ? 'offered' : 'withdrawn'} by the plan` },
        )
        .toBe(present);
    };
    try {
      await setTenantPlan(A_SLUG, 'growth');
      await offered(true);
      const allowed = await digestsPage('manager');
      await expect(allowed.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Digests' })).toBeVisible();
      expect((await ws.raw('manager', 'GET', '/api/work-digests/runs')).status).toBe(200);
      await ws.release(allowed);

      await setTenantPlan(A_SLUG, 'starter');
      await offered(false);
      const wall = await ws.open('manager', '/work/digests');
      await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
      await expect(wall.getByRole('button', { name: 'New subscription' })).toHaveCount(0);
      await ws.release(wall);
      const api = await ws.raw('manager', 'GET', '/api/work-digests/runs');
      if (enforced) {
        expect(api.status).toBe(403);
        expect(String(api.body?.errorCode ?? api.body?.code)).toMatch(/ENTITLED/);
      } else {
        expect(api.status, 'REPORT_ONLY lets the call through').toBe(200);
      }
    } finally {
      await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
      await offered(true).catch(() => undefined);
    }
  });

  /* ===================================================== 7. RESPONSIVE ===== */

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    test(`7 responsive: the digests screen and its dialog fit at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
      test.setTimeout(120_000);
      const page = await ws.contexts.manager.newPage();
      ws.pages.add(page);
      await page.setViewportSize(viewport);
      await page.goto(`${WEB}/work/digests`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Digests', exact: true, level: 2 })).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      expect(await scrollsSideways(page), 'the page scrolls sideways').toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`digests-${viewport.width}.png`) });
      await openDialogWith(page, page.getByRole('button', { name: 'New subscription', exact: true }));
      const box = (await dialogOf(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box.height, 'dialog is taller than the viewport').toBeLessThanOrEqual(viewport.height + 1);
      expect(await scrollsSideways(page), 'the page scrolls sideways with the dialog open').toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`digests-${viewport.width}-dialog.png`) });
      await ws.release(page);
    });
  }

  /* ============================================ 8. KEYBOARD AND ACCESSIBILITY */

  test('8 the screen has no blocking accessibility violations', async () => {
    test.setTimeout(240_000);
    const page = await digestsPage('manager');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const violations = blocking(await auditPage(page));
    expect(violations, describeViolations(violations)).toEqual([]);
    await showView(page, 'My digests');
    const again = blocking(await auditPage(page));
    expect(again, describeViolations(again)).toEqual([]);
  });

  test('8b a dialog is focus-trapped and Escape closes it, returning focus to the opener', async () => {
    const page = await digestsPage('manager');
    const opener = page.getByRole('button', { name: 'New subscription', exact: true });
    const dialog = dialogOf(page);
    // A key press before hydration is lost; retry until the dialog is really open.
    await expect(async () => {
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    for (let i = 0; i < 25; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      expect(inside, `focus escaped the dialog on Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});
