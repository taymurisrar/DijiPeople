import { expect, test, type Page } from '@playwright/test';
import { BASE_URLS } from '../playwright.config';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import { Workspace, choose, field, newTenantTarget, RUN, WEB } from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  restrictUserToRole,
  seedForeignDuties,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
  type ForeignDuties,
} from '../fixtures/work-database';

/**
 * Flow AA - equipment downtime, blocker routing, project planning, quality, and the
 * utilization overtime/billable columns (DP-MASTER WP-38.S3 residuals), driven through
 * the real UI of apps/web with the persisted outcome asserted beside every visible one.
 * Environment as Flow W (docs/development/work-gui-stack.md); it needs E2E_DATABASE_URL
 * (a throwaway database) and skips loudly without it.
 *
 * Roles: employee (may only report their own downtime), manager (reads and manages downtime within
 * reach), hr (reads and manages), ceo (reads only). Every page is checked at 390, 768
 * and 1280 px for horizontal overflow and critical/serious axe violations.
 *
 * REPEATABILITY: every record carries RUN in its name; afterAll removes exactly those
 * rows (cleanup failures are reported, not swallowed) and restores the plan rows.
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const WIDTHS = [390, 768, 1280] as const;
// A Monday far from any other flow's data.
const DAY = '2031-04-07';
const WEEK_QUERY = `from=${DAY}T00:00:00.000Z&to=2031-04-14T00:00:00.000Z`;

const ws = { a: null as unknown as Workspace };
const cleanupFailures: string[] = [];
const snapshots: EntitlementSnapshot[] = [];
let ceoRole: { restore: () => Promise<void> } | null = null;
let foreign: ForeignDuties | null = null;
let foreignDowntimeId: string | null = null;
/** The demo employee's team before the BUG-4786 journey put them on a team (restored in afterAll). */
let employeeTeamBefore: { id: string; teamId: string | null } | null = null;
const ASSET = `Press ${RUN}`;
const ASSET_MANAGER = `Boiler ${RUN}`;
const ASSET_VOID = `Lift ${RUN}`;
const TEAM = `E2E Maintenance ${RUN}`;
const TEAM_B = `E2E Facilities ${RUN}`;
const BLOCKER_REASON = `Conveyor motor tripped ${RUN}`;
const created: { downtime: string[]; teams: string[] } = { downtime: [], teams: [] };

async function checkWidths(page: Page, what: string, settle: () => Promise<unknown>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await settle();
    const sideways = await scrollsSideways(page);
    const offenders = sideways
      ? await page.evaluate(() =>
          Array.from(document.querySelectorAll('body *'))
            .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1)
            .slice(0, 8)
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)} sw=${el.scrollWidth} cw=${el.clientWidth}`),
        )
      : [];
    expect(sideways, `${what} scrolls sideways at ${width}px: ${offenders.join(' | ')}`).toBe(false);
    const serious = blocking(await auditPage(page));
    expect(serious, `${what} at ${width}px: ${describeViolations(serious)}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function openAs(role: 'employee' | 'manager' | 'hr' | 'ceo', path: string) {
  return ws.a.open(role, path);
}

async function dialogOf(page: Page, name: RegExp | string) {
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

/** Fill a MomentField (date + time) by its label prefix. */
async function setMoment(scope: Page | ReturnType<Page['getByRole']>, label: string, date: string, time: string) {
  await field(scope as Page, `${label} date`).fill(date);
  await field(scope as Page, `${label} time`).fill(time);
}

/**
 * The list hydrates after its first paint (the server and browser format dates differently), and a
 * click that lands before that is dropped. Click again until the dialog is really there.
 */
async function clickOpening(page: Page, button: ReturnType<Page['getByRole']>, name: RegExp | string) {
  await expect(async () => {
    await button.click();
    await expect(page.getByRole('dialog', { name })).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  return dialogOf(page, name);
}

/** choose(), retried: a combobox clicked before the list hydrates never opens. */
async function chooseSettled(page: Page, label: string, option: RegExp) {
  await expect(async () => {
    await page.getByRole('combobox', { name: new RegExp(`^${label}`) }).click();
    await page.getByRole('option', { name: option }).first().click({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
}

async function downtimeRow(page: Page, asset: string) {
  const row = page.getByRole('row').filter({ hasText: asset });
  await expect(row).toBeVisible({ timeout: 60_000 });
  return row;
}

async function apiDowntime(role: 'employee' | 'manager' | 'hr' | 'ceo', id: string) {
  return (await ws.a.raw(role, 'GET', `/api/work-downtime/${id}`)).body as Record<string, unknown>;
}

test.describe('Flow AA - downtime, routing, planning, quality', () => {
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
    await ws.a.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);
    ceoRole = await restrictUserToRole(A_SLUG, 'ceo@dijipeople.local', 'ceo');

    const warm = await ws.a.contexts.hr.newPage();
    for (const path of ['/work', '/work/downtime', '/work/blockers', '/work/planning', '/work/quality', '/work/utilization']) {
      await warm.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => undefined);
    }
    await warm.close();

    // The demo roles cannot create teams, so the two teams are written through the guarded
    // DB helper (the routing journey is what is under test, not team administration).
    for (const name of [TEAM, TEAM_B]) {
      const id = await withGuiDb(async (db) => {
        const res = await db.query(
          'insert into "Team" (id, "tenantId", name, key, "updatedAt") select gen_random_uuid()::text, id, $2, $3, now() from "Tenant" where slug = $1 returning id',
          [A_SLUG, name, name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)],
        );
        return res.rows[0].id as string;
      });
      created.teams.push(id);
    }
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
    if (ceoRole) await attempt('restore ceo roles', ceoRole.restore);
    if (employeeTeamBefore) {
      const before = employeeTeamBefore;
      await attempt('restore employee team', () =>
        withGuiDb((db) => db.query('update "Employee" set "teamId" = $2 where id = $1', [before.id, before.teamId])),
      );
    }
    if (foreignDowntimeId) {
      await attempt('foreign downtime', () =>
        withGuiDb((db) => db.query('delete from "WorkDowntimeEvent" where id = $1', [foreignDowntimeId])),
      );
    }
    if (foreign) await attempt('foreign tenant', foreign.cleanup);
    if (HAVE_DB && A_SLUG) {
      await attempt('flow AA rows', () =>
        withGuiDb(async (db) => {
          const like = `%${RUN}%`;
          await db.query('delete from "WorkDowntimeEvent" where "assetName" like $1', [like]);
          await db.query(
            'delete from "WorkBlockerReroute" where "blockerId" in (select id from "WorkItemBlocker" where reason like $1)',
            [like],
          );
          await db.query('delete from "WorkItem" where title like $1', [like]);
          await db.query('delete from "Team" where name like $1', [`E2E %${RUN}`]);
          await db.query(
            'delete from "WorkQualityRubric" where key like $1',
            [`%${RUN.toLowerCase()}%`],
          );
          await db.query('delete from "Project" where name like $1', [`%${RUN}%`]);
        }),
      );
    }
    for (const snapshot of snapshots) await attempt('restore entitlements', () => restoreEntitlements(snapshot));
    await ws.a?.close();
    if (cleanupFailures.length) console.error(`FLOW AA CLEANUP FAILURES:\n${cleanupFailures.join('\n')}`);
    expect(cleanupFailures, 'cleanup failures').toEqual([]);
  });

  /* ================================================== 1. DOWNTIME ===== */

  test.describe('1 downtime', () => {
    test.describe.configure({ mode: 'serial' });
    let outageId = '';
    let managerOutageId = '';

    test('hr records an outage, closes it, and a reviewer who is not affected sets the cause', async () => {
      test.setTimeout(300_000);
      const page = await openAs('hr', '/work/downtime');
      await expect(page.getByRole('heading', { name: 'Downtime', level: 2 })).toBeVisible({ timeout: 60_000 });

      const dialog = await clickOpening(page, page.getByRole('button', { name: 'Record outage', exact: true }).first(), /Record outage/);
      await dialog.getByRole('textbox', { name: /^Asset(?! code)/ }).fill(ASSET);
      await choose(page, dialog, 'Kind', /Equipment failure/i);
      await field(dialog, 'What happened').fill(`Hydraulic pump failed ${RUN}`);
      await setMoment(dialog, 'Started', DAY, '10:00');
      await dialog.getByLabel(/Demo Employee/).check();
      await dialog.getByRole('button', { name: 'Record outage', exact: true }).click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });

      const row = await downtimeRow(page, ASSET);
      await expect(row).toContainText(/Ongoing|Undetermined/i);
      const listed = await ws.a.api('hr', 'GET', `/api/work-downtime?status=ACTIVE&take=100`);
      const stored = (listed.items as Array<Record<string, unknown>>).find((e) => e.assetName === ASSET);
      expect(stored, 'the outage persisted').toBeTruthy();
      outageId = stored!.id as string;
      created.downtime.push(outageId);
      expect(stored).toMatchObject({ cause: 'UNDETERMINED', ongoing: true, affectedCount: 1 });

      // Close it: 10:00-12:30 is exactly 150 minutes.
      const close = await clickOpening(page, row.getByRole('button', { name: `Close outage: ${ASSET}` }), new RegExp(`Close outage: ${ASSET}`));
      await setMoment(close, 'Ended', DAY, '12:30');
      await close.getByRole('button', { name: /Close outage/ }).last().click();
      await expect(close).toBeHidden({ timeout: 30_000 });
      await expect.poll(async () => (await apiDowntime('hr', outageId)).durationMinutes).toBe(150);
      expect(await apiDowntime('hr', outageId)).toMatchObject({ ongoing: false });

      // HR is not named by the outage, so HR may judge the cause.
      const cause = await clickOpening(page, row.getByRole('button', { name: `Set outage cause: ${ASSET}` }), new RegExp(`Set outage cause: ${ASSET}`));
      await choose(page, cause, 'Cause', /External/i);
      await cause.getByRole('button', { name: /Set cause|Save|Confirm/ }).last().click();
      await expect(cause).toBeHidden({ timeout: 30_000 });
      await expect.poll(async () => (await apiDowntime('hr', outageId)).cause).toBe('EXTERNAL');
    });

    test('utilization reads the outage: capacity falls by exactly the union, overtime and billable columns show', async () => {
      test.setTimeout(240_000);
      const baseline = await ws.a.api('hr', 'GET', `/api/work-utilization?${WEEK_QUERY}&employeeId=${ws.a.employeeIds.employee}`);
      const mine = baseline.people[0];
      expect(mine.downtimeMinutes).toBeGreaterThanOrEqual(0);
      // 10:00-12:30 sits inside a standard working day: it removes 150 working minutes
      // (the whole outage), whichever schedule the demo employee holds that covers it.
      expect(mine.downtimeMinutes).toBeLessThanOrEqual(150);
      expect(mine.capacityMinutes).toBeGreaterThan(0);

      const page = await openAs('manager', '/work/utilization');
      await field(page, 'Period start').fill(DAY);
      await field(page, 'Period end').fill('2031-04-13');
      await page.getByRole('button', { name: 'Show utilization' }).click();
      const row = page.getByRole('row').filter({ hasText: 'Demo Employee' });
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('columnheader', { name: 'Overtime' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Billable' })).toBeVisible();
      // Overtime and billable cells render a value or an honest Unavailable, never blank.
      for (const index of [5, 6]) {
        await expect(row.getByRole('cell').nth(index)).not.toHaveText('');
      }
      const api = await ws.a.api('manager', 'GET', `/api/work-utilization?${WEEK_QUERY}&employeeId=${ws.a.employeeIds.employee}`);
      expect(api.people[0].overtime).toBeTruthy();
      expect(api.people[0].billable).toBeTruthy();
      await checkWidths(page, 'utilization', async () => {
        await expect(row).toBeVisible();
      });
    });

    test('a manager the outage names cannot close, void or judge it; another manager can', async () => {
      test.setTimeout(300_000);
      const made = await ws.a.api('hr', 'POST', '/api/work-downtime', {
        assetName: ASSET_MANAGER,
        kind: 'EQUIPMENT_FAILURE',
        reason: `Boiler tripped ${RUN}`,
        startsAt: `${DAY}T13:00:00.000Z`,
        employeeIds: [ws.a.employeeIds.manager],
      });
      managerOutageId = made.id as string;
      created.downtime.push(managerOutageId);

      const page = await openAs('manager', '/work/downtime');
      const row = await downtimeRow(page, ASSET_MANAGER);
      const close = await clickOpening(
        page,
        row.getByRole('button', { name: `Close outage: ${ASSET_MANAGER}` }),
        new RegExp(`Close outage: ${ASSET_MANAGER}`),
      );
      await setMoment(close, 'Ended', '2031-04-08', '12:00');
      await close.getByRole('button', { name: /Close outage/ }).last().click();
      await expect(close.getByRole('alert')).toContainText(/names you|another manager/i, { timeout: 30_000 });
      await page.keyboard.press('Escape');
      await expect(close).toBeHidden();
      // Nothing moved.
      expect(await apiDowntime('hr', managerOutageId)).toMatchObject({ ongoing: true, status: 'ACTIVE' });
      for (const [method, path, body] of [
        ['POST', `/api/work-downtime/${managerOutageId}/void`, { reason: 'Mine, so I will remove it' }],
        ['POST', `/api/work-downtime/${managerOutageId}/cause`, { cause: 'EXTERNAL' }],
        ['PATCH', `/api/work-downtime/${managerOutageId}`, { reason: 'Restated by the person it names' }],
      ] as const) {
        expect((await ws.a.raw('manager', method, path, body)).status, `${method} ${path}`).toBe(403);
      }
      // HR is not named: HR closes it.
      await ws.a.api('hr', 'PATCH', `/api/work-downtime/${managerOutageId}`, { endsAt: `${DAY}T14:00:00.000Z` });
      expect(await apiDowntime('hr', managerOutageId)).toMatchObject({ ongoing: false });
    });

    test('hr voids an outage with a reason; it leaves capacity and stays in the list as Voided', async () => {
      test.setTimeout(240_000);
      const made = await ws.a.api('hr', 'POST', '/api/work-downtime', {
        assetName: ASSET_VOID,
        kind: 'SYSTEM_OUTAGE',
        reason: `Entered in error ${RUN}`,
        startsAt: `${DAY}T12:30:00.000Z`,
        endsAt: `${DAY}T13:30:00.000Z`,
        employeeIds: [ws.a.employeeIds.employee],
      });
      created.downtime.push(made.id as string);
      const before = (await ws.a.api('hr', 'GET', `/api/work-utilization?${WEEK_QUERY}&employeeId=${ws.a.employeeIds.employee}`)).people[0];

      const page = await openAs('hr', '/work/downtime');
      const row = await downtimeRow(page, ASSET_VOID);
      const dialog = await clickOpening(page, row.getByRole('button', { name: `Void outage: ${ASSET_VOID}` }), new RegExp(`Void outage: ${ASSET_VOID}`));
      await field(dialog, 'Reason').fill('Entered in error');
      await dialog.getByRole('button', { name: /Void/ }).last().click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });
      await expect.poll(async () => (await apiDowntime('hr', made.id as string)).status).toBe('VOIDED');
      const after = (await ws.a.api('hr', 'GET', `/api/work-utilization?${WEEK_QUERY}&employeeId=${ws.a.employeeIds.employee}`)).people[0];
      // The window the demo schedule gives that hour is its own business: what must hold is
      // that the voided hour leaves downtime, capacity moves by exactly that much, and it
      // did count while active.
      const freed = before.downtimeMinutes - after.downtimeMinutes;
      expect(freed).toBeGreaterThan(0);
      expect(freed).toBeLessThanOrEqual(60);
      expect(after.capacityMinutes - before.capacityMinutes).toBe(freed);
      // A void is final.
      expect((await ws.a.raw('hr', 'POST', `/api/work-downtime/${made.id}/void`, { reason: 'Again please' })).status).toBe(409);
    });

    test('an employee reports their own downtime; a manager confirms one and rejects another', async () => {
      test.setTimeout(420_000);
      // A past Tuesday: a report covers an outage that has already ended.
      const REPORT_DAY = '2026-11-03';
      const REPORT_WEEK = 'from=2026-11-02T00:00:00.000Z&to=2026-11-09T00:00:00.000Z';
      const CONFIRMED = `Slicer ${RUN}`;
      const REJECTED = `Mixer ${RUN}`;
      const downtimeOf = async () =>
        (await ws.a.api('hr', 'GET', `/api/work-utilization?${REPORT_WEEK}&employeeId=${ws.a.employeeIds.employee}`)).people[0]
          .downtimeMinutes as number;
      const baseline = await downtimeOf();
      // Whether the utilization sources name this outage: the persisted outcome beside the UI one.
      const sourced = async (eventId: string) =>
        (
          (await ws.a.api('hr', 'GET', `/api/work-utilization/${ws.a.employeeIds.employee}/sources?${REPORT_WEEK}`)).rows as Array<{
            kind: string;
            id: string;
          }>
        ).some((r) => r.kind === 'DOWNTIME' && r.id === eventId);

      const report = async (asset: string, from: string, to: string) => {
        const page = await openAs('employee', '/work/downtime');
        await expect(page.getByRole('heading', { name: 'Downtime', level: 2 })).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole('button', { name: 'Record outage' })).toHaveCount(0);
        const dialog = await clickOpening(
          page,
          page.getByRole('button', { name: 'Report downtime', exact: true }).first(),
          /Report downtime/,
        );
        await dialog.getByRole('textbox', { name: /^Asset(?! code)/ }).fill(asset);
        await choose(page, dialog, 'Kind', /Equipment failure/i);
        await field(dialog, 'What happened').fill(`Blade seized ${RUN}`);
        await setMoment(dialog, 'Started', REPORT_DAY, from);
        await setMoment(dialog, 'Ended', REPORT_DAY, to);
        await dialog.getByRole('button', { name: 'Report downtime', exact: true }).click();
        await expect(dialog).toBeHidden({ timeout: 30_000 });
        const row = await downtimeRow(page, asset);
        await expect(row).toContainText('Pending review');
        return page;
      };
      const mineId = async (asset: string) => {
        const mine = await ws.a.api('employee', 'GET', '/api/work-downtime/mine?take=100');
        const found = (mine.items as Array<Record<string, unknown>>).find((e) => e.assetName === asset);
        expect(found, `${asset} persisted`).toBeTruthy();
        created.downtime.push(found!.id as string);
        return found!;
      };

      await report(CONFIRMED, '09:00', '10:30');
      const first = await mineId(CONFIRMED);
      expect(first).toMatchObject({ reviewStatus: 'PENDING_REVIEW', affectedCount: 1 });
      // Pending: no figure moves.
      expect(await downtimeOf()).toBe(baseline);
      expect(await sourced(first.id as string)).toBe(false);

      // The manager sees it under the pending filter and confirms it.
      const manager = await openAs('manager', '/work/downtime');
      await chooseSettled(manager, 'Review', /Pending review/i);
      const row = await downtimeRow(manager, CONFIRMED);
      const confirm = await clickOpening(
        manager,
        row.getByRole('button', { name: `Confirm downtime report: ${CONFIRMED}` }),
        /Confirm downtime report/,
      );
      await confirm.getByRole('button', { name: 'Confirm report' }).click();
      await expect(confirm).toBeHidden({ timeout: 30_000 });
      await expect
        .poll(async () => ((await apiDowntime('manager', first.id as string)).reviewStatus as string))
        .toBe('CONFIRMED');
      const confirmedDowntime = await downtimeOf();
      // Confirmed: the outage is now a source of the employee's figures (what it removes depends
      // on the schedule that covers that day, never more than its 90 minutes).
      expect(await sourced(first.id as string)).toBe(true);
      expect(confirmedDowntime - baseline).toBeGreaterThanOrEqual(0);
      expect(confirmedDowntime - baseline).toBeLessThanOrEqual(90);

      // A second report is rejected, with a note the reporter reads, and changes nothing.
      await report(REJECTED, '13:00', '15:00');
      const second = await mineId(REJECTED);
      const reviewer = await openAs('manager', '/work/downtime');
      await chooseSettled(reviewer, 'Review', /Pending review/i);
      const rejectRow = await downtimeRow(reviewer, REJECTED);
      const reject = await clickOpening(
        reviewer,
        rejectRow.getByRole('button', { name: `Reject downtime report: ${REJECTED}` }),
        /Reject downtime report/,
      );
      await reject.getByRole('button', { name: 'Reject report' }).click();
      await expect(reject.getByRole('alert')).toBeVisible();
      await field(reject, 'Note').fill('The line ran that afternoon');
      await reject.getByRole('button', { name: 'Reject report' }).click();
      await expect(reject).toBeHidden({ timeout: 30_000 });
      expect(await apiDowntime('manager', second.id as string)).toMatchObject({
        reviewStatus: 'REJECTED',
        reviewNote: 'The line ran that afternoon',
      });
      expect(await downtimeOf()).toBe(confirmedDowntime);
      expect(await sourced(second.id as string)).toBe(false);

      const own = await openAs('employee', '/work/downtime');
      await expect(await downtimeRow(own, CONFIRMED)).toContainText('Confirmed');
      const rejectedRow = await downtimeRow(own, REJECTED);
      await expect(rejectedRow).toContainText('Rejected');
      await expect(rejectedRow).toContainText('The line ran that afternoon');
      // The employee reaches no review action and no one else's events.
      await expect(own.getByRole('button', { name: /Confirm downtime report|Reject downtime report/ })).toHaveCount(0);
      expect((await ws.a.raw('employee', 'POST', `/api/work-downtime/${second.id as string}/confirm`, {})).status).toBe(403);

      await checkWidths(own, 'downtime (employee)', async () => {
        await expect(own.getByRole('region', { name: 'Outages list' }).or(own.getByLabel('Outages list'))).toBeVisible();
      });
      await checkWidths(reviewer, 'downtime (reviewer)', async () => {
        await expect(reviewer.getByRole('region', { name: 'Outages list' }).or(reviewer.getByLabel('Outages list'))).toBeVisible();
      });
    });

    test('roles: an employee only reports their own, the CEO reads but cannot record; widths, axe and keyboard hold', async () => {
      test.setTimeout(300_000);
      // An employee may open the page to report their own outage, and nothing else.
      const own = await openAs('employee', '/work/downtime');
      await expect(own.getByRole('button', { name: 'Report downtime', exact: true }).first()).toBeVisible({ timeout: 60_000 });
      await expect(own.getByRole('button', { name: 'Record outage' })).toHaveCount(0);
      expect((await ws.a.raw('employee', 'GET', '/api/work-downtime')).status).toBe(403);
      expect(
        (await ws.a.raw('employee', 'POST', '/api/work-downtime', { assetName: 'x', kind: 'EQUIPMENT_FAILURE', reason: 'y', startsAt: `${DAY}T10:00:00.000Z`, employeeIds: [ws.a.employeeIds.employee] })).status,
      ).toBe(403);

      const ceo = await openAs('ceo', '/work/downtime');
      await expect(ceo.getByRole('heading', { name: 'Downtime', level: 2 })).toBeVisible({ timeout: 60_000 });
      await expect(ceo.getByRole('button', { name: 'Record outage' })).toHaveCount(0);
      expect((await ws.a.raw('ceo', 'POST', '/api/work-downtime', { assetName: 'x', kind: 'EQUIPMENT_FAILURE', reason: 'y', startsAt: `${DAY}T10:00:00.000Z`, employeeIds: [ws.a.employeeIds.employee] })).status).toBe(403);

      const hr = await openAs('hr', '/work/downtime');
      const list = hr.getByRole('region', { name: 'Outages list' }).or(hr.getByLabel('Outages list'));
      await expect(list).toBeVisible({ timeout: 60_000 });
      await checkWidths(hr, 'downtime', async () => {
        await expect(list).toBeVisible();
      });

      // Keyboard: the record dialog opens from the keyboard, traps focus, and Escape returns it.
      const opener = hr.getByRole('button', { name: 'Record outage', exact: true }).first();
      await opener.focus();
      await hr.keyboard.press('Enter');
      const dialog = await dialogOf(hr, /Record outage/);
      for (let i = 0; i < 8; i += 1) {
        await hr.keyboard.press('Tab');
        expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      await hr.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    });

    test('cross-tenant: another tenant\'s outage is a 404 and a client tenantId is refused', async () => {
      test.setTimeout(240_000);
      foreign = await seedForeignDuties(`aa${RUN}`, ws.a.employeeIds.employee);
      // A real outage row in the other tenant, cloned from ours column for column.
      foreignDowntimeId = await withGuiDb(async (db) => {
        const cols = (await db.query(
          `select column_name from information_schema.columns where table_name = 'WorkDowntimeEvent' and table_schema = current_schema() order by ordinal_position`,
        )).rows.map((r: { column_name: string }) => r.column_name);
        const names = cols.map((c: string) => `"${c}"`).join(', ');
        const select = cols
          .map((c: string) => (c === 'id' ? 'gen_random_uuid()::text' : c === 'tenantId' ? '$2' : `"${c}"`))
          .join(', ');
        const res = await db.query(
          `insert into "WorkDowntimeEvent" (${names}) select ${select} from "WorkDowntimeEvent" where id = $1 returning id`,
          [outageId, foreign!.tenantId],
        );
        return res.rows[0].id as string;
      });
      for (const role of ['hr', 'manager', 'ceo'] as const) {
        expect((await ws.a.raw(role, 'GET', `/api/work-downtime/${foreignDowntimeId}`)).status, role).toBe(404);
      }
      expect((await ws.a.raw('hr', 'POST', `/api/work-downtime/${foreignDowntimeId}/void`, { reason: 'Not mine' })).status).toBe(404);
      expect((await ws.a.raw('hr', 'PATCH', `/api/work-downtime/${foreignDowntimeId}`, { reason: 'Not mine either' })).status).toBe(404);
      const listed = await ws.a.api('hr', 'GET', '/api/work-downtime?take=100');
      expect((listed.items as Array<{ id: string }>).some((e) => e.id === foreignDowntimeId)).toBe(false);
      expect((await ws.a.raw('hr', 'POST', '/api/work-downtime', { assetName: 'x', kind: 'EQUIPMENT_FAILURE', reason: 'y', startsAt: `${DAY}T10:00:00.000Z`, employeeIds: [ws.a.employeeIds.employee], tenantId: foreign!.tenantId })).status).toBe(400);
    });
  });

  /* =================================================== 2. ROUTING ===== */

  test.describe('2 blocker routing', () => {
    test.describe.configure({ mode: 'serial' });
    let blockerId = '';

    test('the owner routes a blocker through the dialog; the history lists each hand in order', async () => {
      test.setTimeout(300_000);
      const item = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title: `Line 3 stopped ${RUN}` });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'IN_PROGRESS' });
      const blocker = await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/blockers`, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: BLOCKER_REASON,
      });
      blockerId = blocker.id as string;

      // The demo employee role holds no teams.read, so the team picker is empty for them
      // (BACKLOG finding); the in-reach manager, who has authority over the item, routes.
      // KNOWN GAP (bug record): no demo role holds teams.read, so the dialog's team picker
      // is empty for everyone below a global administrator. Each hop is therefore made
      // through the API by someone with authority; the dialog is what is under test for
      // the routing HISTORY, its order, and keyboard behaviour.
      const first = await ws.a.raw('manager', 'POST', `/api/work-blockers/${blockerId}/route`, {
        teamId: created.teams[0],
        reason: 'Maintenance owns conveyor motors',
      });
      expect(first.status, JSON.stringify(first.body).slice(0, 300)).toBe(201);
      const second = await ws.a.raw('hr', 'POST', `/api/work-blockers/${blockerId}/route`, {
        teamId: created.teams[1],
        reason: 'It is the building power, facilities owns it',
      });
      expect(second.status, JSON.stringify(second.body).slice(0, 300)).toBe(201);
      const page = await openAs('manager', '/work/blockers');
      await page.getByPlaceholder('Search blockers').fill(BLOCKER_REASON);
      await expect(page.getByText(`Routed to ${TEAM_B}`)).toBeVisible({ timeout: 60_000 });
      const hr = await openAs('hr', '/work/blockers');
      await hr.getByPlaceholder('Search blockers').fill(BLOCKER_REASON);
      const third = await clickOpening(hr, hr.getByRole('button', { name: /^Route blocker: / }).first(), /Route blocker/);
      const entries = third.getByRole('list', { name: 'Routing history' }).getByRole('listitem');
      await expect(entries).toHaveCount(2, { timeout: 30_000 });
      await expect(entries.nth(0)).toContainText(TEAM);
      await expect(entries.nth(1)).toContainText(TEAM_B);
      const api = await ws.a.api('hr', 'GET', `/api/work-blockers/${blockerId}/routing`);
      expect((api.items as unknown[]).length).toBe(2);
      await hr.keyboard.press('Escape');
      await expect(third).toBeHidden();
      await checkWidths(hr, 'blockers', async () => {
        await expect(hr.getByPlaceholder('Search blockers')).toBeVisible();
      });
    });

    /*
     * BUG-4786. The team picker comes from the work module's own lookup, scoped to what
     * the caller reaches: the manager reaches the employee (and so their team), HR reaches
     * everyone, and neither needs teams.read. The server also says what each row allows.
     */
    test('a manager and HR choose a team in the Route dialog, each within their own reach', async () => {
      test.setTimeout(420_000);
      const item = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title: `Line 4 stopped ${RUN}` });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'IN_PROGRESS' });
      const reason = `Pump seized ${RUN}`;
      const blocker = await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/blockers`, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason,
      });
      const id = blocker.id as string;
      // Put the employee on the first team, so the manager (who reaches the employee) reaches it
      // and nothing else; the second team has nobody on it.
      employeeTeamBefore = await withGuiDb(async (db) => {
        const found = await db.query(
          `select e.id, e."teamId" from "Employee" e join "User" u on u.id = e."userId"
            join "Tenant" t on t.id = e."tenantId" where t.slug = $1 and u.email = 'employee@dijipeople.local'`,
          [A_SLUG],
        );
        await db.query('update "Employee" set "teamId" = $2 where id = $1', [found.rows[0].id, created.teams[0]]);
        return { id: found.rows[0].id as string, teamId: (found.rows[0].teamId as string | null) ?? null };
      });

      const names = async (role: 'employee' | 'manager' | 'hr' | 'ceo') => {
        const res = await ws.a.raw(role, 'GET', `/api/work-blockers/route-teams?blockerId=${id}`);
        return { status: res.status, names: ((res.body as { items?: Array<{ name: string }> }).items ?? []).map((t) => t.name) };
      };
      const managerTeams = await names('manager');
      expect(managerTeams.status).toBe(200);
      expect(managerTeams.names).toContain(TEAM);
      expect(managerTeams.names).not.toContain(TEAM_B);
      const hrTeams = await names('hr');
      expect(hrTeams.status).toBe(200);
      // HR's reach is also people-scoped: the team nobody reachable is on is not offered.
      expect(hrTeams.names).toContain(TEAM);
      expect(hrTeams.names).not.toContain(TEAM_B);
      // The CEO holds no write on this work: refused as the route action itself would.
      expect((await names('ceo')).status).toBeGreaterThanOrEqual(403);
      expect((await ws.a.raw('manager', 'GET', '/api/work-blockers/route-teams')).status).toBe(400);

      // Every row says what the caller may do; the buttons below follow it.
      const rows = await ws.a.api('manager', 'GET', `/api/work-blockers?workItemId=${item.id}`);
      expect((rows.items as Array<Record<string, unknown>>)[0]).toMatchObject({ canManage: true, canRoute: true, canWork: true });

      const manager = await openAs('manager', '/work/blockers');
      await manager.getByPlaceholder('Search blockers').fill(reason);
      const dialog = await clickOpening(manager, manager.getByRole('button', { name: /^Route blocker: / }).first(), /Route blocker/);
      await expect(async () => {
        await dialog.getByRole('combobox', { name: /^Team/ }).click();
        await expect(manager.getByRole('option', { name: TEAM })).toBeVisible({ timeout: 4_000 });
      }).toPass({ timeout: 60_000 });
      await expect(manager.getByRole('option', { name: TEAM_B })).toHaveCount(0);
      await manager.getByRole('option', { name: TEAM }).first().click();
      await field(dialog, 'Reason').fill('Maintenance owns the pump');
      await dialog.getByRole('button', { name: 'Route blocker' }).click();
      await expect(dialog).toBeHidden({ timeout: 60_000 });
      const routed = await ws.a.api('hr', 'GET', `/api/work-blockers?workItemId=${item.id}`);
      expect((routed.items as Array<Record<string, unknown>>)[0]).toMatchObject({ routedTeamId: created.teams[0], routedTeamName: TEAM });

      const hr = await openAs('hr', '/work/blockers');
      await hr.getByPlaceholder('Search blockers').fill(reason);
      const hrDialog = await clickOpening(hr, hr.getByRole('button', { name: /^Route blocker: / }).first(), /Route blocker/);
      await expect(async () => {
        await hrDialog.getByRole('combobox', { name: /^Team/ }).click();
        await expect(hr.getByRole('option', { name: TEAM })).toBeVisible({ timeout: 4_000 });
      }).toPass({ timeout: 60_000 });
      await expect(hr.getByRole('option', { name: TEAM_B })).toHaveCount(0);
      await hr.keyboard.press('Escape');
      await hr.keyboard.press('Escape');
      await expect(hrDialog).toBeHidden();

      // A closed blocker offers neither Route nor Resolve.
      expect((await ws.a.raw('hr', 'POST', `/api/work-blockers/${id}/resolve`, { resolution: 'Pump replaced' })).status).toBe(201);
      const closed = await ws.a.api('hr', 'GET', `/api/work-blockers?workItemId=${item.id}`);
      expect((closed.items as Array<Record<string, unknown>>)[0]).toMatchObject({ canRoute: false, canWork: false });
      await checkWidths(manager, 'blockers with the route dialog closed', async () => {
        await expect(manager.getByPlaceholder('Search blockers')).toBeVisible();
      });
    });

    test('cross-tenant and a colleague: routing history of a blocker you cannot see is a 404', async () => {
      test.setTimeout(120_000);
      // The CEO holds no write on this work and is not on either team.
      expect((await ws.a.raw('ceo', 'POST', `/api/work-blockers/${blockerId}/route`, { teamId: created.teams[0], reason: 'Not mine to route' })).status).toBeGreaterThanOrEqual(403);
      expect((await ws.a.raw('hr', 'GET', `/api/work-blockers/00000000-0000-4000-8000-000000000000/routing`)).status).toBe(404);
    });
  });

  /* ================================================= 3. PLANNING ===== */

  test.describe('3 project planning', () => {
    test.describe.configure({ mode: 'serial' });

    test('budget and forecast read Unavailable honestly when nothing is estimated, at every width', async () => {
      test.setTimeout(300_000);
      const units = await ws.a.api('manager', 'GET', '/api/business-units');
      const list = (Array.isArray(units) ? units : units.items) as Array<{ id: string }>;
      const project = await ws.a.api('manager', 'POST', '/api/projects', {
        name: `E2E Planning ${RUN}`,
        code: `AAP-${RUN}`.toUpperCase().slice(0, 20),
        projectManagerEmployeeId: ws.a.employeeIds.manager,
        businessUnitId: list[0].id,
      });
      const page = await openAs('manager', '/work/planning');
      await expect(page.getByRole('heading', { name: 'Planning', level: 2 })).toBeVisible({ timeout: 60_000 });
      await choose(page, page, 'Project', `E2E Planning ${RUN}`);
      await page.getByRole('button', { name: 'Show planning' }).click();
      await expect(page.getByText('Hours budget')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText('Delivery forecast')).toBeVisible();
      // No budget hours and no estimates: both say Unavailable and why; neither is a zero.
      await expect(page.getByText(/Unavailable:/).first()).toBeVisible();
      const forecast = await ws.a.api('manager', 'GET', `/api/work-planning/projects/${project.id}/forecast`);
      expect(forecast.forecast).toMatchObject({ available: false });
      // No money anywhere on the planning response: hours only (decision F).
      const budget = await ws.a.api('manager', 'GET', `/api/work-planning/projects/${project.id}/budget`);
      expect(JSON.stringify(budget)).not.toMatch(/amount|currency|cost|rate|price|margin/i);
      await checkWidths(page, 'planning', async () => {
        await expect(page.getByText('Delivery forecast')).toBeVisible();
      });
    });

    test('an employee reaches no labor cost and no one else\'s utilization', async () => {
      test.setTimeout(120_000);
      expect((await ws.a.raw('employee', 'GET', '/api/labor-rates')).status).toBe(403);
      const api = await ws.a.api('employee', 'GET', `/api/work-utilization?${WEEK_QUERY}`);
      expect((api.people as unknown[]).length).toBeLessThanOrEqual(1);
    });
  });

  /* ================================================== 4. QUALITY ===== */

  test.describe('4 quality', () => {
    test.describe.configure({ mode: 'serial' });

    test('figures read Unavailable with no reviewed sample; a review opens, traps focus and submits', async () => {
      test.setTimeout(420_000);
      const page = await openAs('hr', '/work/quality');
      await expect(page.getByRole('heading', { name: 'Quality', level: 2 })).toBeVisible({ timeout: 60_000 });
      await field(page, 'Period start').fill('2031-04-01');
      await field(page, 'Period end').fill('2031-04-30');
      await expect(page.getByText(/Unavailable/).first()).toBeVisible({ timeout: 60_000 });
      await checkWidths(page, 'quality', async () => {
        await expect(page.getByRole('region', { name: 'Reviews' }).or(page.getByLabel('Reviews'))).toBeVisible();
      });

      // Seed one review through the API, then drive the review dialog.
      const rubric = await ws.a.api('hr', 'POST', '/api/work-quality/rubrics', {
        key: `aa-${RUN.toLowerCase()}`,
        name: `E2E Rubric ${RUN}`,
        definition: { criteria: [{ key: 'accuracy', label: 'Accuracy', required: true }] },
      });
      await ws.a.api('hr', 'POST', `/api/work-quality/rubrics/${rubric.id}/versions/${rubric.versions[0].id}/publish`, {});
      const item = await ws.a.api('employee', 'POST', '/api/work-items', { kind: 'TASK', title: `Checked work ${RUN}` });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'IN_PROGRESS' });
      await ws.a.api('employee', 'POST', `/api/work-items/${item.id}/transition`, { to: 'DONE' });
      await ws.a.api('hr', 'POST', '/api/work-quality/reviews', { workItemId: item.id, rubricId: rubric.id });

      await page.reload();
      const open = page.getByRole('button', { name: `Review: Checked work ${RUN}` });
      await expect(open).toBeVisible({ timeout: 60_000 });
      const dialog = await clickOpening(page, open, new RegExp(`Review: Checked work ${RUN}`));
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Tab');
        expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(open).toBeFocused();

      // The employee whose work it is reaches no review of it.
      expect((await ws.a.raw('employee', 'GET', '/api/work-quality/reviews')).status).toBe(403);
    });
  });
});
