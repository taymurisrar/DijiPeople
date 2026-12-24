import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant, type WorkRole } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  seedForeignEmailTemplate,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
  type ForeignEmailTemplate,
} from '../fixtures/work-database';

/**
 * Flow V4 - e-mail template revision history and restore (DP-MASTER WP-04.S3),
 * driven through the real template editor of apps/web with an assertion on the
 * persisted outcome (through the API) beside every visible one.
 *
 *   1  ADMIN       - edits a template twice, sees three revisions, views one,
 *                    restores the first; the live template shows the restored text
 *                    and the revision list is unchanged (same content, same revision)
 *   2  ROLES       - employee and manager cannot reach authoring or its history
 *   3  ENTITLEMENT - Starter refuses the restore (and the edit), Growth allows it
 *   4  ISOLATION   - another tenant's template, revision and restore are 404
 *   5  RESPONSIVE  - no sideways scroll, the dialog fits, three widths
 *   6  KEYBOARD    - the dialog is focus-trapped, Escape closes it and returns
 *                    focus; no blocking accessibility violations
 *
 * Environment: as Flow R/S/U (E2E_WEB_URL, E2E_API_URL, E2E_TENANT_SLUG,
 * E2E_WEB_PASSWORD, E2E_DATABASE_URL for the DB-backed journeys).
 *
 * REPEATABILITY: templates carry a per-run key prefix and have no hard-delete API;
 * the run removes its own rows through the guarded DB fixture and reports any it
 * could not remove.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const KEY_PREFIX = `e2e-v4-${RUN}`;
const EVENT = 'PAYSLIP_AVAILABLE';

let ws: Workspace;
let adminRole: WorkRole;
const snapshots: EntitlementSnapshot[] = [];
const cleanupFailures: string[] = [];
const foreign: ForeignEmailTemplate[] = [];

type Revision = { id: string; revision: number; equalsCurrent: boolean; pinnedByRuns: number };
type Template = { id: string; version: number; subjectTemplate: string; htmlTemplate: string };

const subjectOf = (label: string, n: number) => `V4 ${RUN} ${label} wording ${n} {{payrollPeriod}}`;
const htmlOf = (label: string) => `<p>V4 ${RUN} ${label} body for {{recipientName}}</p>`;

async function makeTemplate(label: string): Promise<Template> {
  return (await ws.api(adminRole, 'POST', '/api/notifications/email-templates', {
    name: `V4 ${RUN} ${label}`,
    eventCode: EVENT,
    templateKey: `${KEY_PREFIX}-${label}`,
    subjectTemplate: subjectOf(label, 1),
    htmlTemplate: htmlOf(label),
    status: 'DRAFT',
  })) as Template;
}

const revisionsOf = async (role: WorkRole, id: string) =>
  (await ws.api(role, 'GET', `/api/notifications/email-templates/${id}/revisions?pageSize=100`)) as {
    items: Revision[];
    total: number;
  };

const templateOf = async (id: string) =>
  (await ws.api(adminRole, 'GET', `/api/notifications/email-templates/${id}`)) as Template;

const dialogOf = (page: Page): Locator => page.getByRole('dialog');

const subjectInput = (page: Page) => page.getByRole('textbox', { name: /^Subject/ });

async function openEditor(page: Page, id: string) {
  await expect(subjectInput(page)).toBeVisible({ timeout: 60_000 });
  void id;
}

async function openHistory(page: Page) {
  const opener = page.getByRole('button', { name: 'History', exact: true });
  await expect(async () => {
    await opener.click();
    await expect(dialogOf(page).getByRole('heading', { name: 'History' })).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(dialogOf(page).getByRole('list', { name: 'Revisions' })).toBeVisible({ timeout: 30_000 });
}

const revisionButton = (page: Page, n: number) =>
  dialogOf(page).getByRole('button', { name: new RegExp(`^Revision ${n}\\b`) });

async function saveSubject(page: Page, subject: string) {
  await subjectInput(page).fill(subject);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved\.?$/ })).toBeVisible({ timeout: 30_000 });
}

test.describe('Flow V4 - template history and restore', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    if (HAVE_DB) snapshots.push(await snapshotEntitlements(A_SLUG));
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);

    // The role that may author templates: the first that can create one.
    let found: WorkRole | null = null;
    for (const role of ['hr', 'ceo'] as WorkRole[]) {
      const probe = await ws.raw(role, 'POST', '/api/notifications/email-templates', {
        name: `V4 ${RUN} probe`,
        eventCode: EVENT,
        templateKey: `${KEY_PREFIX}-probe`,
        subjectTemplate: subjectOf('probe', 1),
        htmlTemplate: htmlOf('probe'),
        status: 'DRAFT',
      });
      if (probe.status === 201) {
        found = role;
        break;
      }
    }
    test.skip(!found, 'no signed-in role may author e-mail templates in this tenant');
    adminRole = found as WorkRole;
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
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch((e) => cleanupFailures.push(`entitlements: ${String(e)}`));
      for (const f of foreign) await f.cleanup().catch((e) => cleanupFailures.push(`foreign tenant: ${String(e)}`));
      await withGuiDb(async (db) => {
        const step = async (what: string, sql: string) => {
          try {
            await db.query(sql, [`${KEY_PREFIX}%`]);
          } catch (e) {
            cleanupFailures.push(`${what}: ${String(e)}`);
          }
        };
        await step(
          'revisions',
          `delete from "EmailTemplateRevision" where "templateId" in (select id from "EmailTemplate" where "templateKey" like $1)`,
        );
        await step('templates', `delete from "EmailTemplate" where "templateKey" like $1`);
      }).catch((e) => cleanupFailures.push(`database: ${String(e)}`));
    } else if (ws) {
      cleanupFailures.push('no E2E_DATABASE_URL: this run\'s templates were left in the tenant');
    }
    await ws?.close();
    if (cleanupFailures.length) console.error(`FLOW V4 CLEANUP FAILURES\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup of this run\'s rows').toEqual([]);
  });

  /* ========================================================== 1. ADMIN ==== */

  test.describe('1 admin', () => {
    test.describe.configure({ mode: 'serial' });
    let tpl: Template;

    test.beforeAll(async () => {
      tpl = await makeTemplate('admin');
    });

    test('edits twice, sees three revisions, views one and restores the first', async () => {
      test.setTimeout(240_000);
      const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
      await openEditor(page, tpl.id);
      await saveSubject(page, subjectOf('admin', 2));
      await saveSubject(page, subjectOf('admin', 3));
      expect((await revisionsOf(adminRole, tpl.id)).total).toBe(3);

      await openHistory(page);
      const list = dialogOf(page).getByRole('list', { name: 'Revisions' });
      await expect(list.getByRole('listitem')).toHaveCount(3);
      // Newest first; only the newest is Current; status is text, not colour.
      await expect(list.getByRole('listitem').first()).toContainText('Revision 3');
      await expect(list.getByRole('listitem').first()).toContainText('Current');
      await expect(list.getByText('Current', { exact: true })).toHaveCount(1);
      await expect(list.getByRole('listitem').first()).toContainText(/Just now|minute/);

      // View one, read-only.
      await revisionButton(page, 2).click();
      await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('admin', 2), { timeout: 30_000 });
      await expect(dialogOf(page).getByRole('textbox')).toHaveCount(0);

      // Restore the first, through the shared confirm dialog.
      const versionBefore = (await templateOf(tpl.id)).version;
      await revisionButton(page, 1).click();
      await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('admin', 1), { timeout: 30_000 });
      await dialogOf(page).getByRole('button', { name: 'Restore', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: /Restore revision 1\?/ });
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Revision 1 restored' })).toBeVisible({ timeout: 30_000 });

      // The live template says the restored text, a new version was written, and the
      // history is the same three revisions with the first now Current.
      const live = await templateOf(tpl.id);
      expect(live.subjectTemplate).toBe(subjectOf('admin', 1));
      expect(live.version).toBe(versionBefore + 1);
      const after = await revisionsOf(adminRole, tpl.id);
      expect(after.total).toBe(3);
      expect(after.items.find((r) => r.revision === 1)?.equalsCurrent).toBe(true);
      await expect(dialogOf(page).getByRole('list', { name: 'Revisions' }).getByText('Current', { exact: true })).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(dialogOf(page)).toHaveCount(0);
      await expect(subjectInput(page)).toHaveValue(subjectOf('admin', 1));

      // A reload shows the same, from the server.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(subjectInput(page)).toHaveValue(subjectOf('admin', 1), { timeout: 60_000 });
    });

    test('the current revision cannot be restored', async () => {
      const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
      await openEditor(page, tpl.id);
      await openHistory(page);
      await revisionButton(page, 1).click();
      await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('admin', 1), { timeout: 30_000 });
      await expect(dialogOf(page).getByRole('button', { name: 'Restore', exact: true })).toHaveCount(0);
    });
  });

  /* ========================================================== 2. ROLES ==== */

  test.describe('2 roles', () => {
    test('employee and manager cannot author, restore or read the history', async () => {
      const tpl = await makeTemplate('roles');
      const [first] = (await revisionsOf(adminRole, tpl.id)).items;
      for (const role of ['employee', 'manager'] as WorkRole[]) {
        const restore = await ws.raw(role, 'POST', `/api/notifications/email-templates/${tpl.id}/revisions/${first.id}/restore`, {});
        expect(restore.status, `${role} restore`).toBe(403);
        const edit = await ws.raw(role, 'PATCH', `/api/notifications/email-templates/${tpl.id}`, {
          subjectTemplate: subjectOf('roles', 9),
        });
        expect(edit.status, `${role} edit`).toBe(403);
        const history = await ws.raw(role, 'GET', `/api/notifications/email-templates/${tpl.id}/revisions`);
        expect(history.status, `${role} history`).toBe(403);
      }
      expect((await templateOf(tpl.id)).subjectTemplate).toBe(subjectOf('roles', 1));

      for (const role of ['employee', 'manager'] as WorkRole[]) {
        const page = await ws.open(role, `/settings/notifications/templates/${tpl.id}`);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await expect(page.getByRole('button', { name: 'History', exact: true }), `${role} sees no History`).toHaveCount(0);
        await ws.release(page);
      }
    });
  });

  /* ===================================================== 3. ENTITLEMENT === */

  test.describe('3 entitlement', () => {
    test('Starter refuses the restore, Growth allows it', async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to change the tenant plan');
      test.setTimeout(900_000);
      const tpl = await makeTemplate('plan');
      await ws.api(adminRole, 'PATCH', `/api/notifications/email-templates/${tpl.id}`, { subjectTemplate: subjectOf('plan', 2) });
      const first = (await revisionsOf(adminRole, tpl.id)).items.find((r) => r.revision === 1)!;
      const restorePath = `/api/notifications/email-templates/${tpl.id}/revisions/${first.id}/restore`;
      const accepted = async (want: boolean) =>
        expect
          .poll(
            async () => {
              const probe = await ws.raw(adminRole, 'PATCH', `/api/notifications/email-templates/${tpl.id}`, {
                name: `V4 ${RUN} plan`,
              });
              return probe.status < 300;
            },
            { timeout: 180_000, intervals: [5_000], message: `Template customization ${want ? 'offered' : 'withdrawn'} by the plan` },
          )
          .toBe(want);
      try {
        await setTenantPlan(A_SLUG, 'starter');
        await accepted(false);
        // Reading history stays open; restoring is refused with the catalog error.
        expect((await ws.raw(adminRole, 'GET', `/api/notifications/email-templates/${tpl.id}/revisions`)).status).toBe(200);
        const refused = await ws.raw(adminRole, 'POST', restorePath, {});
        expect(refused.status).toBe(403);
        expect(String(refused.body?.errorCode ?? refused.body?.code)).toMatch(/ENTITLED/);
        expect((await templateOf(tpl.id)).subjectTemplate).toBe(subjectOf('plan', 2));

        // The same refusal reaches the person in the dialog.
        const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
        await openEditor(page, tpl.id);
        await openHistory(page);
        await revisionButton(page, 1).click();
        await dialogOf(page).getByRole('button', { name: 'Restore', exact: true }).click();
        await page.getByRole('dialog', { name: /Restore revision 1\?/ }).getByRole('button', { name: 'Restore', exact: true }).click();
        await expect(dialogOf(page).getByRole('alert')).toBeVisible({ timeout: 30_000 });
        expect((await templateOf(tpl.id)).subjectTemplate).toBe(subjectOf('plan', 2));
        await ws.release(page);

        await setTenantPlan(A_SLUG, 'growth');
        await accepted(true);
        const allowed = await ws.raw(adminRole, 'POST', restorePath, {});
        expect(allowed.status).toBe(201);
        expect((await templateOf(tpl.id)).subjectTemplate).toBe(subjectOf('plan', 1));
      } finally {
        await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
        for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
      }
    });
  });

  /* ======================================================= 4. ISOLATION === */

  test.describe('4 isolation', () => {
    test('another tenant\'s template, revision and restore are 404', async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to seed a second tenant');
      const other = await seedForeignEmailTemplate(RUN);
      foreign.push(other);
      const base = `/api/notifications/email-templates/${other.templateId}`;
      expect((await ws.raw(adminRole, 'GET', `${base}/revisions`)).status).toBe(404);
      expect((await ws.raw(adminRole, 'GET', `${base}/revisions/${other.revisionId}`)).status).toBe(404);
      expect((await ws.raw(adminRole, 'POST', `${base}/revisions/${other.revisionId}/restore`, {})).status).toBe(404);

      // Our own template with the foreign revision id: not found either.
      const mine = await makeTemplate('iso');
      const own = `/api/notifications/email-templates/${mine.id}`;
      expect((await ws.raw(adminRole, 'GET', `${own}/revisions/${other.revisionId}`)).status).toBe(404);
      expect((await ws.raw(adminRole, 'POST', `${own}/revisions/${other.revisionId}/restore`, {})).status).toBe(404);
      expect((await templateOf(mine.id)).subjectTemplate).toBe(subjectOf('iso', 1));

      // The foreign template is not reachable through the editor either.
      const page = await ws.open(adminRole, `/settings/notifications/templates/${other.templateId}`);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await expect(page.getByRole('button', { name: 'History', exact: true })).toHaveCount(0);
      await expect(page.getByText('Foreign subject')).toHaveCount(0);
    });
  });

  /* ===================================================== 5. RESPONSIVE ==== */

  test.describe('5 responsive', () => {
    const VIEWPORTS = [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    let tpl: Template;

    test.beforeAll(async () => {
      tpl = await makeTemplate('responsive');
      await ws.api(adminRole, 'PATCH', `/api/notifications/email-templates/${tpl.id}`, { subjectTemplate: subjectOf('responsive', 2) });
    });

    for (const viewport of VIEWPORTS) {
      test(`editor and history dialog at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
        test.setTimeout(180_000);
        const page = await ws.contexts[adminRole].newPage();
        ws.pages.add(page);
        await page.setViewportSize(viewport);
        await page.goto(`${WEB}/settings/notifications/templates/${tpl.id}`, { waitUntil: 'domcontentloaded' });
        await expect(subjectInput(page)).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        expect(await scrollsSideways(page), 'the editor scrolls sideways').toBe(false);

        await openHistory(page);
        await revisionButton(page, 1).click();
        await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('responsive', 1), { timeout: 30_000 });
        const box = (await dialogOf(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height, 'dialog taller than the viewport').toBeLessThanOrEqual(viewport.height + 1);
        expect(await scrollsSideways(page), 'sideways with the dialog open').toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`history-${viewport.width}.png`) });
        await ws.release(page);
      });
    }
  });

  /* ========================================= 6. KEYBOARD AND ACCESSIBILITY */

  test.describe('6 keyboard and accessibility', () => {
    let tpl: Template;

    test.beforeAll(async () => {
      tpl = await makeTemplate('a11y');
      await ws.api(adminRole, 'PATCH', `/api/notifications/email-templates/${tpl.id}`, { subjectTemplate: subjectOf('a11y', 2) });
    });

    test('the editor and the open dialog have no blocking accessibility violations', async () => {
      test.setTimeout(240_000);
      const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
      await expect(subjectInput(page)).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await openHistory(page);
      await revisionButton(page, 1).click();
      await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('a11y', 1), { timeout: 30_000 });
      const violations = blocking(await auditPage(page));
      expect(violations, `history dialog\n${describeViolations(violations)}`).toEqual([]);
    });

    test('the dialog is focus-trapped and Escape closes it, returning focus to History', async () => {
      const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
      await expect(subjectInput(page)).toBeVisible({ timeout: 60_000 });
      const opener = page.getByRole('button', { name: 'History', exact: true });
      await expect(async () => {
        await opener.focus();
        await page.keyboard.press('Enter');
        await expect(dialogOf(page)).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      await expect(dialogOf(page).getByRole('list', { name: 'Revisions' })).toBeVisible({ timeout: 30_000 });
      for (let i = 0; i < 25; i += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
        expect(inside, `focus escaped the dialog on Tab ${i + 1}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialogOf(page)).toHaveCount(0);
      await expect(opener).toBeFocused();
    });

    test('a revision is selectable and restorable from the keyboard', async () => {
      const page = await ws.open(adminRole, `/settings/notifications/templates/${tpl.id}`);
      await expect(subjectInput(page)).toBeVisible({ timeout: 60_000 });
      await openHistory(page);
      await revisionButton(page, 1).focus();
      await page.keyboard.press('Enter');
      await expect(dialogOf(page).getByTestId('revision-subject')).toHaveText(subjectOf('a11y', 1), { timeout: 30_000 });
      const restore = dialogOf(page).getByRole('button', { name: 'Restore', exact: true });
      await restore.focus();
      await page.keyboard.press('Enter');
      const confirm = page.getByRole('dialog', { name: /Restore revision 1\?/ });
      await expect(confirm).toBeVisible();
      // Escape backs out of the confirmation without restoring.
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      expect((await templateOf(tpl.id)).subjectTemplate).toBe(subjectOf('a11y', 2));
    });
  });
});
