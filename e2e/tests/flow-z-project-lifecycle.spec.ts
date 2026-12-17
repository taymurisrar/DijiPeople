import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, choose, field, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  seedForeignDuties,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
  type ForeignDuties,
} from '../fixtures/work-database';

/**
 * Flow Z - project templates, the WBS, review and closure (DP-MASTER WP-06.S4) and
 * the timesheet-read lock fix (WP-06.S6), through the real UI of apps/web with the
 * persisted outcome asserted through the API beside every visible one.
 *
 *   1 ADMIN      - a template through the structured editor; apply it; the WBS
 *   2 EMPLOYEE   - sees only their own items; the rest is counted
 *   3 CLOSURE    - refused with open work, reassign, closed is read-only, reopen
 *   4 TIMESHEET  - read, read, then a second editor's save does not go stale (S6)
 *   5 ENTITLEMENT- Starter withdraws templates, Growth allows them
 *   6 ISOLATION  - another tenant's project is 404 over the API
 *   7 RESPONSIVE / KEYBOARD / AXE
 *
 * The seeded CEO user additionally holds System Admin and Manager for the run (templates,
 * apply-template and closure need project-lifecycle.create/update, which only the
 * administrators hold TENANT-wide; ITEM-0254, ADR-0034) and the extra roles are removed
 * afterwards. That journey user is therefore tenant-wide. The scoped path is exercised
 * separately, by the seeded Manager user (project-lifecycle at PARENT_CHILD_BUSINESS_UNIT:
 * only projects they manage, only templates they created). Environment as Flow R/S.
 */
const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const P = `E2E-Z ${RUN}`;
const CEO_EMAIL = process.env.E2E_WEB_CEO_EMAIL?.trim() || 'ceo@dijipeople.local';

/**
 * The System Admin role holds project-lifecycle.create/update but no work-items keys, so the
 * Work area (gated on work-items.read/write in the UI) is not shown to a pure admin.
 * The journey user therefore holds System Admin AND Manager, added as extra UserRole
 * rows and removed by id afterwards (the user's own roles are untouched).
 */
async function addRoles(slug: string, email: string, roleKeys: string[]) {
  const added = await withGuiDb(async (db) => {
    const tenant = await db.query('select id from "Tenant" where slug = $1', [slug]);
    const user = await db.query('select id from "User" where "tenantId" = $1 and email = $2', [tenant.rows[0].id, email]);
    const ids: string[] = [];
    for (const key of roleKeys) {
      const role = await db.query('select id from "Role" where "tenantId" = $1 and key = $2', [tenant.rows[0].id, key]);
      const held = await db.query('select 1 from "UserRole" where "userId" = $1 and "roleId" = $2', [user.rows[0].id, role.rows[0].id]);
      if (held.rowCount) continue;
      const row = await db.query(
        'insert into "UserRole" (id, "tenantId", "userId", "roleId", "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id',
        [tenant.rows[0].id, user.rows[0].id, role.rows[0].id],
      );
      ids.push(row.rows[0].id as string);
    }
    return ids;
  });
  return async () => {
    await withGuiDb((db) => db.query('delete from "UserRole" where id = any($1::text[])', [added]));
  };
}

let ws: Workspace;
const snapshots: EntitlementSnapshot[] = [];
let restoreRole: (() => Promise<void>) | null = null;
let foreign: ForeignDuties | null = null;
const projectIds: string[] = [];
const templateIds: string[] = [];

const dialogOf = (page: Page): Locator => page.getByRole('dialog');

async function openDialogWith(page: Page, opener: Locator) {
  await expect(async () => {
    await opener.click();
    await expect(dialogOf(page)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

async function newProject(name: string) {
  const created = (await ws.api('ceo', 'POST', '/api/projects', { name: `${P} ${name}`, status: 'ACTIVE' })) as { id: string };
  projectIds.push(created.id);
  return created.id;
}

const DEFINITION = {
  phases: [
    { name: `${P} Plan`, offsetDays: 7, tasks: [{ title: `${P} Scope`, estimateMinutes: 60 }, { title: `${P} Budget`, dependsOn: [0] }] },
    { name: `${P} Build`, tasks: [{ title: `${P} Implement`, dependsOn: [1] }] },
  ],
};

async function apiTemplate(name: string) {
  const t = (await ws.api('ceo', 'POST', '/api/project-templates', {
    key: `e2e-z-${RUN}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    definition: DEFINITION,
  })) as { id: string };
  templateIds.push(t.id);
  return t.id;
}

async function openWbs(page: Page) {
  await page.getByRole('radio', { name: 'Breakdown' }).click();
  await expect(page.getByRole('tree', { name: 'Work breakdown' })).toBeVisible({ timeout: 60_000 });
}

test.describe('Flow Z - project lifecycle', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset');
    test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL (role switch, plan changes)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, 'the API is not reachable');

    snapshots.push(await snapshotEntitlements(A_SLUG));
    await setTenantPlan(A_SLUG, 'enterprise');
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    // Switch BEFORE the session is taken: permissions are read per request anyway.
    restoreRole = await addRoles(A_SLUG, CEO_EMAIL, ['system-admin', 'manager']);
    await ws.signIn(browser, ['employee', 'manager', 'ceo']);
    const warm = await ws.contexts.ceo.newPage();
    for (const path of ['/projects', '/projects/templates']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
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
    const failures: string[] = [];
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (e) {
        failures.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    if (HAVE_DB) {
      await attempt('delete run rows', () =>
        withGuiDb(async (db) => {
          await db.query(`delete from "WorkItem" where "projectId" in (select id from "Project" where name like $1)`, [`${P}%`]);
          await db.query(`delete from "ProjectClosure" where "projectId" in (select id from "Project" where name like $1)`, [`${P}%`]);
          await db.query(`delete from "Project" where name like $1`, [`${P}%`]);
          await db.query(`delete from "ProjectTemplate" where name like $1`, [`${P}%`]);
        }),
      );
      if (foreign) await attempt('foreign tenant', () => foreign!.cleanup());
      if (restoreRole) await attempt('restore ceo role', () => restoreRole!());
      for (const s of snapshots) await attempt('restore entitlements', () => restoreEntitlements(s));
    }
    await ws?.close();
    expect(failures, `cleanup failures: ${failures.join('; ')}`).toEqual([]);
  });

  /* ============================================================ 1. ADMIN === */
  test.describe('1 admin', () => {
    test.describe.configure({ mode: 'serial' });
    let projectId = '';
    let templateId = '';

    test('builds a template in the structured editor', async () => {
      const page = await ws.open('ceo', '/projects/templates');
      await expect(page.getByRole('heading', { name: 'Project templates' }).first()).toBeVisible({ timeout: 60_000 });
      await openDialogWith(page, page.getByRole('button', { name: 'New template', exact: true }).first());
      const dialog = dialogOf(page);
      // Refused before any request.
      await dialog.getByRole('button', { name: 'Create template' }).click();
      await expect(dialog.getByRole('alert')).toContainText(/name/i);
      await field(dialog, 'Name').fill(`${P} UI template`);
      await field(dialog, 'Phase name').fill('Discovery');
      await field(dialog, 'Task 1 title').fill('Interview');
      await field(dialog, 'Estimate (minutes)').first().fill('90');
      await dialog.getByRole('button', { name: 'Add task' }).click();
      await field(dialog, 'Task 2 title').fill('Summarise');
      await dialog.getByRole('button', { name: 'Create template' }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByText(`${P} UI template`).first()).toBeVisible();
      const list = (await ws.api('ceo', 'GET', '/api/project-templates')) as { items: Array<{ id: string; name: string; definition: any }> };
      const row = list.items.find((t) => t.name === `${P} UI template`)!;
      expect(row.definition.phases[0].tasks.map((t: any) => t.title)).toEqual(['Interview', 'Summarise']);
      expect(row.definition.phases[0].tasks[0].estimateMinutes).toBe(90);
      templateIds.push(row.id);
      // Deactivate through the list, and it leaves the apply choices.
      await page.getByRole('button', { name: `Deactivate ${P} UI template` }).click();
      await expect(page.getByRole('button', { name: `Activate ${P} UI template` })).toBeVisible({ timeout: 30_000 });
      const after = (await ws.api('ceo', 'GET', '/api/project-templates')) as { items: Array<{ id: string }> };
      expect(after.items.map((t) => t.id)).not.toContain(row.id);
    });

    test('applies a template to a project and the WBS shows phases, tasks and dependencies', async () => {
      projectId = await newProject('lifecycle');
      templateId = await apiTemplate(`${P} full template`);
      const page = await ws.open('ceo', `/projects/${projectId}`);
      await openDialogWith(page, page.getByRole('button', { name: 'Create from template', exact: true }));
      const dialog = dialogOf(page);
      await choose(page, dialog, 'Template', `${P} full template`);
      await dialog.getByRole('button', { name: 'Create from template' }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 60_000 });
      const tree = page.getByRole('tree', { name: 'Work breakdown' });
      await expect(tree).toBeVisible({ timeout: 60_000 });
      await expect(tree.getByRole('treeitem', { name: new RegExp(`${P} Plan`) }).first()).toBeVisible();
      const row = (title: string) => tree.locator('[role="treeitem"]', { has: page.getByText(title, { exact: true }) });
      const budget = row(`${P} Budget`);
      await expect(budget).toContainText(`Blocked by ${P} Scope`);
      await expect(row(`${P} Implement`)).toContainText(`Blocked by ${P} Budget`);
      const items = (await ws.api('ceo', 'GET', `/api/work-items?projectId=${projectId}&take=100`)) as { total: number };
      expect(items.total).toBe(5);
    });

    test('the tree is operable from the keyboard', async () => {
      const page = await ws.open('ceo', `/projects/${projectId}`);
      await openWbs(page);
      const tree = page.getByRole('tree', { name: 'Work breakdown' });
      const first = tree.getByRole('treeitem').first();
      await first.focus();
      await expect(first).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('ArrowLeft');
      await expect(first).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('ArrowRight');
      await expect(first).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('ArrowDown');
      await expect(tree.getByRole('treeitem').nth(1)).toBeFocused();
      await page.keyboard.press('End');
      await expect(tree.getByRole('treeitem').last()).toBeFocused();
    });
  });

  /* ========================================================== 2. EMPLOYEE === */
  test.describe('2 employee', () => {
    test('sees only their own items in the WBS; the rest is counted, not named', async () => {
      const projectId = await newProject('scoped');
      const templateId = await apiTemplate(`${P} scoped template`);
      await ws.api('ceo', 'POST', `/api/projects/${projectId}/lifecycle/apply-template`, { templateId, runKey: `z-${RUN}-scoped` });
      const items = (await ws.api('ceo', 'GET', `/api/work-items?projectId=${projectId}&kind=TASK&take=100`)) as { items: Array<{ id: string; title: string }> };
      const scope = items.items.find((i) => i.title === `${P} Scope`)!;
      await ws.api('ceo', 'POST', `/api/work-items/${scope.id}/reassign`, { ownerEmployeeId: ws.employeeIds.employee });
      // An employee reads a project they are assigned to; their work scope is separate.
      await withGuiDb((db) =>
        db.query(
          `insert into "ProjectAssignment" (id, "tenantId", "projectId", "employeeId", "updatedAt") select gen_random_uuid()::text, p."tenantId", p.id, $2, now() from "Project" p where p.id = $1`,
          [projectId, ws.employeeIds.employee],
        ),
      );
      const page = await ws.open('employee', `/projects/${projectId}`);
      await openWbs(page);
      const tree = page.getByRole('tree', { name: 'Work breakdown' });
      await expect(tree.getByText(`${P} Scope`)).toBeVisible();
      await expect(tree.getByText(`${P} Budget`)).toHaveCount(0);
      await expect(tree.getByText(`${P} Implement`)).toHaveCount(0);
      await expect(page.getByText(/more items? you cannot see/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Close project' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Create from template' })).toHaveCount(0);
      const refused = await ws.raw('employee', 'POST', `/api/projects/${projectId}/lifecycle/closure/close`, { reviewNote: 'x', cancelOpen: true });
      expect(refused.status).toBe(403);
    });
  });

  /* ================================================= 2b. SCOPED MANAGER === */
  // ADR-0034: the Manager holds project-lifecycle.create/update below TENANT, so the
  // service narrows them to the projects they manage and the templates they created.
  test.describe('2b scoped manager', () => {
    test('runs the project they manage, is refused on one they do not, and cannot edit a template they did not create', async () => {
      // The Manager reads projects in their own business-unit subtree (the
      // projects read scope), so both projects are placed there: the refusal
      // under test must be the lifecycle scope (403), not a read-scope 404.
      const assign = (projectId: string) =>
        withGuiDb(async (db) => {
          await db.query(
            `update "Project" set "businessUnitId" = (select "businessUnitId" from "Employee" where id = $2) where id = $1`,
            [projectId, ws.employeeIds.manager],
          );
          await db.query(
            `insert into "ProjectAssignment" (id, "tenantId", "projectId", "employeeId", "updatedAt") select gen_random_uuid()::text, p."tenantId", p.id, $2, now() from "Project" p where p.id = $1`,
            [projectId, ws.employeeIds.manager],
          );
        });
      const mine = (await ws.api('ceo', 'POST', '/api/projects', {
        name: `${P} managed`,
        status: 'ACTIVE',
        projectManagerEmployeeId: ws.employeeIds.manager,
      })) as { id: string };
      projectIds.push(mine.id);
      const notMine = await newProject('not managed');
      await assign(mine.id);
      await assign(notMine);

      const own = await ws.raw('manager', 'POST', '/api/project-templates', {
        key: `e2e-z-${RUN}-mgr`,
        name: `${P} manager template`,
        definition: DEFINITION,
      });
      expect(own.status).toBe(201);
      expect(own.body?.canEdit).toBe(true);
      templateIds.push(own.body.id as string);

      const applied = await ws.raw('manager', 'POST', `/api/projects/${mine.id}/lifecycle/apply-template`, {
        templateId: own.body.id,
        runKey: `z-${RUN}-mgr`,
      });
      expect(applied.status).toBe(201);
      const refusedApply = await ws.raw('manager', 'POST', `/api/projects/${notMine}/lifecycle/apply-template`, {
        templateId: own.body.id,
        runKey: `z-${RUN}-mgr-no`,
      });
      expect(refusedApply.status).toBe(403);
      expect(refusedApply.body?.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
      const refusedClose = await ws.raw('manager', 'POST', `/api/projects/${notMine}/lifecycle/closure/close`, { reviewNote: 'x', cancelOpen: true });
      expect(refusedClose.status).toBe(403);
      expect(refusedClose.body?.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');

      // A template someone else created is theirs to edit; the Manager is refused.
      const theirs = await apiTemplate(`${P} ceo template`);
      const refusedEdit = await ws.raw('manager', 'PATCH', `/api/project-templates/${theirs}`, { name: 'hijack' });
      expect(refusedEdit.status).toBe(403);
      expect(refusedEdit.body?.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
    });
  });

  /* ========================================================== 3. CLOSURE === */
  test.describe('3 closure', () => {
    test.describe.configure({ mode: 'serial' });
    let projectId = '';

    test('is refused while work is open, succeeds after an explicit reassignment, then is read-only', async () => {
      projectId = await newProject('closure');
      const templateId = await apiTemplate(`${P} closure template`);
      await ws.api('ceo', 'POST', `/api/projects/${projectId}/lifecycle/apply-template`, { templateId, runKey: `z-${RUN}-closure` });
      const page = await ws.open('ceo', `/projects/${projectId}`);
      await openDialogWith(page, page.getByRole('button', { name: 'Close project', exact: true }));
      let dialog = dialogOf(page);
      await expect(dialog.getByText(/Open work: 5|Open work: 8/)).toBeVisible({ timeout: 30_000 });
      // Step 1: start the review. It saves the note and moves the closure to IN_REVIEW.
      await expect(dialog.getByRole('button', { name: 'Close project' })).toHaveCount(0);
      await expect(dialog.getByRole('combobox', { name: /^Open work/ })).toHaveCount(0);
      await field(dialog, 'Review note').fill('Handing over');
      await dialog.getByRole('button', { name: 'Start review' }).click();
      await expect(dialog.getByRole('button', { name: 'Close project' })).toBeVisible({ timeout: 30_000 });
      const review = await withGuiDb((db) => db.query(`select status::text as s, "reviewNote" as n from "ProjectClosure" where "projectId" = $1`, [projectId]));
      expect(review.rows[0]).toEqual({ s: 'IN_REVIEW', n: 'Handing over' });
      dialog = dialogOf(page);
      // Step 2: open work with no choice keeps confirm disabled, and the API refuses too.
      await expect(dialog.getByRole('button', { name: 'Close project' })).toBeDisabled();
      const refused = await ws.raw('ceo', 'POST', `/api/projects/${projectId}/lifecycle/closure/close`, { reviewNote: 'x' });
      expect(refused.status).toBe(409);
      expect(refused.body?.errorCode).toBe('PROJECT_CLOSE_OPEN_ITEMS');
      await choose(page, dialog, 'Open work', 'Reassign to a person');
      await choose(page, dialog, 'Reassign to', /Demo Employee/);
      await dialog.getByRole('button', { name: 'Close project' }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 60_000 });
      await expect(page.getByText('Closed', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Reopen project' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'New task' })).toHaveCount(0);
      const add = await ws.raw('ceo', 'POST', '/api/work-items', { kind: 'TASK', title: `${P} late`, projectId });
      expect(add.status).toBe(409);
      expect(add.body?.errorCode).toBe('PROJECT_CLOSED');
      const status = await withGuiDb((db) => db.query(`select status::text as s from "Project" where id = $1`, [projectId]));
      expect(status.rows[0].s).toBe('CLOSED');
    });

    test('reopening makes the project editable again', async () => {
      const page = await ws.open('ceo', `/projects/${projectId}`);
      await openDialogWith(page, page.getByRole('button', { name: 'Reopen project', exact: true }));
      await dialogOf(page).getByRole('button', { name: 'Reopen project' }).click();
      await expect(dialogOf(page)).toHaveCount(0, { timeout: 60_000 });
      await expect(page.getByRole('button', { name: 'Close project' })).toBeVisible({ timeout: 30_000 });
      const add = await ws.raw('ceo', 'POST', '/api/work-items', { kind: 'TASK', title: `${P} after reopen`, projectId });
      expect(add.status).toBe(201);
    });
  });

  /* ======================================================== 4. TIMESHEET === */
  test.describe('4 timesheet read (S6)', () => {
    test('read, read, then a save by the other editor is not stale; a real conflict still is', async () => {
      test.setTimeout(240_000);
      const now = new Date();
      const month = `?year=${now.getFullYear()}&month=${now.getMonth() + 1}`;
      const first = await ws.api('employee', 'GET', `/api/timesheets/mine/monthly${month}`);
      const second = await ws.api('employee', 'GET', `/api/timesheets/mine/monthly${month}`);
      await ws.api('employee', 'GET', `/api/timesheets/mine/monthly${month}`);
      const versions = (s: any) => JSON.stringify(s.weeks.map((w: any) => [w.id, w.version, w.days.map((d: any) => d.version)]));
      expect(versions(second)).toBe(versions(first));
      const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const usable = (d: any) => !d.isLocked && !d.isWeekend && !d.isHoliday && String(d.date).startsWith(prefix);
      const week = first.weeks.find((w: any) => w.canEdit && w.days.some(usable));
      test.skip(!week, 'the employee has no editable working day this month');
      const day = week.days.find(usable);
      const entry = (hours: string) => ({ hours, billable: false });
      const body = { weekVersion: week.version, days: [{ dayId: day.id, version: day.version, entries: [entry('1')] }] };
      const saved = await ws.raw('employee', 'PATCH', `/api/timesheets/${first.id}/weeks/${week.id}/entries`, body);
      // A project is required by the tenant policy; a 400 about it is not a stale copy.
      expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).not.toBe(409);
      if (saved.status < 300) {
        const stale = await ws.raw('employee', 'PATCH', `/api/timesheets/${first.id}/weeks/${week.id}/entries`, body);
        expect(stale.status).toBe(409);
      }
    });
  });

  /* ===================================================== 5. ENTITLEMENT ==== */
  test.describe('5 entitlement', () => {
    test('Starter withdraws templates; Growth allows them', async () => {
      test.setTimeout(900_000);
      const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => null);
      const enforced = Boolean(health?.entitlementEnforcement?.enforced);
      const offered = async (present: boolean) => {
        await expect
          .poll(async () => !String((await ws.raw('ceo', 'GET', '/work/meetings')).body).includes('not part of your current subscription'), {
            timeout: 180_000,
            intervals: [5_000],
          })
          .toBe(present);
      };
      try {
        await setTenantPlan(A_SLUG, 'growth');
        await offered(true);
        const ok = await ws.open('ceo', '/projects/templates');
        await expect(ok.getByRole('heading', { name: 'Project templates' }).first()).toBeVisible({ timeout: 60_000 });
        expect((await ws.raw('ceo', 'GET', '/api/project-templates')).status).toBe(200);
        await ws.release(ok);
        await setTenantPlan(A_SLUG, 'starter');
        await offered(false);
        const wall = await ws.open('ceo', '/projects/templates');
        await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
        await expect(wall.getByRole('button', { name: 'New template' })).toHaveCount(0);
        const api = await ws.raw('ceo', 'GET', '/api/project-templates');
        if (enforced) expect(api.status).toBe(403);
        else expect(api.status).toBe(200);
      } finally {
        await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
        for (const s of snapshots) await restoreEntitlements(s).catch(() => undefined);
        await offered(true).catch(() => undefined);
      }
    });
  });

  /* ======================================================== 6. ISOLATION ==== */
  test.describe('6 isolation', () => {
    test('another tenant project and template are 404', async () => {
      foreign = await seedForeignDuties(`z${RUN}`.toLowerCase(), ws.employeeIds.employee);
      const ids = await withGuiDb(async (db) => {
        const project = await db.query(
          `insert into "Project" (id, "tenantId", name, "updatedAt") values (gen_random_uuid()::text, $1, $2, now()) returning id`,
          [foreign!.tenantId, `${P} foreign`],
        );
        const template = await db.query(
          `insert into "ProjectTemplate" (id, "tenantId", key, name, definition, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, '{"phases":[]}', now()) returning id`,
          [foreign!.tenantId, `z-${RUN}`, `${P} foreign tpl`],
        );
        return { project: project.rows[0].id as string, template: template.rows[0].id as string };
      });
      for (const [path, method, body] of [
        [`/api/projects/${ids.project}/lifecycle/wbs`, 'GET', undefined],
        [`/api/projects/${ids.project}/lifecycle/closure`, 'GET', undefined],
        [`/api/projects/${ids.project}/lifecycle/closure/close`, 'POST', { reviewNote: 'x', cancelOpen: true }],
        [`/api/projects/${ids.project}/lifecycle/apply-template`, 'POST', { templateId: ids.template, runKey: `x-${RUN}-aaaa` }],
        [`/api/project-templates/${ids.template}`, 'GET', undefined],
      ] as const) {
        expect((await ws.raw('ceo', method, path, body)).status, `${method} ${path}`).toBe(404);
      }
      const page = await ws.open('ceo', `/projects/${ids.project}`);
      await expect(page.getByText(`${P} foreign`)).toHaveCount(0);
    });
  });

  /* ======================================== 7. RESPONSIVE, KEYBOARD, AXE ==== */
  test.describe('7 responsive and accessibility', () => {
    const VIEWPORTS = [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    let projectId = '';
    test.beforeAll(async () => {
      projectId = await newProject('responsive');
      const templateId = await apiTemplate(`${P} responsive template`);
      await ws.api('ceo', 'POST', `/api/projects/${projectId}/lifecycle/apply-template`, { templateId, runKey: `z-${RUN}-resp` });
    });

    for (const viewport of VIEWPORTS) {
      test(`the WBS, template editor and closure dialog fit at ${viewport.width}`, async ({}, testInfo) => {
        test.setTimeout(180_000);
        const page = await ws.contexts.ceo.newPage();
        ws.pages.add(page);
        await page.setViewportSize(viewport);
        await page.goto(`${WEB}/projects/${projectId}`, { waitUntil: 'domcontentloaded' });
        await openWbs(page);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        expect(await scrollsSideways(page), 'WBS scrolls sideways').toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`wbs-${viewport.width}.png`) });
        await openDialogWith(page, page.getByRole('button', { name: 'Close project', exact: true }));
        const box = (await dialogOf(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height).toBeLessThanOrEqual(viewport.height + 1);
        expect(await scrollsSideways(page)).toBe(false);
        await page.keyboard.press('Escape');
        await expect(dialogOf(page)).toHaveCount(0);

        await page.goto(`${WEB}/projects/templates`, { waitUntil: 'domcontentloaded' });
        await openDialogWith(page, page.getByRole('button', { name: 'New template', exact: true }).first());
        const editor = (await dialogOf(page).boundingBox())!;
        expect(editor.x + editor.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(await scrollsSideways(page)).toBe(false);
        await ws.release(page);
      });
    }

    test('no blocking accessibility violations; the dialog traps focus', async () => {
      test.setTimeout(240_000);
      const page = await ws.open('ceo', `/projects/${projectId}`);
      await openWbs(page);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const found = blocking(await auditPage(page));
      expect(found, describeViolations(found)).toEqual([]);
      const opener = page.getByRole('button', { name: 'Close project', exact: true });
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(dialogOf(page)).toBeVisible();
      for (let i = 0; i < 20; i += 1) {
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), `Tab ${i + 1}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialogOf(page)).toHaveCount(0);
      const tpl = await ws.open('ceo', '/projects/templates');
      await expect(tpl.getByRole('heading', { name: 'Project templates' }).first()).toBeVisible({ timeout: 60_000 });
      await tpl.waitForLoadState('networkidle').catch(() => undefined);
      const found2 = blocking(await auditPage(tpl));
      expect(found2, describeViolations(found2)).toEqual([]);
    });
  });
});
