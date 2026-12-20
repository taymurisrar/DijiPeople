import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, newTenantTarget, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantFeature,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow WP25 - DP-MASTER WP-25.S1. The industry and work-profile setup wizard
 * (/settings/industry-setup) driven through the real UI of apps/web, with the persisted
 * outcome asserted beside every visible one. Environment as Flow AB
 * (docs/development/work-gui-stack.md); needs E2E_DATABASE_URL (a throwaway database) and
 * skips loudly without it.
 *
 * Journey: an administrator chooses Retail, reviews the diff, applies it; re-running shows
 * no changes; a profile edited afterwards is kept as edited; the plan and price never move;
 * an employee cannot reach it. Every state is checked at 390, 768 and 1280 px for sideways
 * scroll and critical/serious axe violations (twice in a row) and fails on a console error.
 *
 * REPEATABILITY: the wizard writes `wiz.*` units, `retail.*` profiles and the industry
 * setting; afterAll removes exactly those and restores the tenant's entitlements.
 */

const SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
const consoleProblems: string[] = [];
const EXPECTED_REFUSAL = /Failed to load resource: the server responded with a status of (400|403|404|409)/;

type SubscriptionFacts = { planId: string; finalPrice: string; status: string };

async function subscriptionFacts(): Promise<SubscriptionFacts> {
  return withGuiDb(async (db) => {
    const result = await db.query(
      `select s."planId", s."finalPrice"::text as "finalPrice", s.status::text as status
         from "Subscription" s join "Tenant" t on t.id = s."tenantId" where t.slug = $1`,
      [SLUG],
    );
    return result.rows[0] as SubscriptionFacts;
  });
}

async function openWizard(role: 'admin' | 'employee') {
  const page = await ws.a.open(role, '/settings/industry-setup');
  page.on('console', (message) => {
    if (message.type() === 'error' && !EXPECTED_REFUSAL.test(message.text())) {
      consoleProblems.push(`${role}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => consoleProblems.push(`${role}: uncaught ${error.message}`));
  return page;
}

async function checkWidths(page: Page, what: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    // The settings shell animates its sidebar width on a resize (duration-200): measure after it settles.
    await page.waitForTimeout(600);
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

async function review(page: Page) {
  const button = page.getByRole('button', { name: 'Review changes' });
  // The wizard hydrates after first paint and an early click is dropped.
  await expect(async () => {
    if (!(await page.getByTestId('industry-diff').isVisible())) await button.click();
    await expect(page.getByTestId('industry-diff')).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
}

test.describe('Flow WP25 - industry setup wizard', () => {
  test.describe.configure({ mode: 'serial' });
  let before: SubscriptionFacts;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: the plan is written through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);
    snapshots.push(await snapshotEntitlements(SLUG));
    await setTenantPlan(SLUG, 'growth');
    // The tenant once switched Leave off; the plan still includes it.
    await setTenantFeature(SLUG, 'leave', false);
    before = await subscriptionFacts();
    ws.a = new Workspace(WEB, newTenantTarget(SLUG));
    await ws.a.signIn(browser, ['employee', 'admin']);
    const warm = await ws.a.contexts.admin.newPage();
    await warm.goto(`${WEB}/settings/industry-setup`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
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
    if (HAVE_DB && SLUG) {
      await attempt('wizard rows', () =>
        withGuiDb(async (db) => {
          const tenant = await db.query('select id from "Tenant" where slug = $1', [SLUG]);
          const tenantId = tenant.rows[0]?.id;
          if (!tenantId) return;
          await db.query('delete from "WorkProfileVersion" where "tenantId" = $1 and "profileId" in (select id from "WorkProfile" where "tenantId" = $1 and key like $2)', [tenantId, 'retail.%']);
          await db.query('delete from "WorkProfile" where "tenantId" = $1 and key like $2', [tenantId, 'retail.%']);
          await db.query('delete from "WorkUnit" where "tenantId" = $1 and key like $2', [tenantId, 'wiz.%']);
          await db.query(`delete from "TenantSetting" where "tenantId" = $1 and category = 'organization' and key = 'industry'`, [tenantId]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW WP25 CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  test('the administrator picks Retail, reviews the diff and applies it', async () => {
    test.setTimeout(300_000);
    const page = await openWizard('admin');
    await expect(page.getByRole('heading', { name: 'Industry Setup', level: 1 }).or(page.getByRole('heading', { name: 'Industry Setup' }).first())).toBeVisible({ timeout: 60_000 });
    await expect(async () => {
      await page.getByRole('radio', { name: 'Retail and hospitality' }).check();
      await expect(page.getByRole('radio', { name: 'Retail and hospitality' })).toBeChecked({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await checkWidths(page, 'wizard before review');

    await review(page);
    const diff = page.getByTestId('industry-diff');
    await expect(diff.getByRole('row', { name: /Leave/ })).toContainText('Turn on');
    await expect(diff.getByRole('row', { name: /Store associate/ })).toContainText('Create');
    await checkWidths(page, 'wizard diff');
    const apply = page.getByRole('button', { name: /^Apply \d+ changes?$/ });
    await expect(apply).toBeEnabled();
    await apply.click();
    await expect(page.getByText('Setup applied.', { exact: true })).toBeVisible({ timeout: 60_000 });

    const profiles = (await ws.a.api('admin', 'GET', '/api/work-profiles')) as Array<{ key: string; currentVersion: { status: string } | null }>;
    const store = profiles.find((p) => p.key === 'retail.store-associate');
    expect(store?.currentVersion?.status).toBe('PUBLISHED');
    const features = (await ws.a.api('admin', 'GET', '/api/tenant-settings/features')) as { items: Array<{ key: string; isEnabled: boolean }> };
    expect(features.items.find((f) => f.key === 'leave')?.isEnabled).toBe(true);
    expect(await subscriptionFacts(), 'the plan and price never move').toEqual(before);
    expect(consoleProblems.splice(0), 'console errors').toEqual([]);
  });

  test('running it again shows no changes and applies nothing', async () => {
    test.setTimeout(300_000);
    const page = await openWizard('admin');
    await expect(page.getByRole('radio', { name: 'Retail and hospitality' })).toBeChecked({ timeout: 60_000 });
    await review(page);
    const diff = page.getByTestId('industry-diff');
    await expect(diff.getByRole('row', { name: /Store associate/ })).toContainText('No change');
    await expect(page.getByRole('button', { name: /^Apply 0 changes$/ })).toBeDisabled();
    await expect(page.getByText('No changes', { exact: true })).toBeVisible();
    await checkWidths(page, 'wizard no-change diff');
    const versions = await withGuiDb(async (db) => {
      const r = await db.query(
        `select count(*)::int as n from "WorkProfileVersion" v join "WorkProfile" p on p.id = v."profileId"
          join "Tenant" t on t.id = p."tenantId" where t.slug = $1 and p.key = 'retail.store-associate'`,
        [SLUG],
      );
      return r.rows[0].n as number;
    });
    expect(versions).toBe(1);
    expect(consoleProblems.splice(0), 'console errors').toEqual([]);
  });

  test('a profile edited afterwards is kept as edited, never rewritten', async () => {
    test.setTimeout(300_000);
    const profiles = (await ws.a.api('admin', 'GET', '/api/work-profiles')) as Array<{ id: string; key: string }>;
    const id = profiles.find((p) => p.key === 'retail.store-associate')!.id;
    const draft = (await ws.a.api('admin', 'POST', `/api/work-profiles/${id}/versions`, {})) as { versions: Array<{ id: string; status: string }> };
    const draftId = draft.versions.find((v) => v.status === 'DRAFT')!.id;
    await ws.a.api('admin', 'PATCH', `/api/work-profiles/${id}/versions/${draftId}`, {
      definition: {
        workTypes: [
          { key: 'till-duty', name: 'Till duty', kind: 'DUTY', unitKey: 'wiz.duty', measurementMode: 'COMPLETION' },
        ],
      },
    });
    await ws.a.api('admin', 'POST', `/api/work-profiles/${id}/versions/${draftId}/publish`, {});

    const page = await openWizard('admin');
    await review(page);
    const row = page.getByTestId('industry-diff').getByRole('row', { name: /Store associate/ });
    await expect(row).toContainText('Kept as edited');
    await expect(page.getByRole('button', { name: /^Apply 0 changes$/ })).toBeDisabled();
    expect(consoleProblems.splice(0), 'console errors').toEqual([]);
  });

  test('an employee cannot reach or use the wizard', async () => {
    test.setTimeout(300_000);
    const catalog = await ws.a.raw('employee', 'GET', '/api/industry-wizard/catalog');
    expect(catalog.status).toBe(403);
    const apply = await ws.a.raw('employee', 'POST', '/api/industry-wizard/apply', {
      industry: 'retail',
      profileKeys: [],
      enableFeatureKeys: [],
      disableFeatureKeys: [],
      fingerprint: 'a'.repeat(64),
    });
    expect(apply.status).toBe(403);
    const page = await ws.a.open('employee', '/settings/industry-setup');
    await expect(page.getByRole('button', { name: 'Review changes' })).toHaveCount(0);
  });
});
