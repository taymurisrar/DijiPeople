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
  escapeRe,
  field,
  newTenantTarget,
  RUN,
  WEB,
  ymd,
} from '../fixtures/work-hardening';
import {
  guiDatabaseUrl,
  restoreEntitlements,
  setTenantPlan,
  snapshotEntitlements,
  withGuiDb,
  type EntitlementSnapshot,
} from '../fixtures/work-database';

/**
 * Flow V3 - discussion threads and child questions on decisions and meetings, and
 * meeting links to a work item and a blocker (DP-MASTER WP-28.S4), driven through
 * the real UI of apps/web with an assertion on the persisted outcome (through the
 * API) beside every visible one.
 *
 *   1  EMPLOYEE   - asks a question on a decision they attend, edits it ("Edited"),
 *                   resolves it; cannot edit another person's message; a person
 *                   outside the meeting cannot open the thread
 *   2  MANAGER    - answers, plans a meeting linked to a work item and a blocker
 *                   picked in the form, and discusses it with an attendee
 *   3  HR / ADMIN - resolves and reopens a question asked by someone else
 *   4  ISOLATION  - another tenant's thread is 404 on every route
 *   5  ENTITLEMENT- Starter refuses the API, Growth allows it
 *   6  RESPONSIVE - a deep thread fits at three widths
 *   7  KEYBOARD   - axe, and the whole ask-and-reply loop from the keyboard
 *
 * Environment: as Flow R/S/U (E2E_WEB_URL, E2E_API_URL, E2E_TENANT_SLUG,
 * E2E_WEB_PASSWORD, E2E_DATABASE_URL for the DB-backed journeys).
 *
 * REPEATABILITY: every record carries the per-run suffix. Decisions, meetings and
 * discussion messages have no delete API by design, so on a throwaway stack the
 * run removes its own rows through the guarded DB fixture (titles "E2E-V3 <run>").
 */

const A_SLUG = workTenant()?.slug ?? '';
const HAVE_DB = Boolean(guiDatabaseUrl());
const P = `E2E-V3 ${RUN}`;

let ws: Workspace;
const snapshots: EntitlementSnapshot[] = [];
const cleanups: Array<{ what: string; run: () => Promise<unknown> }> = [];

const at = (days: number, hour = 10) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

const tag = () => Math.random().toString(36).slice(2, 6);

async function createMeeting(body: Record<string, unknown> = {}) {
  return (await ws.api('manager', 'POST', '/api/work-meetings', {
    title: `${P} sync ${tag()}`,
    agenda: 'Roadmap',
    scheduledAt: at(1),
    facilitatorEmployeeId: ws.employeeIds.manager,
    attendeeEmployeeIds: [ws.employeeIds.employee],
    ...body,
  })) as { id: string; title: string };
}

async function createDecision(body: Record<string, unknown> = {}) {
  return (await ws.api('manager', 'POST', '/api/work-decisions', {
    title: `${P} decision ${tag()}`,
    decision: 'Use vendor A',
    ...body,
  })) as { id: string; title: string };
}

type Message = {
  id: string;
  kind: string;
  body: string;
  edited: boolean;
  resolved: boolean;
  mine: boolean;
};

async function thread(role: 'employee' | 'manager' | 'hr', subject: string) {
  return (await ws.api(role, 'GET', `/api/work-discussions?${subject}&take=200`)) as {
    items: Message[];
    openQuestions: number;
    total: number;
  };
}

function dialogOf(page: Page): Locator {
  return page.getByRole('dialog');
}

function messageIn(dialog: Locator, kind: 'Question' | 'Answer' | 'Comment', text: string): Locator {
  return dialog.getByRole('listitem', { name: new RegExp(`^${kind} by .+: ${escapeRe(text.slice(0, 40))}`) });
}

async function openDecisionByUrl(role: 'employee' | 'manager' | 'hr', id: string, title: string) {
  const page = await ws.open(role, `/work/decisions?open=${id}`);
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('heading', { name: title })).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByRole('region', { name: 'Discussion' })).toBeVisible({ timeout: 30_000 });
  return { page, dialog };
}

/** Post a message in the open panel, choosing its type first. */
async function post(dialog: Locator, kind: 'Comment' | 'Question' | 'Answer', text: string) {
  const panel = dialog.getByRole('region', { name: 'Discussion' });
  await panel.getByRole('group', { name: 'Message type' }).getByRole('button', { name: kind, exact: true }).click();
  await panel.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(messageIn(dialog, kind, text)).toBeVisible({ timeout: 30_000 });
}

test.describe('Flow V3 - discussions on decisions and meetings', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    test.skip(!workPassword(), 'E2E_WEB_PASSWORD is unset: the synthetic users share a password that is never committed');
    test.skip(!A_SLUG, 'E2E_TENANT_SLUG is unset (e.g. dijipeople-demo)');
    const apiUp = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.status < 500).catch(() => false);
    test.skip(!apiUp, `the API is not reachable at ${BASE_URLS.api}`);

    if (HAVE_DB) snapshots.push(await snapshotEntitlements(A_SLUG));
    ws = new Workspace(WEB, newTenantTarget(A_SLUG));
    await ws.signIn(browser, ['employee', 'manager', 'hr', 'ceo']);

    const warm = await ws.contexts.ceo.newPage();
    for (const path of ['/work/meetings', '/work/decisions', '/work']) {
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
    for (const cleanup of cleanups.reverse()) await cleanup.run().catch(() => undefined);
    if (HAVE_DB) {
      for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
      await withGuiDb(async (db) => {
        // Replies point at their parent with Restrict: remove leaves until none remain.
        for (let pass = 0; pass < 10; pass += 1) {
          const removed = await db.query(
            `delete from "WorkDiscussionMessage" m
              where ("decisionId" in (select id from "WorkDecision" where title like $1)
                  or "meetingId" in (select id from "MeetingRecord" where title like $1))
                and not exists (select 1 from "WorkDiscussionMessage" c where c."parentId" = m.id)`,
            [`${P}%`],
          );
          if (!removed.rowCount) break;
        }
        await db.query(`delete from "DecisionAction" where "decisionId" in (select id from "WorkDecision" where title like $1)`, [`${P}%`]);
        await db.query(`delete from "WorkDecision" where title like $1`, [`${P}%`]);
        await db.query(`delete from "MeetingRecord" where title like $1`, [`${P}%`]);
        await db.query(`delete from "WorkItemBlocker" where reason like $1`, [`${P}%`]);
        await db.query(`delete from "WorkItem" where title like $1`, [`${P}%`]);
      }).catch(() => undefined);
    }
    await ws?.close();
  });

  /* ======================================================== 1. EMPLOYEE ==== */

  test.describe('1 employee', () => {
    test.describe.configure({ mode: 'serial' });
    let meeting: { id: string; title: string };
    let decision: { id: string; title: string };
    let hidden: { id: string; title: string };
    const question = `${P} who signs the contract?`;
    const edited = `${P} who signs the contract, and by when?`;
    const answer = `${P} the director signs by Friday`;

    test.beforeAll(async () => {
      meeting = await createMeeting({ title: `${P} employee meeting` });
      decision = await createDecision({ title: `${P} employee decision`, meetingId: meeting.id });
      // Decided by the manager outside any meeting the employee attends.
      hidden = await createDecision({ title: `${P} manager only decision` });
    });

    test('asks a question on a decision they attend, and the register counts it as open', async () => {
      const { page, dialog } = await openDecisionByUrl('employee', decision.id, decision.title);
      await expect(dialog.getByText('No messages')).toBeVisible();
      await post(dialog, 'Question', question);
      const item = messageIn(dialog, 'Question', question);
      await expect(item.getByText('Open', { exact: true })).toBeVisible();
      await expect(dialog.getByText('1 open question')).toBeVisible();

      const stored = await thread('employee', `decisionId=${decision.id}`);
      expect(stored.items).toHaveLength(1);
      expect(stored.items[0]).toMatchObject({ kind: 'QUESTION', body: question, resolved: false, mine: true });
      expect(stored.openQuestions).toBe(1);

      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByPlaceholder('Search decisions').fill(decision.title);
      await expect(page.getByRole('row', { name: new RegExp(escapeRe(decision.title)) })).toContainText('1 open', { timeout: 30_000 });
    });

    test('the manager answers in the same thread', async () => {
      const { dialog } = await openDecisionByUrl('manager', decision.id, decision.title);
      await expect(messageIn(dialog, 'Question', question)).toBeVisible();
      await dialog.getByRole('button', { name: new RegExp(`^Reply to Question by .+: ${escapeRe(question.slice(0, 40))}`) }).click();
      await dialog.getByRole('region', { name: 'Discussion' }).getByRole('textbox', { name: 'Message', exact: true }).fill(answer);
      await dialog.getByRole('region', { name: 'Discussion' }).getByRole('button', { name: 'Post', exact: true }).click();
      const reply = messageIn(dialog, 'Answer', answer);
      await expect(reply).toBeVisible({ timeout: 30_000 });
      const stored = await thread('manager', `decisionId=${decision.id}`);
      const [q, a] = stored.items;
      expect(q.kind).toBe('QUESTION');
      expect(a).toMatchObject({ kind: 'ANSWER', body: answer, mine: true });
    });

    test('corrects their own question ("Edited") but cannot edit the manager\'s answer', async () => {
      const { dialog } = await openDecisionByUrl('employee', decision.id, decision.title);
      const item = messageIn(dialog, 'Question', question);
      await expect(item).toBeVisible();
      // Someone else's message offers no Edit.
      await expect(
        dialog.getByRole('button', { name: new RegExp(`^Edit Answer by .+: ${escapeRe(answer.slice(0, 40))}`) }),
      ).toHaveCount(0);
      await expect(item.getByText('Edited', { exact: true })).toHaveCount(0);

      await dialog.getByRole('button', { name: new RegExp(`^Edit Question by .+: ${escapeRe(question.slice(0, 40))}`) }).click();
      await field(dialog, 'Edit message').fill(edited);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      const after = messageIn(dialog, 'Question', edited);
      await expect(after).toBeVisible({ timeout: 30_000 });
      await expect(after.getByText('Edited', { exact: true })).toBeVisible();
      const stored = await thread('employee', `decisionId=${decision.id}`);
      expect(stored.items[0]).toMatchObject({ body: edited, edited: true });
      // The API refuses the manager rewriting it, whatever the screen offers.
      const refused = await ws.raw('manager', 'PATCH', `/api/work-discussions/${stored.items[0].id}`, { body: 'forged' });
      expect(refused.status).toBe(403);
    });

    test('resolves their question; it stays in the thread and the count drops', async () => {
      const { dialog } = await openDecisionByUrl('employee', decision.id, decision.title);
      await dialog.getByRole('button', { name: new RegExp(`^Resolve Question by .+: ${escapeRe(edited.slice(0, 40))}`) }).click();
      const item = messageIn(dialog, 'Question', edited);
      await expect(item.getByText('Resolved', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(dialog.getByText('1 open question')).toHaveCount(0);
      const stored = await thread('employee', `decisionId=${decision.id}`);
      expect(stored.items).toHaveLength(2);
      expect(stored.openQuestions).toBe(0);
      const detail = await ws.api('employee', 'GET', `/api/work-decisions/${decision.id}`);
      expect(detail.discussion).toMatchObject({ messageCount: 2, openQuestions: 0 });
    });

    test('a person outside the meeting cannot open the thread of a decision they cannot see', async () => {
      const probe = await ws.raw('employee', 'POST', '/api/work-discussions', {
        decisionId: hidden.id,
        kind: 'QUESTION',
        body: `${P} sneaking in`,
      });
      expect(probe.status).toBe(404);
      expect((await ws.raw('employee', 'GET', `/api/work-discussions?decisionId=${hidden.id}`)).status).toBe(404);
      const page = await ws.open('employee', `/work/decisions?open=${hidden.id}`);
      const dialog = dialogOf(page);
      await expect(dialog.getByRole('alert').first()).toBeVisible({ timeout: 60_000 });
      await expect(dialog.getByRole('region', { name: 'Discussion' })).toHaveCount(0);
      await expect(page.getByText(hidden.title, { exact: true })).toHaveCount(0);
    });
  });

  /* ========================================================= 2. MANAGER ===== */

  test.describe('2 manager', () => {
    test.describe.configure({ mode: 'serial' });
    const title = `${P} linked planning`;
    const itemTitle = `${P} linked item`;
    const blockerReason = `${P} blocked on legal`;
    const hiddenItemTitle = `${P} private item`;
    let itemId = '';
    let blockerId = '';
    let meetingId = '';

    test.beforeAll(async () => {
      const item = (await ws.api('manager', 'POST', '/api/work-items', {
        kind: 'TASK',
        title: itemTitle,
        ownerEmployeeId: ws.employeeIds.manager,
      })) as { id: string };
      itemId = item.id;
      const blocker = (await ws.api('manager', 'POST', `/api/work-items/${itemId}/blockers`, {
        category: 'WAITING_ON_PERSON',
        reason: blockerReason,
      })) as { id: string };
      blockerId = blocker.id;
      await ws.api('manager', 'POST', '/api/work-items', {
        kind: 'TASK',
        title: hiddenItemTitle,
        ownerEmployeeId: ws.employeeIds.manager,
      });
    });

    test('plans a meeting linked to a work item and a blocker picked in the form', async () => {
      const page = await ws.open('manager', '/work/meetings');
      await page.getByRole('button', { name: 'New meeting', exact: true }).click();
      const dialog = dialogOf(page);
      await expect(dialog.getByRole('heading', { name: 'New meeting' })).toBeVisible();
      await field(dialog, 'Title').fill(title);
      await field(dialog, 'Scheduled date').fill(ymd(2));
      await field(dialog, 'Scheduled time').fill('11:00');
      await dialog.getByRole('checkbox', { name: /Demo Employee/ }).check();

      await dialog.getByRole('combobox', { name: /^Work item/ }).click();
      await page.getByPlaceholder('Search and select').fill(itemTitle);
      await page.getByRole('option', { name: new RegExp(escapeRe(itemTitle)) }).first().click();
      await dialog.getByRole('combobox', { name: /^Blocker/ }).click();
      await page.getByRole('option', { name: new RegExp(escapeRe(blockerReason)) }).first().click();
      await dialog.getByRole('button', { name: 'Create meeting' }).click();

      await expect(dialogOf(page).getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
      const found = ((await ws.api('manager', 'GET', '/api/work-meetings?status=PLANNED&take=100')).items as Array<{
        id: string;
        title: string;
        workItemId: string | null;
        blockerId: string | null;
      }>).find((m) => m.title === title)!;
      expect(found).toBeTruthy();
      expect(found.workItemId).toBe(itemId);
      expect(found.blockerId).toBe(blockerId);
      meetingId = found.id;
    });

    test('a meeting thread: the manager asks, the attendee answers, a non-attendee cannot see it', async () => {
      const question = `${P} is the agenda complete?`;
      const reply = `${P} yes, nothing to add`;
      const manager = await ws.open('manager', '/work/meetings');
      await manager.getByPlaceholder('Search meetings').fill(title);
      await manager.getByRole('button', { name: title, exact: true }).first().click();
      const dialog = dialogOf(manager);
      await expect(dialog.getByRole('region', { name: 'Discussion' })).toBeVisible({ timeout: 30_000 });
      await post(dialog, 'Question', question);
      expect((await thread('manager', `meetingId=${meetingId}`)).openQuestions).toBe(1);

      const employee = await ws.open('employee', '/work/meetings');
      await employee.getByPlaceholder('Search meetings').fill(title);
      await employee.getByRole('button', { name: title, exact: true }).first().click();
      const theirs = dialogOf(employee);
      await expect(messageIn(theirs, 'Question', question)).toBeVisible({ timeout: 30_000 });
      await theirs.getByRole('button', { name: new RegExp(`^Reply to Question by .+: ${escapeRe(question.slice(0, 40))}`) }).click();
      await theirs.getByRole('region', { name: 'Discussion' }).getByRole('textbox', { name: 'Message', exact: true }).fill(reply);
      await theirs.getByRole('region', { name: 'Discussion' }).getByRole('button', { name: 'Post', exact: true }).click();
      await expect(messageIn(theirs, 'Answer', reply)).toBeVisible({ timeout: 30_000 });
      // The attendee's answer closes the manager's question.
      await theirs.getByRole('button', { name: new RegExp(`^Resolve the question answered by Answer by .+: ${escapeRe(reply.slice(0, 40))}`) }).click();
      await expect(messageIn(theirs, 'Question', question).getByText('Resolved', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect((await thread('manager', `meetingId=${meetingId}`)).openQuestions).toBe(0);

      // A meeting the attendee is not invited to is closed to them, thread included.
      const closed = await createMeeting({ title: `${P} closed meeting`, attendeeEmployeeIds: [] });
      await ws.api('manager', 'POST', '/api/work-discussions', {
        meetingId: closed.id,
        kind: 'COMMENT',
        body: `${P} private remark`,
      });
      const peek = await ws.raw('employee', 'GET', `/api/work-discussions?meetingId=${closed.id}`);
      expect(peek.status).toBe(404);
      expect(JSON.stringify(peek.body)).not.toContain('private remark');
    });

    test('the pickers offer only what the caller may see, and the API re-checks the link', async () => {
      // The employee does not own or contribute to the manager's private item.
      const offered = (await ws.api('employee', 'GET', `/api/work-items?search=${encodeURIComponent(hiddenItemTitle)}&take=20`)) as {
        items: Array<{ title: string }>;
      };
      expect(offered.items.map((i) => i.title)).not.toContain(hiddenItemTitle);
      const hiddenId = ((await ws.api('manager', 'GET', `/api/work-items?search=${encodeURIComponent(hiddenItemTitle)}&take=5`)) as {
        items: Array<{ id: string }>;
      }).items[0].id;
      const forged = await ws.raw('employee', 'POST', '/api/work-meetings', {
        title: `${P} forged link`,
        scheduledAt: at(3),
        workItemId: hiddenId,
      });
      expect(forged.status).toBe(404);
    });
  });

  /* ===================================================== 3. HR / ADMIN ===== */

  test.describe('3 hr', () => {
    test.describe.configure({ mode: 'serial' });
    let decision: { id: string; title: string };
    const question = `${P} is the budget approved?`;
    let questionId = '';

    test.beforeAll(async () => {
      const meeting = await createMeeting({ title: `${P} hr meeting` });
      decision = await createDecision({ title: `${P} hr decision`, meetingId: meeting.id });
      const asked = (await ws.api('employee', 'POST', '/api/work-discussions', {
        decisionId: decision.id,
        kind: 'QUESTION',
        body: question,
      })) as { id: string };
      questionId = asked.id;
    });

    test('resolves and reopens a question somebody else asked', async () => {
      const { dialog } = await openDecisionByUrl('hr', decision.id, decision.title);
      const item = messageIn(dialog, 'Question', question);
      await expect(item).toBeVisible();
      await dialog.getByRole('button', { name: new RegExp(`^Resolve Question by .+: ${escapeRe(question.slice(0, 40))}`) }).click();
      await expect(item.getByText('Resolved', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect((await thread('hr', `decisionId=${decision.id}`)).items[0].resolved).toBe(true);
      await dialog.getByRole('button', { name: new RegExp(`^Reopen Question by .+: ${escapeRe(question.slice(0, 40))}`) }).click();
      await expect(item.getByText('Open', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect((await thread('hr', `decisionId=${decision.id}`)).items[0].resolved).toBe(false);
      // The edit is the author's alone, even for HR.
      const refused = await ws.raw('hr', 'PATCH', `/api/work-discussions/${questionId}`, { body: 'hr rewrite' });
      expect(refused.status).toBe(403);
      // There is no way to delete a message.
      expect([404, 405]).toContain((await ws.raw('hr', 'DELETE', `/api/work-discussions/${questionId}`)).status);
    });

    test('the register shows the open count and a superseded decision keeps its thread', async () => {
      const page = await ws.open('hr', '/work/decisions');
      await page.getByPlaceholder('Search decisions').fill(decision.title);
      await expect(page.getByRole('row', { name: new RegExp(escapeRe(decision.title)) })).toContainText('1 open', { timeout: 30_000 });
      await ws.api('manager', 'POST', `/api/work-decisions/${decision.id}/supersede`, { decision: 'Use vendor B' });
      const { dialog } = await openDecisionByUrl('hr', decision.id, decision.title);
      await expect(dialog.getByText('Superseded', { exact: true }).first()).toBeVisible();
      await expect(messageIn(dialog, 'Question', question)).toBeVisible();
    });
  });

  /* ======================================================= 4. ISOLATION ===== */

  test.describe('4 cross-tenant', () => {
    test("another tenant's thread is 404 on every route", async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL (a second tenant is created in the throwaway database)');
      const slug = `e2e-v3-${RUN}`.toLowerCase();
      const ids = await withGuiDb(async (db) => {
        const customer = await db.query(`select id from "CustomerAccount" limit 1`);
        const tenant = await db.query(
          `insert into "Tenant" (id, "customerAccountId", name, slug, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id`,
          [customer.rows[0]?.id, `E2E V3 ${RUN}`, slug],
        );
        const tenantId = tenant.rows[0].id as string;
        const decision = await db.query(
          `insert into "WorkDecision" (id, "tenantId", title, decision, "updatedAt") values (gen_random_uuid()::text, $1, $2, 'foreign', now()) returning id`,
          [tenantId, `${P} foreign decision`],
        );
        const message = await db.query(
          `insert into "WorkDiscussionMessage" (id, "tenantId", "decisionId", kind, body, "authorId") values (gen_random_uuid()::text, $1, $2, 'QUESTION', 'foreign question', 'someone') returning id`,
          [tenantId, decision.rows[0].id],
        );
        return { tenantId, decision: decision.rows[0].id as string, message: message.rows[0].id as string };
      });
      try {
        for (const role of ['employee', 'manager', 'hr', 'ceo'] as const) {
          const probes = [
            await ws.raw(role, 'GET', `/api/work-discussions?decisionId=${ids.decision}`),
            await ws.raw(role, 'POST', '/api/work-discussions', { decisionId: ids.decision, kind: 'COMMENT', body: 'cross tenant' }),
            await ws.raw(role, 'PATCH', `/api/work-discussions/${ids.message}`, { body: 'cross tenant' }),
            await ws.raw(role, 'POST', `/api/work-discussions/${ids.message}/resolve`),
            await ws.raw(role, 'POST', `/api/work-discussions/${ids.message}/reopen`),
          ];
          expect(probes.map((p) => p.status), role).toEqual([404, 404, 404, 404, 404]);
        }
        const page = await ws.open('manager', `/work/decisions?open=${ids.decision}`);
        await expect(dialogOf(page).getByRole('alert')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText('foreign question')).toHaveCount(0);
        const still = await withGuiDb((db) =>
          db.query(`select resolved from (select "resolvedAt" is not null as resolved from "WorkDiscussionMessage" where id = $1) s`, [ids.message]),
        );
        expect(still.rows[0].resolved).toBe(false);
      } finally {
        await withGuiDb(async (db) => {
          await db.query(`delete from "WorkDiscussionMessage" where "tenantId" = $1`, [ids.tenantId]);
          await db.query(`delete from "WorkDecision" where "tenantId" = $1`, [ids.tenantId]);
          await db.query(`delete from "Tenant" where id = $1`, [ids.tenantId]);
        });
      }
    });
  });

  /* ==================================================== 5. ENTITLEMENT ===== */

  test.describe('5 entitlement', () => {
    test('Starter refuses the discussion API; Growth allows it', async () => {
      test.skip(!HAVE_DB, 'needs E2E_DATABASE_URL to change the tenant plan');
      test.setTimeout(900_000);
      const health = await fetch(`${BASE_URLS.api}/api/health`).then((r) => r.json()).catch(() => null);
      const enforced = Boolean(health?.entitlementEnforcement?.enforced);
      const decision = await createDecision({ title: `${P} entitlement decision` });
      const offered = async (present: boolean) => {
        await expect
          .poll(
            async () => {
              const r = await ws.raw('ceo', 'GET', '/work/decisions');
              return !String(r.body).includes('not part of your current subscription');
            },
            { timeout: 180_000, intervals: [5_000], message: `Work management ${present ? 'offered' : 'withdrawn'} by the plan` },
          )
          .toBe(present);
      };
      try {
        await setTenantPlan(A_SLUG, 'growth');
        await offered(true);
        expect((await ws.raw('manager', 'GET', `/api/work-discussions?decisionId=${decision.id}`)).status).toBe(200);
        const allowed = await ws.open('manager', `/work/decisions?open=${decision.id}`);
        await expect(dialogOf(allowed).getByRole('region', { name: 'Discussion' })).toBeVisible({ timeout: 60_000 });
        await ws.release(allowed);

        await setTenantPlan(A_SLUG, 'starter');
        await offered(false);
        const wall = await ws.open('manager', '/work/decisions');
        await expect(wall.getByText(/not part of your current subscription/i)).toBeVisible({ timeout: 60_000 });
        await ws.release(wall);
        const api = await ws.raw('manager', 'POST', '/api/work-discussions', { decisionId: decision.id, kind: 'COMMENT', body: `${P} on starter` });
        if (enforced) {
          expect(api.status).toBe(403);
          expect(String(api.body?.errorCode ?? api.body?.code)).toMatch(/ENTITLED/);
        } else {
          expect(api.status, 'REPORT_ONLY lets the call through').toBe(201);
        }
      } finally {
        await setTenantPlan(A_SLUG, 'enterprise').catch(() => undefined);
        for (const snapshot of snapshots) await restoreEntitlements(snapshot).catch(() => undefined);
        await offered(true).catch(() => undefined);
      }
    });
  });

  /* ===================================================== 6. RESPONSIVE ===== */

  test.describe('6 responsive', () => {
    const VIEWPORTS = [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    let decision: { id: string; title: string };

    test.beforeAll(async () => {
      const meeting = await createMeeting({ title: `${P} responsive meeting` });
      decision = await createDecision({ title: `${P} responsive decision`, meetingId: meeting.id });
      let parent: string | undefined;
      for (let level = 1; level <= 6; level += 1) {
        const made = (await ws.api('manager', 'POST', '/api/work-discussions', {
          decisionId: decision.id,
          kind: level === 1 ? 'QUESTION' : 'COMMENT',
          body: `Level ${level} of a long thread that wraps onto several lines ${'word '.repeat(20)}`,
          ...(parent ? { parentId: parent } : {}),
        })) as { id: string };
        parent = made.id;
      }
    });

    for (const viewport of VIEWPORTS) {
      test(`a deep thread fits at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
        test.setTimeout(120_000);
        const page = await ws.contexts.manager.newPage();
        ws.pages.add(page);
        await page.setViewportSize(viewport);
        await page.goto(`${WEB}/work/decisions?open=${decision.id}`, { waitUntil: 'domcontentloaded' });
        const dialog = dialogOf(page);
        await expect(dialog.getByRole('list', { name: 'Discussion messages' })).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        const box = (await dialog.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height, 'dialog is taller than the viewport').toBeLessThanOrEqual(viewport.height + 1);
        expect(await scrollsSideways(page), 'the page scrolls sideways').toBe(false);
        const overflowing = await dialog.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
        expect(overflowing, 'the dialog content scrolls sideways').toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`thread-${viewport.width}.png`) });
        await ws.release(page);
      });
    }
  });

  /* ============================================ 7. KEYBOARD AND ACCESSIBILITY */

  test.describe('7 keyboard and accessibility', () => {
    test('the discussion panel has no blocking accessibility violations', async () => {
      test.setTimeout(240_000);
      const meeting = await createMeeting({ title: `${P} axe meeting` });
      const decision = await createDecision({ title: `${P} axe decision`, meetingId: meeting.id });
      await ws.api('employee', 'POST', '/api/work-discussions', { decisionId: decision.id, kind: 'QUESTION', body: `${P} axe question` });
      const { page } = await openDecisionByUrl('manager', decision.id, decision.title);
      await expect(page.getByRole('listitem', { name: /^Question by/ })).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const violations = blocking(await auditPage(page));
      expect(violations, describeViolations(violations)).toEqual([]);
    });

    test('ask, reply and resolve from the keyboard alone', async () => {
      test.setTimeout(240_000);
      const meeting = await createMeeting({ title: `${P} keyboard meeting` });
      const decision = await createDecision({ title: `${P} keyboard decision`, meetingId: meeting.id });
      const question = `${P} keyboard question`;
      const reply = `${P} keyboard answer`;
      await ws.api('employee', 'POST', '/api/work-discussions', { decisionId: decision.id, kind: 'QUESTION', body: question });
      const { page, dialog } = await openDecisionByUrl('manager', decision.id, decision.title);
      await expect(messageIn(dialog, 'Question', question)).toBeVisible({ timeout: 30_000 });

      const replyButton = dialog.getByRole('button', { name: new RegExp(`^Reply to Question by .+: ${escapeRe(question.slice(0, 40))}`) });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        reached = await replyButton.evaluate((el) => el === document.activeElement);
      }
      expect(reached, 'the Reply button is reachable by Tab').toBe(true);
      await page.keyboard.press('Enter');
      // Reply moves focus into the message box, so typing needs no pointer.
      await expect(dialog.getByRole('region', { name: 'Discussion' }).getByRole('textbox', { name: 'Message', exact: true })).toBeFocused();
      await page.keyboard.type(reply);
      const postButton = dialog.getByRole('button', { name: 'Post', exact: true });
      let postReached = false;
      for (let i = 0; i < 10 && !postReached; i += 1) {
        await page.keyboard.press('Tab');
        postReached = await postButton.evaluate((el) => el === document.activeElement);
      }
      expect(postReached, 'Post is reachable by Tab').toBe(true);
      await page.keyboard.press('Enter');
      await expect(messageIn(dialog, 'Answer', reply)).toBeVisible({ timeout: 30_000 });

      const stored = await thread('manager', `decisionId=${decision.id}`);
      expect(stored.items.map((m) => m.kind)).toEqual(['QUESTION', 'ANSWER']);
      // The dialog stays focus-trapped with the panel open, and Escape closes it.
      for (let i = 0; i < 25; i += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
        expect(inside, `focus escaped the dialog on Tab ${i + 1}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialogOf(page)).toHaveCount(0);
    });

    test('an empty or over-long message cannot be posted, and nothing is sent', async () => {
      const decision = await createDecision({ title: `${P} validation decision` });
      const { dialog } = await openDecisionByUrl('manager', decision.id, decision.title);
      const panel = dialog.getByRole('region', { name: 'Discussion' });
      // Post stays disabled until there is text.
      await expect(panel.getByRole('button', { name: 'Post', exact: true })).toBeDisabled();
      await panel.getByRole('textbox', { name: 'Message', exact: true }).fill('x'.repeat(4001));
      await expect(panel.getByRole('button', { name: 'Post', exact: true })).toBeDisabled();
      expect((await thread('manager', `decisionId=${decision.id}`)).total).toBe(0);
    });
  });
});
