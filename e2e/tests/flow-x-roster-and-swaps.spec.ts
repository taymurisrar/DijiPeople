// REPEATABILITY: every shift template, roster entry, swap, open shift and approved
// leave this flow creates belongs to the demo employee, manager and HR user, carries
// the run tag, or sits on dates well ahead of today; afterAll removes exactly those
// rows (and the work items it created are archived) and restores the tenant's plan
// rows from a snapshot. Nothing else in the tenant is read for its absence.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { auditPage, blocking, describeViolations, scrollsSideways } from '../fixtures/accessibility';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  type EntitlementSnapshot,
} from '../fixtures/work-database';
import {
  OTHER_SLUG,
  OTHER_WEB,
  RUN,
  WEB,
  Workspace,
  alertText,
  escapeRe,
  field,
  newTenantTarget,
  ymd,
} from '../fixtures/work-hardening';
import {
  auditRows,
  insertApprovedLeave,
  seedForeignRoster,
  seedRosterShifts,
  type RosterSeed,
} from '../fixtures/work-roster';
import { workPassword, workTenant } from '../fixtures/work-sessions';
import { BASE_URLS } from '../playwright.config';

/**
 * Flow X - the roster calendar, open shifts and shift swaps (WP-09.S3), driven
 * through the real UI of apps/web with an assertion on the API outcome next to every
 * UI one.
 *
 *   1 EMPLOYEE      - sees own roster, requests a swap; counterpart accepts; HR approves;
 *                     both calendars show the exchange and work-load capacity moves by it
 *   2 INVALIDATED   - leave approved after the swap was agreed: rejected with the reason
 *   3 OPEN SHIFTS   - two employees claim at once, exactly one wins, the other is told why
 *   4 MANAGER       - assigns, is refused an overnight overlap with the server's words, clears
 *   5 LEAVE         - needs the governed exception (HR only), with a reason, audited
 *   6 ENTITLEMENT   - a Starter tenant has no Roster; Growth does
 *   7 CROSS-TENANT  - another tenant's ids answer 404 in every direction
 *   8 RESPONSIVE    - 390 / 768 / 1280, no sideways scroll, dialogs fit
 *   9 ACCESSIBILITY - axe, grid cells reachable from the keyboard, dialog focus trap
 *
 * Environment: the same as Flow R/S/T. `node scripts/work-gui-stack.mjs env --export`
 * prints it; E2E_DATABASE_URL is required (shifts, leave and plans are written there).
 */

const SHOTS = join(__dirname, '..', 'test-results', 'flow-x');
const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());

const ws = { a: null as unknown as Workspace, b: null as unknown as Workspace };
const cleanups: Array<{ what: string; run: () => Promise<unknown> }> = [];
let snapshot: EntitlementSnapshot | null = null;
let seed: RosterSeed;

/** A Monday at least two weeks out, so nothing in the tenant's own data is on these days. */
function mondayAhead(minDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + minDays);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  return ymd(0, d);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return ymd(0, d);
}

const MON = mondayAhead(14);
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
const FRI = addDays(MON, 4);
const SAT = addDays(MON, 5);

/** Whole weeks between the Monday of today's week and the Monday of `date`'s. */
function weeksAhead(date: string): number {
  const monday = (d: Date) => {
    const copy = new Date(d);
    copy.setHours(12, 0, 0, 0);
    copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7));
    return copy;
  };
  const a = monday(new Date());
  const b = monday(new Date(`${date}T12:00:00`));
  return Math.round((b.getTime() - a.getTime()) / (7 * 86_400_000));
}

const names: Record<'employee' | 'manager' | 'hr', string> = { employee: '', manager: '', hr: '' };
const eid = (role: 'employee' | 'manager' | 'hr') => ws.a.employeeIds[role];

async function shoot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function pickView(page: Page, name: string) {
  const radio = page.getByRole('radio', { name });
  await expect(async () => {
    await radio.click();
    await expect(radio).toBeChecked({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

async function chooseOption(page: Page, scope: Page | Locator, label: string | RegExp, option: string | RegExp) {
  const name = typeof label === 'string' ? new RegExp(`^${escapeRe(label)}`) : label;
  await scope.getByRole('combobox', { name }).click();
  await page.getByRole('option', { name: option }).first().click();
}

/** Step the visible period forward until the week of `date` is showing. */
async function showWeekOf(page: Page, date: string, nextName: 'Next' | 'Next period') {
  for (let i = 0; i < weeksAhead(date); i += 1) {
    // the shared table pager also has a (disabled) Next: take the enabled one
    await page
      .getByRole('button', { name: nextName, exact: true })
      .and(page.locator(':not([disabled])'))
      .first()
      .click();
  }
}

/** Click a cell; when it is missing, say which cell labels the page does have (a failure then explains itself). */
async function clickCell(page: Page, person: string, date: string) {
  const target = cell(page, person, date);
  try {
    await target.click({ timeout: 20_000 });
  } catch (error) {
    const labels = await page
      .locator('td button[aria-label]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')).filter((l) => l?.startsWith('Demo Employee')));
    throw new Error();
  }
}

/** The calendar cell button of one person on one date. */
function cell(page: Page, person: string, date: string): Locator {
  return page.getByRole('button', { name: new RegExp(`^${escapeRe(person)}, ${date}`) });
}

async function assign(role: 'hr' | 'manager', employeeId: string, date: string, shift: 'day' | 'short' | 'longNight' | 'OFF') {
  return ws.a.api(role, 'PUT', '/api/work-roster/entries', {
    employeeId,
    forDate: date,
    ...(shift === 'OFF' ? { isOff: true } : { shiftTemplateId: seed.shifts[shift] }),
  });
}

async function dayOf(role: 'employee' | 'manager' | 'hr', employeeId: string, date: string) {
  const grid = await ws.a.api(role, 'GET', `/api/work-roster?from=${date}&to=${date}`);
  const person = (grid.people as Array<{ employeeId: string; days: Array<Record<string, any>> }>).find(
    (p) => p.employeeId === employeeId,
  );
  return person?.days[0];
}

async function netCapacity(employeeId: string, from: string, to: string): Promise<number> {
  const body = await ws.a.api(
    'hr',
    'GET',
    `/api/work-items/workload?from=${from}T00:00:00.000Z&to=${to}T00:00:00.000Z`,
  );
  const person = (body.people as Array<{ employeeId: string; netCapacityMinutes: number }>).find(
    (p) => p.employeeId === employeeId,
  );
  expect(person, 'the person has open work, so the workload lists them').toBeTruthy();
  return person!.netCapacityMinutes;
}

async function swapsOf(role: 'employee' | 'manager' | 'hr', view: 'mine' | 'incoming' | 'approvals') {
  return (await ws.a.api(role, 'GET', `/api/work-shift-swaps?view=${view}`)).items as Array<{
    id: string;
    status: string;
    requesterDate: string;
    counterpartDate: string;
    decisionNote: string | null;
  }>;
}

async function openRoster(role: 'employee' | 'manager' | 'hr', viewport?: { width: number; height: number }) {
  const page = await ws.a.open(role, '/work/roster');
  if (viewport) await page.setViewportSize(viewport);
  await expect(page.getByRole('heading', { name: 'Roster', level: 2 })).toBeVisible({ timeout: 60_000 });
  return page;
}

test.describe('Flow X - roster, open shifts and swaps', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    test.skip(!HAVE_DB, 'E2E_DATABASE_URL is unset: shifts, leave and plans are written through the guarded DB helper');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    snapshot = await snapshotEntitlements(A_SLUG);
    seed = await seedRosterShifts(A_SLUG, RUN);

    ws.a = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.a.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);
    if (OTHER_SLUG && OTHER_WEB) {
      ws.b = new Workspace(OTHER_WEB, newTenantTarget(OTHER_SLUG));
      await ws.b.signIn(browser, ['hr']);
    }
    for (const role of ['employee', 'manager', 'hr'] as const) {
      const me = await ws.a.api('hr', 'GET', `/api/employees/${eid(role)}`);
      names[role] = `${me.firstName ?? ''} ${me.lastName ?? ''}`.trim() || (me.fullName as string);
    }

    // Warm the routes once so no test absorbs Next dev's first-hit compile.
    const warm = await ws.a.contexts.hr.newPage();
    await warm
      .goto(`${WEB}/work/roster?tenant=${A_SLUG}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
      .catch(() => undefined);
    await warm.close();

    // Open work for the two people, so the workload API lists their capacity.
    for (const role of ['employee', 'manager'] as const) {
      const made = await ws.a.api('hr', 'POST', '/api/work-items', {
        kind: 'TASK',
        title: `E2E roster ${role} ${RUN}`,
        ownerEmployeeId: eid(role),
      });
      await ws.a.api('hr', 'PUT', `/api/work-items/${made.id}/contributors/${eid(role)}`, { estimateMinutes: 60 });
      cleanups.push({
        what: `archive ${role} work item`,
        run: () => ws.a.raw('hr', 'POST', `/api/work-items/${made.id}/archive`),
      });
    }
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      let n = 0;
      for (const page of ws.a ? ws.a.pages : []) {
        n += 1;
        await page.screenshot({ path: testInfo.outputPath(`failure-page-${n}.png`), fullPage: true }).catch(() => undefined);
      }
    }
    if (ws.a) await ws.a.releaseAll();
    if (ws.b) await ws.b.releaseAll();
  });

  test.afterAll(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup.run().catch(() => undefined);
    if (snapshot) await restoreEntitlements(snapshot).catch(() => undefined);
    if (seed && ws.a) {
      await seed.cleanup([eid('employee'), eid('manager'), eid('hr')]).catch(() => undefined);
    }
    if (ws.a) await ws.a.close();
    if (ws.b) await ws.b.close();
  });

  /* ================================================ 1. SWAP, END TO END ===== */

  test.describe('1 swap end to end', () => {
    test('the employee sees their shift, asks the manager for a swap, the manager accepts and HR approves; both calendars and capacity follow', async () => {
      test.setTimeout(600_000);
      // The roster: the employee works the long day, the manager the short one.
      await assign('hr', eid('employee'), MON, 'day');
      await assign('hr', eid('manager'), MON, 'short');
      const employeeBefore = await netCapacity(eid('employee'), MON, TUE);
      const managerBefore = await netCapacity(eid('manager'), MON, TUE);

      // 1a. the employee's own roster shows the shift with its length and source
      const page = await openRoster('employee');
      await expect(page.getByRole('radio', { name: 'Calendar' })).toHaveCount(0);
      await expect(page.getByRole('radio', { name: 'My shifts' })).toBeChecked();
      await showWeekOf(page, MON, 'Next');
      const mine = page.getByRole('row').filter({ hasText: seed.shifts.codes.day });
      await expect(mine).toBeVisible({ timeout: 30_000 });
      await expect(mine).toContainText('8h');
      await expect(mine).toContainText('Manual');
      await shoot(page, 'employee-my-shifts');

      // 1b. the colleague lookup carries id, name and code and nothing else
      const lookup = await ws.a.api('employee', 'GET', '/api/work-shift-swaps/candidates');
      expect(lookup.items.length).toBeLessThanOrEqual(20);
      for (const item of lookup.items as Array<Record<string, unknown>>) {
        expect(Object.keys(item).sort()).toEqual(['employeeCode', 'fullName', 'id']);
      }
      expect(JSON.stringify(lookup)).not.toContain(eid('employee'));

      // 1c. request the swap through the dialog
      await page.getByRole('button', { name: `Request swap for ${MON}` }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: 'Request a swap' })).toBeVisible();
      await dialog.getByRole('combobox', { name: /^Colleague/ }).click();
      await page.getByRole('option', { name: new RegExp(escapeRe(names.manager)) }).first().click();
      await chooseOption(page, dialog, 'Their shift', new RegExp(seed.shifts.codes.short));
      await dialog.getByRole('button', { name: 'Request swap' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      const sent = (await swapsOf('employee', 'mine')).find((s) => s.requesterDate === MON);
      expect(sent?.status).toBe('PENDING_COUNTERPART');

      // 1d. the counterpart accepts from their own inbox
      const manager = await openRoster('manager');
      await pickView(manager, 'Swaps');
      await expect(manager.getByRole('radio', { name: 'Asked of me' })).toBeChecked();
      const incoming = manager.getByRole('row').filter({ hasText: names.employee });
      await expect(incoming).toBeVisible({ timeout: 30_000 });
      await expect(incoming).toContainText('Waiting for colleague');
      await incoming.getByRole('button', { name: 'Accept' }).click();
      await expect(incoming).toContainText('Waiting for approval', { timeout: 30_000 });
      expect((await swapsOf('manager', 'incoming')).find((s) => s.id === sent!.id)?.status).toBe('PENDING_APPROVAL');
      // a party never sees their own swap among the approvals
      await manager.getByRole('radio', { name: 'To approve' }).click();
      await expect(manager.getByRole('row').filter({ hasText: names.employee })).toHaveCount(0);

      // 1e. HR approves, with a note
      const hr = await openRoster('hr');
      await pickView(hr, 'Swaps');
      await hr.getByRole('radio', { name: 'To approve' }).click();
      const approval = hr.getByRole('row').filter({ hasText: names.employee });
      await expect(approval).toBeVisible({ timeout: 30_000 });
      await approval.getByRole('button', { name: 'Approve' }).click();
      const decide = hr.getByRole('dialog');
      await decide.getByLabel(/^Note/).fill(`approved by e2e ${RUN}`);
      await decide.getByRole('button', { name: 'Approve swap' }).click();
      await expect(hr.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      expect((await swapsOf('employee', 'mine')).find((s) => s.id === sent!.id)).toMatchObject({
        status: 'APPROVED',
        decisionNote: `approved by e2e ${RUN}`,
      });

      // 1f. both calendars show the exchanged shifts, as swaps
      expect(await dayOf('hr', eid('employee'), MON)).toMatchObject({
        shiftCode: seed.shifts.codes.short,
        minutes: 240,
        source: 'SWAP',
      });
      expect(await dayOf('hr', eid('manager'), MON)).toMatchObject({
        shiftCode: seed.shifts.codes.day,
        minutes: 480,
        source: 'SWAP',
      });
      await pickView(page, 'Swaps');
      await pickView(page, 'My shifts');
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await showWeekOf(page, MON, 'Next');
      const swapped = page.getByRole('row').filter({ hasText: seed.shifts.codes.short });
      await expect(swapped).toContainText('4h', { timeout: 30_000 });
      await expect(swapped).toContainText('Swap');
      await shoot(page, 'employee-after-swap');
      await manager.reload({ waitUntil: 'domcontentloaded' });
      // a manager lands on the calendar; their own shifts are one tab over
      await pickView(manager, 'My shifts');
      await showWeekOf(manager, MON, 'Next');
      const theirs = manager.getByRole('row').filter({ hasText: seed.shifts.codes.day });
      await expect(theirs).toContainText('8h', { timeout: 30_000 });
      await expect(theirs).toContainText('Swap');

      // 1g. the capacity the work-load API reports moved by exactly the difference
      expect(await netCapacity(eid('employee'), MON, TUE)).toBe(employeeBefore - 240);
      expect(await netCapacity(eid('manager'), MON, TUE)).toBe(managerBefore + 240);
    });
  });

  /* ============================================ 2. SWAP THAT BECAME INVALID ===== */

  test.describe('2 invalidated swap', () => {
    test('leave approved after the swap was agreed rejects it with the reason and changes nothing', async () => {
      test.setTimeout(600_000);
      await assign('hr', eid('employee'), TUE, 'day');
      await assign('hr', eid('manager'), TUE, 'day');
      const made = await ws.a.api('employee', 'POST', '/api/work-shift-swaps', {
        counterpartEmployeeId: eid('manager'),
        requesterDate: TUE,
        counterpartDate: TUE,
        reason: `shift swap ${RUN}`,
      });
      await ws.a.api('manager', 'POST', `/api/work-shift-swaps/${made.id}/respond`, { response: 'accept' });
      // the world changes: leave is approved for the counterpart on the day
      const leave = await insertApprovedLeave(A_SLUG, eid('manager'), TUE, RUN);
      cleanups.push({ what: 'remove approved leave', run: leave.remove });

      const hr = await openRoster('hr');
      await pickView(hr, 'Swaps');
      await hr.getByRole('radio', { name: 'To approve' }).click();
      const row = hr.getByRole('row').filter({ hasText: `shift swap ${RUN}` });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await row.getByRole('button', { name: 'Approve' }).click();
      await hr.getByRole('dialog').getByRole('button', { name: 'Approve swap' }).click();
      expect(await alertText(hr)).toMatch(/approved leave/i);
      await expect(hr.getByRole('row').filter({ hasText: `shift swap ${RUN}` })).toHaveCount(0, { timeout: 30_000 });
      await shoot(hr, 'swap-invalidated');

      const settled = (await swapsOf('employee', 'mine')).find((s) => s.id === made.id);
      expect(settled?.status).toBe('REJECTED');
      expect(settled?.decisionNote).toMatch(/approved leave/i);
      // nothing moved: both still hold what they were rostered
      expect(await dayOf('hr', eid('employee'), TUE)).toMatchObject({ shiftCode: seed.shifts.codes.day, source: 'MANUAL' });
      expect(await dayOf('hr', eid('manager'), TUE)).toMatchObject({ shiftCode: seed.shifts.codes.day, source: 'MANUAL' });
      // the employee sees the refusal and its reason in their own list
      const page = await openRoster('employee');
      await pickView(page, 'Swaps');
      await page.getByRole('radio', { name: 'My requests' }).click();
      const mineRow = page.getByRole('row').filter({ hasText: `shift swap ${RUN}` });
      await expect(mineRow).toContainText('Rejected', { timeout: 30_000 });
      await expect(mineRow).toContainText(/approved leave/i);
    });
  });

  /* ======================================================= 3. OPEN SHIFTS ===== */

  test.describe('3 open shifts', () => {
    test('two employees claim the same open shift at once: one wins, the other sees the conflict', async () => {
      test.setTimeout(600_000);
      // both are free on the day and nobody else's shift runs into it
      await assign('hr', eid('employee'), WED, 'OFF');
      await assign('hr', eid('manager'), WED, 'OFF');

      const hr = await openRoster('hr');
      await pickView(hr, 'Open shifts');
      await hr.getByRole('button', { name: 'Open a shift' }).click();
      const dialog = hr.getByRole('dialog');
      await field(dialog, 'Date').fill(WED);
      await chooseOption(hr, dialog, 'Shift', new RegExp(seed.shifts.codes.day));
      await dialog.getByRole('button', { name: 'Open shift' }).click();
      await expect(hr.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      await expect(hr.getByRole('button', { name: `Claim ${seed.shifts.codes.day} on ${WED}` })).toBeVisible({ timeout: 30_000 });

      const employee = await openRoster('employee');
      await pickView(employee, 'Open shifts');
      const manager = await openRoster('manager');
      await pickView(manager, 'Open shifts');
      const claimName = `Claim ${seed.shifts.codes.day} on ${WED}`;
      const employeeClaim = employee.getByRole('button', { name: claimName });
      const managerClaim = manager.getByRole('button', { name: claimName });
      await expect(employeeClaim).toBeVisible({ timeout: 30_000 });
      await expect(managerClaim).toBeVisible({ timeout: 30_000 });
      await shoot(employee, 'open-shifts-board');

      await Promise.all([employeeClaim.click(), managerClaim.click()]);

      // exactly one of them is told the shift is gone; the winner's list loses the row
      const refusals = await Promise.all(
        [employee, manager].map(async (p) =>
          p
            .getByRole('alert')
            .filter({ hasText: /already been claimed|withdrawn/i })
            .first()
            .waitFor({ state: 'visible', timeout: 20_000 })
            .then(
              () => true,
              () => false,
            ),
        ),
      );
      expect(refusals.filter(Boolean)).toHaveLength(1);
      const employeeDay = await dayOf('hr', eid('employee'), WED);
      const managerDay = await dayOf('hr', eid('manager'), WED);
      const winners = [employeeDay, managerDay].filter((d) => d?.source === 'OPEN_SHIFT');
      expect(winners).toHaveLength(1);
      expect(winners[0]).toMatchObject({ shiftCode: seed.shifts.codes.day, working: true });
      await shoot(refusals[0] ? employee : manager, 'open-shift-conflict');
    });
  });

  /* ========================================================= 4. MANAGER ===== */

  test.describe('4 manager', () => {
    test('assigns a shift from the calendar, is refused an overnight overlap in the API words, and clears it', async () => {
      test.setTimeout(600_000);
      await assign('hr', eid('employee'), FRI, 'day');

      const page = await openRoster('manager');
      await expect(page.getByRole('radio', { name: 'Calendar' })).toBeChecked();
      await showWeekOf(page, THU, 'Next period');
      await expect(cell(page, names.employee, THU)).toBeVisible({ timeout: 30_000 });

      // assign
      await cell(page, names.employee, THU).click();
      let dialog = page.getByRole('dialog');
      await chooseOption(page, dialog, 'Shift', new RegExp(seed.shifts.codes.day));
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      expect(await dayOf('manager', eid('employee'), THU)).toMatchObject({ shiftCode: seed.shifts.codes.day, source: 'MANUAL' });
      await expect(cell(page, names.employee, THU)).toContainText('Manual', { timeout: 30_000 });
      await shoot(page, 'manager-calendar');

      // a 22:00-10:00 shift on Thursday runs into Friday's 08:00 shift: the server says so
      await cell(page, names.employee, THU).click();
      dialog = page.getByRole('dialog');
      await chooseOption(page, dialog, 'Shift', new RegExp(seed.shifts.codes.longNight));
      await dialog.getByRole('button', { name: 'Save' }).click();
      expect(await alertText(dialog)).toMatch(/overlaps the shift on/i);
      await expect(dialog).toBeVisible();
      expect((await dayOf('manager', eid('employee'), THU))?.shiftCode).toBe(seed.shifts.codes.day);
      await shoot(page, 'manager-overlap-refused');
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      // clear: the day returns to the schedule pattern
      await cell(page, names.employee, THU).click();
      dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Return to schedule' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      expect((await dayOf('manager', eid('employee'), THU))?.source).toBe('SCHEDULE');
    });
  });

  /* ============================================================ 5. LEAVE ===== */

  test.describe('5 leave and the governed exception', () => {
    test('rostering over approved leave needs HR, a reason and the exception; a manager is refused', async () => {
      test.setTimeout(600_000);
      const leave = await insertApprovedLeave(A_SLUG, eid('employee'), SAT, RUN);
      cleanups.push({ what: 'remove approved leave (employee)', run: leave.remove });

      // the manager is refused and is not offered the exception
      const manager = await openRoster('manager');
      await showWeekOf(manager, SAT, 'Next period');
      await clickCell(manager, names.employee, SAT);
      let dialog = manager.getByRole('dialog');
      await expect(dialog.getByRole('checkbox', { name: 'Governed exception' })).toHaveCount(0);
      await chooseOption(manager, dialog, 'Shift', new RegExp(seed.shifts.codes.day));
      await dialog.getByRole('button', { name: 'Save' }).click();
      expect(await alertText(dialog)).toMatch(/approved leave/i);
      await shoot(manager, 'leave-manager-refused');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      expect((await dayOf('hr', eid('employee'), SAT))?.source).toBe('SCHEDULE');

      // HR sees the day marked, is refused without the exception, then needs a reason
      const hr = await openRoster('hr');
      await showWeekOf(hr, SAT, 'Next period');
      await cell(hr, names.employee, SAT).click();
      dialog = hr.getByRole('dialog');
      await chooseOption(hr, dialog, 'Shift', new RegExp(seed.shifts.codes.day));
      await dialog.getByRole('button', { name: 'Save' }).click();
      expect(await alertText(dialog)).toMatch(/approved leave/i);
      await dialog.getByRole('checkbox', { name: 'Governed exception' }).check();
      await dialog.getByRole('button', { name: 'Save' }).click();
      expect(await alertText(dialog)).toMatch(/needs a reason/i);
      await field(dialog, 'Reason').fill(`covering the clinic ${RUN}`);
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(hr.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
      expect(await dayOf('hr', eid('employee'), SAT)).toMatchObject({
        shiftCode: seed.shifts.codes.day,
        source: 'MANUAL',
        overlay: 'LEAVE',
        conflicts: ['LEAVE_ON_SHIFT'],
      });
      await expect(cell(hr, names.employee, SAT)).toContainText('Shift on leave', { timeout: 30_000 });
      await shoot(hr, 'leave-exception-recorded');
      const recorded = await auditRows(A_SLUG, 'ROSTER_GOVERNED_EXCEPTION');
      expect(JSON.stringify(recorded)).toContain(`covering the clinic ${RUN}`);
    });
  });

  /* =================================================== 6. ENTITLEMENT ===== */

  test.describe('6 entitlement', () => {
    test('a Starter tenant has no Roster and the page refuses; Growth shows it', async () => {
      test.setTimeout(900_000);
      const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => ({}));
      const enforced = Boolean(health?.entitlementEnforcement?.enforced);
      const offered = async (present: boolean) =>
        expect
          .poll(
            async () => {
              const r = await ws.a.raw('hr', 'GET', '/work/roster');
              return !String(r.body).includes('not part of your current subscription');
            },
            { timeout: 150_000, intervals: [5_000], message: `Roster ${present ? 'offered' : 'withdrawn'} by the plan` },
          )
          .toBe(present);
      try {
        await setTenantPlan(A_SLUG, 'starter');
        await offered(false);
        const wall = await ws.a.open('hr', '/work/roster');
        await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
        await expect(wall.getByRole('radio', { name: 'My shifts' })).toHaveCount(0);
        await expect(wall.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Roster' })).toHaveCount(0);
        await shoot(wall, 'entitlement-starter');
        const refused = await ws.a.raw('hr', 'GET', `/api/work-roster?from=${MON}&to=${MON}`);
        if (enforced) {
          expect(refused.status).toBe(403);
          expect(String(refused.body?.errorCode ?? refused.body?.code)).toMatch(/ENTITLED/);
        } else {
          expect(refused.status, 'REPORT_ONLY lets the call through').toBe(200);
        }
        await ws.a.release(wall);

        await setTenantPlan(A_SLUG, 'growth');
        await offered(true);
        const shown = await openRoster('hr');
        await expect(shown.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Roster' })).toBeVisible();
        await shoot(shown, 'entitlement-growth');
      } finally {
        if (snapshot) await restoreEntitlements(snapshot);
      }
    });
  });

  /* ================================================== 7. CROSS-TENANT ===== */

  test.describe('7 cross-tenant', () => {
    test("another tenant's roster ids answer 404 over the API, for every role", async () => {
      test.setTimeout(300_000);
      const foreign = await seedForeignRoster(RUN, eid('employee'));
      try {
        for (const role of ['employee', 'manager', 'hr'] as const) {
          const probes: Array<['GET' | 'POST' | 'PUT' | 'DELETE', string, unknown?]> = [
            ['POST', `/api/work-open-shifts/${foreign.openShiftId}/claim`],
            ['POST', `/api/work-open-shifts/${foreign.openShiftId}/cancel`],
            ['POST', `/api/work-shift-swaps/${foreign.swapId}/respond`, { response: 'accept' }],
            ['POST', `/api/work-shift-swaps/${foreign.swapId}/decide`, { decision: 'approve' }],
            ['POST', `/api/work-shift-swaps/${foreign.swapId}/cancel`],
            ['PUT', '/api/work-roster/entries', { employeeId: foreign.employeeId, forDate: MON, isOff: true }],
            ['DELETE', `/api/work-roster/entries?employeeId=${foreign.employeeId}&forDate=${MON}`],
            ['GET', `/api/work-shift-swaps/candidates/${foreign.employeeId}/shifts?from=${MON}&to=${TUE}`],
          ];
          for (const [method, path, body] of probes) {
            const r = await ws.a.raw(role, method, path, body);
            // a role without the manage key is refused earlier; either way it never succeeds
            if (r.status === 403) continue;
            expect(r.status, `${role} ${method} ${path} -> ${JSON.stringify(r.body)?.slice(0, 200)}`).toBe(404);
          }
        }
        // the HR role holds every key, so for HR a 404 (not a 403) is mandatory
        for (const [method, path, body] of [
          ['POST', `/api/work-open-shifts/${foreign.openShiftId}/cancel`, undefined],
          ['POST', `/api/work-shift-swaps/${foreign.swapId}/decide`, { decision: 'approve' }],
          ['PUT', '/api/work-roster/entries', { employeeId: foreign.employeeId, forDate: MON, isOff: true }],
        ] as const) {
          expect((await ws.a.raw('hr', method, path, body)).status, `hr ${method} ${path}`).toBe(404);
        }
        const grid = await ws.a.api('hr', 'GET', `/api/work-roster?from=${MON}&to=${TUE}`);
        expect(JSON.stringify(grid)).not.toContain(foreign.employeeId);
        const open = await ws.a.api('hr', 'GET', '/api/work-open-shifts');
        expect(JSON.stringify(open)).not.toContain(foreign.openShiftId);
        const swaps = await ws.a.api('hr', 'GET', '/api/work-shift-swaps?view=approvals');
        expect(JSON.stringify(swaps)).not.toContain(foreign.swapId);
        const page = await openRoster('hr');
        await expect(page.getByText(/XR-/)).toHaveCount(0);
      } finally {
        await foreign.cleanup();
      }
    });
  });

  /* ================================================== 8. RESPONSIVE ===== */

  test.describe('8 responsive', () => {
    const VIEWPORTS = [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    for (const viewport of VIEWPORTS) {
      test(`roster at ${viewport.width}x${viewport.height}`, async () => {
        test.setTimeout(400_000);
        const fits = async (page: Page, label: string) => {
          expect(await scrollsSideways(page), `${label} scrolls sideways at ${viewport.width}`).toBe(false);
        };
        const dialogFits = async (page: Page) => {
          const box = (await page.getByRole('dialog').boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(-1);
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
          expect(box.height, 'dialog is taller than the viewport').toBeLessThanOrEqual(viewport.height + 1);
          expect(await scrollsSideways(page)).toBe(false);
        };
        const employee = await openRoster('employee', viewport);
        await showWeekOf(employee, MON, 'Next');
        await expect(employee.getByRole('row').filter({ hasText: seed.shifts.codes.short })).toBeVisible({ timeout: 30_000 });
        await fits(employee, 'my shifts');
        await shoot(employee, `responsive-my-shifts-${viewport.width}`);
        await employee.getByRole('button', { name: `Request swap for ${MON}` }).click();
        await dialogFits(employee);
        await shoot(employee, `responsive-swap-dialog-${viewport.width}`);
        await employee.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
        await pickView(employee, 'Swaps');
        await fits(employee, 'swaps');
        await pickView(employee, 'Open shifts');
        await fits(employee, 'open shifts');

        const hr = await openRoster('hr', viewport);
        await hr.getByRole('radio', { name: 'Month' }).click();
        await expect(cell(hr, names.employee, MON).or(hr.getByText('Nothing rostered'))).toBeVisible({ timeout: 30_000 });
        await fits(hr, 'calendar month');
        await shoot(hr, `responsive-calendar-month-${viewport.width}`);
        await hr.getByRole('radio', { name: 'Week' }).click();
        await showWeekOf(hr, MON, 'Next period');
        await cell(hr, names.employee, MON).click();
        await dialogFits(hr);
        await shoot(hr, `responsive-entry-dialog-${viewport.width}`);
        await hr.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
        await pickView(hr, 'Open shifts');
        await hr.getByRole('button', { name: 'Open a shift' }).click();
        await dialogFits(hr);
      });
    }
  });

  /* ============================================== 9. ACCESSIBILITY ===== */

  test.describe('9 accessibility', () => {
    test('axe finds nothing blocking on the roster screens and dialogs', async () => {
      test.setTimeout(400_000);
      const found: string[] = [];
      const audit = async (page: Page, label: string) => {
        const violations = blocking(await auditPage(page));
        if (violations.length) found.push(`${label}: ${describeViolations(violations)}`);
      };
      const hr = await openRoster('hr');
      await showWeekOf(hr, MON, 'Next period');
      await expect(cell(hr, names.employee, MON)).toBeVisible({ timeout: 30_000 });
      await audit(hr, 'calendar');
      await cell(hr, names.employee, MON).click();
      await audit(hr, 'entry dialog');
      await hr.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
      await pickView(hr, 'Swaps');
      await audit(hr, 'swaps');
      await pickView(hr, 'Open shifts');
      await audit(hr, 'open shifts');
      const employee = await openRoster('employee');
      await showWeekOf(employee, MON, 'Next');
      await expect(employee.getByRole('row').filter({ hasText: seed.shifts.codes.short })).toBeVisible({ timeout: 30_000 });
      await audit(employee, 'my shifts');
      await employee.getByRole('button', { name: `Request swap for ${MON}` }).click();
      await audit(employee, 'swap dialog');
      expect(found, found.join('\n')).toEqual([]);
    });

    test('the grid cells are reachable by keyboard; the dialog traps focus, Escape closes it and focus returns', async () => {
      test.setTimeout(400_000);
      const page = await openRoster('hr');
      await showWeekOf(page, MON, 'Next period');
      const target = cell(page, names.employee, MON);
      await expect(target).toBeVisible({ timeout: 30_000 });
      // Tab from the top of the page until the cell holds focus: it must be a tab stop.
      await page.locator('body').click({ position: { x: 1, y: 1 } });
      let reached = false;
      for (let i = 0; i < 400 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        reached = await target.evaluate((el) => el === document.activeElement);
      }
      expect(reached, 'the cell was never reached by Tab').toBe(true);
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: new RegExp(escapeRe(names.employee)) })).toBeVisible();
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press('Tab');
        const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
        const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160));
        expect(inside, `focus escaped the dialog on Tab ${i + 1}: ${active}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(target).toBeFocused();
    });
  });
});

